BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- New identities, rehearsed with the version guard active on PostgreSQL 17.
SELECT routine_guard.declare_change(
  'internal.object_visitor_info_qualifiers(text)', NULL,
  '0a579b6abbfa4aaab9dcc5fe0a87ddb6f7dd1483caffc50e01e8974cc9fb36b9'
);
SELECT routine_guard.declare_change(
  'api.get_object_visitor_information(text)', NULL,
  'b846848a780b450014d5571b621f8e75aaed2aed8f86657b229ad5d5a46eb1de'
);
SELECT routine_guard.declare_change(
  'api.get_pna_site_access(text)', NULL,
  'f56a7e7d5df4d3e762b13b648315ffdf5f4dfab66d9ff7c9979e90f9af02f530'
);
SELECT routine_guard.declare_change(
  'api.save_object_visitor_information(text,jsonb,jsonb)', NULL,
  '9be646596a9b621112ab084f4ed8409e504f65ae92c181b83db4d3a6deed4cff'
);

CREATE TABLE internal.object_visitor_information (
  object_id text PRIMARY KEY REFERENCES public.object(id) ON DELETE CASCADE,
  visit_no_offer boolean CHECK (visit_no_offer IS TRUE OR visit_no_offer IS NULL),
  sustainability_not_applicable boolean CHECK (sustainability_not_applicable IS TRUE OR sustainability_not_applicable IS NULL),
  pna_access text CHECK (pna_access IN ('unrestricted', 'restricted', 'closed_to_public')),
  wheelchair_access text CHECK (wheelchair_access IN ('accessible', 'unavailable'))
);

ALTER TABLE internal.object_visitor_information ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.object_visitor_information FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_audit_object_visitor_information_delete
AFTER DELETE ON internal.object_visitor_information
FOR EACH ROW EXECUTE FUNCTION audit.log_row_changes();

-- These booleans describe persisted evidence, even before an answer is entered.
-- The caller decides which evidence conflicts with its specific answer.
CREATE FUNCTION internal.object_visitor_info_qualifiers(p_object_id text)
RETURNS TABLE (
  own_visit_conflict boolean,
  linked_visit_warning boolean,
  sustainability_conflict boolean,
  wheelchair_conflict boolean
)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $fn$
  SELECT
    EXISTS (
      SELECT 1
      FROM public.object_amenity AS oa
      JOIN public.ref_amenity AS amenity ON amenity.id = oa.amenity_id
      JOIN public.ref_code_amenity_family AS family ON family.id = amenity.family_id
      WHERE oa.object_id = p_object_id
        AND (family.code = 'visit_mediation'
          OR amenity.code IN ('visite_libre', 'visite_guidee', 'audioguide'))
    ),
    EXISTS (
      SELECT 1
      FROM public.object AS site
      JOIN public.object_relation AS rel ON rel.target_object_id = site.id
      JOIN public.ref_object_relation_type AS kind ON kind.id = rel.relation_type_id
      JOIN public.object AS activity ON activity.id = rel.source_object_id
      WHERE site.id = p_object_id
        AND kind.code = 'based_at_site'
        AND activity.object_type = 'ACT'
        AND activity.status = 'published'
        AND activity.is_test = site.is_test
        AND (
          EXISTS (
            SELECT 1
            FROM public.object_taxonomy AS taxonomy
            JOIN public.ref_code AS term ON term.id = taxonomy.ref_code_id AND term.domain = taxonomy.domain
            WHERE taxonomy.object_id = activity.id
              AND term.domain = 'taxonomy_act'
              AND term.code = 'guided_tour'
          )
          OR EXISTS (
            SELECT 1
            FROM public.object_amenity AS oa
            JOIN public.ref_amenity AS amenity ON amenity.id = oa.amenity_id
            WHERE oa.object_id = activity.id AND amenity.code = 'visite_guidee'
          )
        )
    ),
    EXISTS (
      SELECT 1 FROM public.object_sustainability_action AS action
      WHERE action.object_id = p_object_id
    ),
    EXISTS (
      SELECT 1
      FROM public.object_classification AS classification
      JOIN public.ref_classification_scheme AS scheme ON scheme.id = classification.scheme_id
      JOIN public.ref_classification_value AS coverage
        ON coverage.id = ANY (classification.subvalue_ids)
        AND coverage.scheme_id = scheme.id
      WHERE classification.object_id = p_object_id
        AND scheme.code = 'LBL_TOURISME_HANDICAP'
        AND classification.status = 'granted'
        AND (classification.valid_until IS NULL OR classification.valid_until >= CURRENT_DATE)
        AND coverage.metadata->>'disability_type' = 'motor'
    );
