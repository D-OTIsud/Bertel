-- Additive, for the staff composer. Existing RPCs and partner handlers are unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = pg_catalog;

SELECT routine_guard.declare_change('api.set_list_items_checked(uuid,jsonb,jsonb)', NULL,
  '950b041b3c6a0e8e363dc9bdd3825c327b5dadfda2f92c15eb980a6ef9dcf868', 'replace');
SELECT routine_guard.declare_change('api.duplicate_list_checked(uuid,jsonb)', NULL,
  '2704374c49033568bf4840b1ef3b8fac373389cd44f275dd998104e0783046b8', 'replace');

-- A content precondition avoids treating a metadata-only save as a conflicting
-- edit of the places. Compare in display order; the initial list can use
-- one-based positions. Empty notes read back as null in the composer.
CREATE FUNCTION api.set_list_items_checked(p_list_id uuid, p_items jsonb, p_expected_items jsonb)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
  actual jsonb;
  saved json;
BEGIN
  PERFORM 1 FROM public.object_list WHERE id = p_list_id FOR UPDATE;
  IF NOT COALESCE(api.user_can_write_list(p_list_id), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.object_list WHERE id = p_list_id AND kind = 'static')
     OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'ITEMS_ONLY_ON_STATIC';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_array(e.object_id, NULLIF(e.note_fr,''), NULLIF(e.note_en,''))
           ORDER BY e.pos), '[]'::jsonb) INTO actual
    FROM api.list_effective_object_ids(p_list_id, true) AS e;
  IF actual IS DISTINCT FROM p_expected_items THEN
    RAISE EXCEPTION 'LIST_ITEMS_CONFLICT';
  END IF;

  saved := api.set_list_items(p_list_id, p_items);
  -- The original writer drops ineligible objects. Refuse the whole replacement
  -- if the admitted IDs differ from the ordered selection the editor submitted.
  IF (SELECT COALESCE(jsonb_agg(i->>'object_id' ORDER BY n), '[]'::jsonb)
        FROM jsonb_array_elements(saved::jsonb->'items') WITH ORDINALITY AS s(i,n))
     IS DISTINCT FROM
     (SELECT COALESCE(jsonb_agg(i->>'object_id' ORDER BY n), '[]'::jsonb)
        FROM jsonb_array_elements(p_items) WITH ORDINALITY AS p(i,n)) THEN
    RAISE EXCEPTION 'LIST_ITEMS_INCOMPLETE';
  END IF;
  RETURN saved;
END;
$function$;

CREATE FUNCTION api.duplicate_list_checked(p_list_id uuid, p_expected_items jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
  actual jsonb;
  new_id uuid;
BEGIN
  PERFORM 1 FROM public.object_list WHERE id = p_list_id FOR UPDATE;
  IF NOT COALESCE(api.user_can_use_list(p_list_id), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.object_list WHERE id = p_list_id AND kind = 'static') THEN
    RAISE EXCEPTION 'ITEMS_ONLY_ON_STATIC';
  END IF;
  -- Roll the insert back if its visible items don't match the approved draft.
  new_id := api.duplicate_list(p_list_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_array(e.object_id, NULLIF(e.note_fr,''), NULLIF(e.note_en,''))
           ORDER BY e.pos), '[]'::jsonb) INTO actual
    FROM api.list_effective_object_ids(new_id, true) AS e;
  IF actual IS DISTINCT FROM p_expected_items THEN
    RAISE EXCEPTION 'LIST_ITEMS_CONFLICT';
  END IF;
  RETURN new_id;
END;
$function$;

REVOKE ALL ON FUNCTION api.set_list_items_checked(uuid,jsonb,jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION api.duplicate_list_checked(uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION api.set_list_items_checked(uuid,jsonb,jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION api.duplicate_list_checked(uuid,jsonb) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
