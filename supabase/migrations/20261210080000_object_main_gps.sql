-- Preserve dispensations only for fiches demonstrably published before this cutover.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- New identities, rehearsed with the version guard active on PostgreSQL 17.
SELECT routine_guard.declare_change(
  'internal.has_valid_object_main_gps(text)', NULL,
  '7521e09db0217cb35810286da9b3185ef0493407d7b9a5a86ccb2a2a831a68af'
);
SELECT routine_guard.declare_change(
  'api.get_object_editor_location_state(text)', NULL,
  'ca51af62c0932a75810386972fbf22d4eff044be5780a2d54a158e401a80b2b5'
);
SELECT routine_guard.declare_change(
  'internal.guard_object_main_gps()', NULL,
  '9b23c261fb7e74cc9fb21ee3b78e748cd2e0963dc2f963529fc6db698eb23866'
);

LOCK TABLE public.object IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE public.object_location ADD COLUMN no_street_address boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.object_location.no_street_address IS
  'Editorial declaration that a main location has no street address; existing values are retained.';

CREATE TABLE internal.object_legacy_missing_gps (
  object_id text PRIMARY KEY REFERENCES public.object(id) ON DELETE CASCADE,
  evidence text NOT NULL CHECK (evidence IN ('current_status', 'published_at', 'object_version'))
);
ALTER TABLE internal.object_legacy_missing_gps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.object_legacy_missing_gps FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE internal.object_legacy_missing_gps IS
  'Cutover evidence for previously published objects without valid main GPS coordinates.';

CREATE FUNCTION internal.has_valid_object_main_gps(p_object_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.object_location l
    WHERE l.object_id = p_object_id
      AND l.is_main_location IS TRUE
      AND l.code_insee IS NOT NULL
      AND l.latitude BETWEEN -90 AND 90
      AND l.longitude BETWEEN -180 AND 180
      AND (l.latitude <> 0 OR l.longitude <> 0)
  );
$function$;
REVOKE ALL ON FUNCTION internal.has_valid_object_main_gps(text)
  FROM PUBLIC, anon, authenticated, service_role;

WITH pinless AS MATERIALIZED (
  SELECT o.id, o.status, o.published_at
  FROM public.object o
  WHERE o.object_type <> 'ORG'
    AND NOT internal.has_valid_object_main_gps(o.id)
), evidence AS (
  SELECT p.id,
    CASE
      WHEN p.status = 'published' THEN 'current_status'
      WHEN p.published_at IS NOT NULL THEN 'published_at'
      WHEN EXISTS (
        SELECT 1 FROM public.object_version v
        WHERE v.object_id = p.id AND v.data ->> 'status' = 'published'
      ) THEN 'object_version'
    END AS evidence
  FROM pinless p
)
INSERT INTO internal.object_legacy_missing_gps (object_id, evidence)
SELECT id, evidence FROM evidence WHERE evidence IS NOT NULL;

CREATE FUNCTION api.get_object_editor_location_state(p_object_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(api.can_read_object(p_object_id), false) THEN
    RAISE EXCEPTION 'Lecture de la localisation impossible.' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'no_street_address', COALESCE((
      SELECT l.no_street_address
      FROM public.object_location l
      WHERE l.object_id = p_object_id AND l.is_main_location IS TRUE
    ), false),
    'legacy_missing_gps_allowed', EXISTS (
      SELECT 1 FROM internal.object_legacy_missing_gps e WHERE e.object_id = p_object_id
    )
  );
END;
$function$;
REVOKE ALL ON FUNCTION api.get_object_editor_location_state(text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION api.get_object_editor_location_state(text) TO authenticated;

CREATE FUNCTION internal.guard_object_main_gps()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_object_id text;
  v_object_type public.object_type;
  v_status public.object_status;
  v_published_at timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'object' THEN
    v_object_id := NEW.id;
  ELSE
    v_object_id := OLD.object_id;
  END IF;

  -- Serialize with publication and location replacement, using the same parent lock as the INSEE guard.
  SELECT o.object_type, o.status, o.published_at
    INTO v_object_type, v_status, v_published_at
    FROM public.object o
   WHERE o.id = v_object_id
   FOR NO KEY UPDATE;

  IF NOT FOUND OR v_object_type = 'ORG' THEN
    RETURN NULL;
  END IF;

  IF TG_TABLE_NAME = 'object' THEN
    IF v_status <> 'published' OR EXISTS (
      SELECT 1 FROM internal.object_legacy_missing_gps e WHERE e.object_id = v_object_id
    ) THEN
      RETURN NULL;
    END IF;
  ELSIF v_status <> 'published' AND v_published_at IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.object_version v
    WHERE v.object_id = v_object_id AND v.data ->> 'status' = 'published'
  ) THEN
    -- A location change on a never-published draft may remove both coordinates.
    RETURN NULL;
  END IF;

  IF NOT internal.has_valid_object_main_gps(v_object_id) THEN
    RAISE EXCEPTION 'MAIN_LOCATION_GPS_REQUIRED: la localisation principale doit disposer de coordonnées GPS valides.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION internal.guard_object_main_gps()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE CONSTRAINT TRIGGER object_main_gps_on_published_insert
  AFTER INSERT ON public.object DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.status = 'published' AND NEW.object_type <> 'ORG')
  EXECUTE FUNCTION internal.guard_object_main_gps();

CREATE CONSTRAINT TRIGGER object_main_gps_on_publish
  AFTER UPDATE OF status, object_type ON public.object DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.status = 'published' AND NEW.object_type <> 'ORG'
    AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.object_type IS DISTINCT FROM NEW.object_type))
  EXECUTE FUNCTION internal.guard_object_main_gps();

CREATE CONSTRAINT TRIGGER object_main_gps_on_location_update
  AFTER UPDATE OF object_id, is_main_location, latitude, longitude ON public.object_location
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (
    OLD.object_id IS NOT NULL AND OLD.is_main_location IS TRUE
    AND OLD.latitude BETWEEN -90 AND 90 AND OLD.longitude BETWEEN -180 AND 180
    AND (OLD.latitude <> 0 OR OLD.longitude <> 0)
    AND (OLD.object_id IS DISTINCT FROM NEW.object_id OR NEW.is_main_location IS NOT TRUE
      OR NEW.latitude IS NULL OR NEW.longitude IS NULL
      OR (NEW.latitude = 0 AND NEW.longitude = 0))
  )
  EXECUTE FUNCTION internal.guard_object_main_gps();

CREATE CONSTRAINT TRIGGER object_main_gps_on_location_delete
  AFTER DELETE ON public.object_location DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (
    OLD.object_id IS NOT NULL AND OLD.is_main_location IS TRUE
    AND OLD.latitude BETWEEN -90 AND 90 AND OLD.longitude BETWEEN -180 AND 180
    AND (OLD.latitude <> 0 OR OLD.longitude <> 0)
  )
  EXECUTE FUNCTION internal.guard_object_main_gps();

NOTIFY pgrst, 'reload schema';
COMMIT;