$fn$;

CREATE FUNCTION api.get_object_visitor_information(p_object_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR (
    api.user_can_write_object_canonical(p_object_id)
    OR api.user_can_write_enrichment(p_object_id)
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'Informations visiteur hors de votre périmètre d’édition.' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'visit_no_offer', facts.visit_no_offer,
    'sustainability_not_applicable', facts.sustainability_not_applicable,
    'pna_access', facts.pna_access,
    'wheelchair_access', facts.wheelchair_access,
    'own_visit_conflict', evidence.own_visit_conflict,
    'linked_visit_warning', evidence.linked_visit_warning,
    'sustainability_conflict', evidence.sustainability_conflict,
    'wheelchair_conflict', evidence.wheelchair_conflict
  ) INTO v_result
  FROM public.object AS obj
  LEFT JOIN internal.object_visitor_information AS facts ON facts.object_id = obj.id
  CROSS JOIN LATERAL internal.object_visitor_info_qualifiers(obj.id) AS evidence
  WHERE obj.id = p_object_id
    AND obj.object_type <> 'ORG'
    AND obj.is_test = api.current_user_test_realm();

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'Informations visiteur hors de votre périmètre d’édition.' USING ERRCODE = '42501';
  END IF;
  RETURN v_result;
END;
$fn$;

-- Native authenticated object detail: return this one visitor fact only.
CREATE FUNCTION api.get_pna_site_access(p_object_id text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
  SELECT facts.pna_access
  FROM public.object AS obj
  JOIN internal.object_visitor_information AS facts ON facts.object_id = obj.id
  WHERE obj.id = p_object_id
    AND obj.object_type = 'PNA'
    AND (SELECT auth.uid()) IS NOT NULL
    AND api.can_read_object(obj.id);
$fn$;

CREATE FUNCTION api.save_object_visitor_information(p_object_id text, p_expected jsonb, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
  v_keys constant text[] := ARRAY['visit_no_offer', 'sustainability_not_applicable', 'pna_access', 'wheelchair_access'];
  v_type public.object_type;
  v_evidence record;
  v_before jsonb;
  v_after jsonb;
  v_key text;
  v_value jsonb;
BEGIN
  IF auth.uid() IS NULL OR api.user_can_write_object_canonical(p_object_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Vous ne pouvez pas enregistrer les informations visiteur de cette fiche.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_expected) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object'
  THEN
    RAISE EXCEPTION 'Les informations visiteur à enregistrer sont invalides.' USING ERRCODE = '22023';
  END IF;
  IF p_patch = '{}'::jsonb
    OR p_patch - v_keys <> '{}'::jsonb OR p_expected - v_keys <> '{}'::jsonb
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) AS changed(key) WHERE NOT (p_expected ? changed.key))
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_expected) AS old(key) WHERE NOT (p_patch ? old.key))
  THEN
    RAISE EXCEPTION 'Les informations visiteur à enregistrer sont invalides.' USING ERRCODE = '22023';
  END IF;
  FOR v_key, v_value IN
    SELECT key, value FROM jsonb_each(p_expected)
    UNION ALL SELECT key, value FROM jsonb_each(p_patch)
  LOOP
    IF v_value <> 'null'::jsonb AND NOT (
      (v_key IN ('visit_no_offer', 'sustainability_not_applicable') AND v_value = 'true'::jsonb)
      OR (v_key = 'pna_access'
        AND v_value IN ('"unrestricted"'::jsonb, '"restricted"'::jsonb, '"closed_to_public"'::jsonb))
      OR (v_key = 'wheelchair_access' AND v_value IN ('"accessible"'::jsonb, '"unavailable"'::jsonb))
    ) THEN
      RAISE EXCEPTION 'Réponse non autorisée (%).', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- The owning object is a lock target even before the first answer row exists.
  SELECT object_type INTO v_type FROM public.object
  WHERE id = p_object_id AND object_type <> 'ORG' AND is_test = api.current_user_test_realm()
  FOR NO KEY UPDATE;
  IF NOT FOUND OR api.user_can_write_object_canonical(p_object_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Vous ne pouvez pas enregistrer les informations visiteur de cette fiche.' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'visit_no_offer', facts.visit_no_offer,
    'sustainability_not_applicable', facts.sustainability_not_applicable,
    'pna_access', facts.pna_access,
    'wheelchair_access', facts.wheelchair_access
  ) INTO v_before
  FROM (VALUES (p_object_id)) AS target(object_id)
  LEFT JOIN internal.object_visitor_information AS facts USING (object_id);

  FOR v_key, v_value IN SELECT key, value FROM jsonb_each(p_patch) LOOP
    IF v_value <> 'null'::jsonb AND (
      (v_key = 'visit_no_offer' AND v_type NOT IN ('PNA', 'PCU', 'LOI', 'PRD'))
      OR (v_key = 'pna_access' AND v_type <> 'PNA')
    ) THEN
      RAISE EXCEPTION 'Réponse non autorisée pour ce type de fiche (%).', v_key USING ERRCODE = '22023';
    END IF;
    IF v_before->v_key IS DISTINCT FROM p_expected->v_key
      AND v_before->v_key IS DISTINCT FROM v_value
    THEN
      RAISE EXCEPTION 'Cette réponse a changé depuis le chargement de la fiche. Rechargez-la pour vérifier la modification.'
        USING ERRCODE = '40001';
    END IF;
  END LOOP;

  SELECT * INTO v_evidence FROM internal.object_visitor_info_qualifiers(p_object_id);
  IF p_patch->'visit_no_offer' = 'true'::jsonb AND v_evidence.own_visit_conflict THEN
    RAISE EXCEPTION 'Cette fiche porte déjà des informations de visite ou de médiation.' USING ERRCODE = '23514';
  END IF;
  IF p_patch->'sustainability_not_applicable' = 'true'::jsonb AND v_evidence.sustainability_conflict THEN
    RAISE EXCEPTION 'Cette fiche décrit déjà des actions de démarche durable.' USING ERRCODE = '23514';
  END IF;
  IF p_patch->>'wheelchair_access' = 'unavailable' AND v_evidence.wheelchair_conflict THEN
    RAISE EXCEPTION 'Le label Tourisme & Handicap indique une couverture motrice en cours de validité.'
      USING ERRCODE = '23514';
  END IF;

  v_after := v_before || p_patch;
  IF v_after IS DISTINCT FROM v_before THEN
    INSERT INTO internal.object_visitor_information (
      object_id, visit_no_offer, sustainability_not_applicable, pna_access, wheelchair_access
    ) VALUES (
      p_object_id, (v_after->>'visit_no_offer')::boolean, (v_after->>'sustainability_not_applicable')::boolean,
      v_after->>'pna_access', v_after->>'wheelchair_access'
    )
    ON CONFLICT (object_id) DO UPDATE SET
      visit_no_offer = EXCLUDED.visit_no_offer,
      sustainability_not_applicable = EXCLUDED.sustainability_not_applicable,
      pna_access = EXCLUDED.pna_access,
      wheelchair_access = EXCLUDED.wheelchair_access;

    -- This event records the before/after answers even on the first write.
    -- The audit table has no object FK and survives canonical deletion.
    INSERT INTO audit.audit_log (table_name, operation, row_pk, before_data, after_data, changed_by)
    VALUES ('object_visitor_information', 'UPDATE', jsonb_build_object('object_id', p_object_id),
      v_before, v_after, auth.uid()::text);
  END IF;

  RETURN api.get_object_visitor_information(p_object_id);
END;
$fn$;

REVOKE ALL ON FUNCTION internal.object_visitor_info_qualifiers(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION api.get_object_visitor_information(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION api.get_pna_site_access(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION api.save_object_visitor_information(text, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION api.get_object_visitor_information(text) TO authenticated;
GRANT EXECUTE ON FUNCTION api.get_pna_site_access(text) TO authenticated;
GRANT EXECUTE ON FUNCTION api.save_object_visitor_information(text, jsonb, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
