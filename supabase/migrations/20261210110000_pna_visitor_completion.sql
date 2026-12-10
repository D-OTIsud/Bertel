-- PNA visitor completion, rebased on the current production v2 definitions.
-- Existing answers remain NULL until a user declares applicability on a fiche.
-- Preserve v1 and v2 history. Only PNA and the mixed global score move to v3.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=public,pg_catalog;

DO $view_preimage$
BEGIN
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.replace(pg_catalog.pg_get_viewdef('internal.v_object_essentials'::regclass,true),chr(13),''),'UTF8')),'hex')
      <> 'a0646657a7e8b4c441bdf3fce8548b41910b2b55c8b747a636994412ac60013e' THEN
    RAISE EXCEPTION 'Unsupported installed essentials view; rebase the PNA change on the current definition' USING ERRCODE='55000';
  END IF;
END $view_preimage$;

ALTER TABLE internal.object_visitor_information
  ADD COLUMN no_public_contact boolean
  CONSTRAINT pna_no_public_contact_answer CHECK (no_public_contact IS NULL OR no_public_contact);
COMMENT ON COLUMN internal.object_visitor_information.no_public_contact IS
  'PNA only. True means an editor confirmed no dedicated public contact. A direct, populated public contact keeps the criterion applicable.';

SELECT routine_guard.declare_change(
 'internal.object_has_public_contact(text)',
 NULL,
 '780eacaf11dfe98e725a67fb6c66e4fd59acbfaca37981660d690746079f75fc','replace');
SELECT routine_guard.declare_change(
 'api.get_object_visitor_information(text)',
 'b846848a780b450014d5571b621f8e75aaed2aed8f86657b229ad5d5a46eb1de',
 '735cb279a774c09ab186b35ff9f2bf7643f89503b8af497da01039cb5cf97c9d','replace');
SELECT routine_guard.declare_change(
 'api.save_object_visitor_information(text,jsonb,jsonb)',
 '9be646596a9b621112ab084f4ed8409e504f65ae92c181b83db4d3a6deed4cff',
 '3bf12d85bb923bd8d0067225f32485de94b61ad0bce85ca8b6786b44df9caed0','replace');
SELECT routine_guard.declare_change(
 'api.get_dashboard_completeness(public.object_type[],public.object_status[],jsonb,date,date,integer)',
 'c19c91765dc2ceab608f6b8c3519fa72c3d2ccfa5be55031d8014e0a5dc1953e',
 'd7dc4443357e696a0fbc33de843b25cc25be9e5012df0cb8e9d4c5357d4abb00','replace');
SELECT routine_guard.declare_change(
 'internal.capture_dashboard_realm_snapshots(date,boolean)',
 '38b95b2fdd7a3f724a2c0fc150058dd2e09c1aa735bd45e61fadf1cebde7f473',
 'be85faceec0de4abecb0496aa8220347ed18a3230429914260d58b12ff65b9db','replace');

CREATE OR REPLACE FUNCTION internal.object_has_public_contact(p_object_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.contact_channel c
    WHERE c.object_id=p_object_id AND c.is_public IS TRUE
      AND NULLIF(btrim(c.value),'') IS NOT NULL
  );
$function$;

REVOKE ALL ON FUNCTION internal.object_has_public_contact(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION api.get_object_visitor_information(p_object_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
    'no_public_contact', CASE WHEN obj.object_type='PNA' THEN facts.no_public_contact END,
    'has_public_contact', contact.present,
    'public_contact_conflict', obj.object_type='PNA' AND facts.no_public_contact IS TRUE AND contact.present,
    'own_visit_conflict', evidence.own_visit_conflict,
    'linked_visit_warning', evidence.linked_visit_warning,
    'sustainability_conflict', evidence.sustainability_conflict,
    'wheelchair_conflict', evidence.wheelchair_conflict
  ) INTO v_result
  FROM public.object AS obj
  LEFT JOIN internal.object_visitor_information AS facts ON facts.object_id = obj.id
  CROSS JOIN LATERAL internal.object_visitor_info_qualifiers(obj.id) AS evidence
  CROSS JOIN LATERAL (
    SELECT CASE WHEN obj.object_type='PNA'
      THEN internal.object_has_public_contact(obj.id) ELSE false END AS present
  ) AS contact
  WHERE obj.id = p_object_id
    AND obj.object_type <> 'ORG'
    AND obj.is_test = api.current_user_test_realm();

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'Informations visiteur hors de votre périmètre d’édition.' USING ERRCODE = '42501';
  END IF;
  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION api.save_object_visitor_information(p_object_id text, p_expected jsonb, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_keys constant text[] := ARRAY['visit_no_offer', 'sustainability_not_applicable', 'pna_access', 'wheelchair_access', 'no_public_contact'];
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
      (v_key IN ('visit_no_offer', 'sustainability_not_applicable', 'no_public_contact') AND v_value = 'true'::jsonb)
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
    'wheelchair_access', facts.wheelchair_access,
    'no_public_contact', facts.no_public_contact
  ) INTO v_before
  FROM (VALUES (p_object_id)) AS target(object_id)
  LEFT JOIN internal.object_visitor_information AS facts USING (object_id);

  FOR v_key, v_value IN SELECT key, value FROM jsonb_each(p_patch) LOOP
    IF v_value <> 'null'::jsonb AND (
      (v_key = 'visit_no_offer' AND v_type NOT IN ('PNA', 'PCU', 'LOI', 'PRD'))
      OR (v_key IN ('pna_access', 'no_public_contact') AND v_type <> 'PNA')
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

  IF p_patch->'no_public_contact' = 'true'::jsonb AND internal.object_has_public_contact(p_object_id) THEN
    RAISE EXCEPTION 'Cette fiche contient déjà un contact public.' USING ERRCODE = '23514';
  END IF;

  v_after := v_before || p_patch;
  IF v_after IS DISTINCT FROM v_before THEN
    INSERT INTO internal.object_visitor_information (
      object_id, visit_no_offer, sustainability_not_applicable, pna_access, wheelchair_access, no_public_contact
    ) VALUES (
      p_object_id, (v_after->>'visit_no_offer')::boolean, (v_after->>'sustainability_not_applicable')::boolean,
      v_after->>'pna_access', v_after->>'wheelchair_access', (v_after->>'no_public_contact')::boolean
    )
    ON CONFLICT (object_id) DO UPDATE SET
      visit_no_offer = EXCLUDED.visit_no_offer,
      sustainability_not_applicable = EXCLUDED.sustainability_not_applicable,
      pna_access = EXCLUDED.pna_access,
      wheelchair_access = EXCLUDED.wheelchair_access,
      no_public_contact = EXCLUDED.no_public_contact;

    -- This event records the before/after answers even on the first write.
    -- The audit table has no object FK and survives canonical deletion.
    INSERT INTO audit.audit_log (table_name, operation, row_pk, before_data, after_data, changed_by)
    VALUES ('object_visitor_information', 'UPDATE', jsonb_build_object('object_id', p_object_id),
      v_before, v_after, auth.uid()::text);
  END IF;

  RETURN api.get_object_visitor_information(p_object_id);
END;
$function$;

CREATE OR REPLACE VIEW internal.v_object_essentials AS
 WITH base AS (
         SELECT o.id AS object_id,
            o.object_type,
            o.name IS NOT NULL AND btrim(o.name) <> ''::text AS e_name,
            (EXISTS ( SELECT 1
                   FROM object_taxonomy x
                  WHERE x.object_id = o.id)) AS e_subcat,
            internal.has_valid_object_main_gps(o.id) AS e_location,
            (EXISTS ( SELECT 1
                   FROM contact_channel c
                  WHERE c.object_id = o.id AND c.is_public IS TRUE AND NULLIF(btrim(c.value), ''::text) IS NOT NULL)) AS e_contact,
            (EXISTS ( SELECT 1
                   FROM object_description d
                  WHERE d.object_id = o.id AND d.org_object_id IS NULL AND NULLIF(btrim(d.description), ''::text) IS NOT NULL AND NULLIF(btrim(d.description_chapo), ''::text) IS NOT NULL)) AS e_desc,
            ( SELECT count(*) AS count
                   FROM media m
                     JOIN ref_code_media_type photo_type ON photo_type.id = m.media_type_id
                  WHERE m.object_id = o.id AND photo_type.code = 'photo'::text) AS n_photos,
                CASE
                    WHEN o.object_type IN ('PNA'::object_type, 'FMA'::object_type) THEN 1
                    WHEN o.object_type = ANY (ARRAY['PSV'::object_type, 'VIL'::object_type, 'COM'::object_type, 'SPU'::object_type]) THEN 2
                    ELSE 4
                END AS photo_target,
                CASE
                    WHEN o.object_type = ANY (ARRAY['HOT'::object_type, 'HPA'::object_type, 'HLO'::object_type, 'CAMP'::object_type, 'RVA'::object_type]) THEN (EXISTS ( SELECT 1
                       FROM object_capacity c
                         JOIN ref_capacity_metric mt ON mt.id = c.metric_id
                      WHERE c.object_id = o.id AND mt.code::text = 'max_capacity'::text AND c.value_integer IS NOT NULL)) OR (EXISTS ( SELECT 1
                       FROM object_room_type r
                      WHERE r.object_id = o.id))
                    WHEN o.object_type = 'RES'::object_type THEN (EXISTS ( SELECT 1
                       FROM object_capacity c
                         JOIN ref_capacity_metric mt ON mt.id = c.metric_id
                      WHERE c.object_id = o.id AND mt.code::text = 'seats'::text AND c.value_integer IS NOT NULL)) OR (EXISTS ( SELECT 1
                       FROM object_menu mn
                      WHERE mn.object_id = o.id))
                    WHEN o.object_type = ANY (ARRAY['ASC'::object_type, 'ACT'::object_type]) THEN (EXISTS ( SELECT 1
                       FROM object_act a
                      WHERE a.object_id = o.id))
                    WHEN o.object_type = 'ITI'::object_type THEN (EXISTS ( SELECT 1
                       FROM object_iti i
                      WHERE i.object_id = o.id))
                    WHEN o.object_type = 'FMA'::object_type THEN (EXISTS ( SELECT 1
                       FROM object_fma ev
                      WHERE ev.object_id = o.id))
                    WHEN o.object_type = 'PNA'::object_type THEN vi.pna_access = ANY (ARRAY['unrestricted'::text, 'restricted'::text, 'closed_to_public'::text])
                    WHEN o.object_type = ANY (ARRAY['LOI'::object_type, 'PCU'::object_type, 'PRD'::object_type]) THEN
                    CASE
                        WHEN vi.visit_no_offer IS TRUE AND q.own_visit_conflict THEN false
                        ELSE q.own_visit_conflict OR (EXISTS ( SELECT 1
                           FROM object_amenity am
                             JOIN ref_amenity a ON a.id = am.amenity_id
                             LEFT JOIN ref_code_amenity_family f ON f.id = a.family_id
                          WHERE am.object_id = o.id AND (COALESCE(f.code, ''::text) <> ALL (ARRAY['accessibility'::text, 'visit_mediation'::text])) AND (lower(a.code::text) <> ALL (ARRAY['visite_libre'::text, 'visite_guidee'::text, 'audioguide'::text]))))
                    END
                    ELSE (EXISTS ( SELECT 1
                       FROM object_amenity am
                      WHERE am.object_id = o.id))
                END AS e_typeblock,
            (EXISTS ( SELECT 1
                   FROM tag_link tl
                  WHERE tl.target_table = 'object'::text AND tl.target_pk = o.id)) AS e_tags,
                CASE
                    WHEN (o.object_type = ANY (ARRAY['LOI'::object_type, 'PCU'::object_type, 'PRD'::object_type])) AND vi.visit_no_offer IS TRUE AND NOT q.own_visit_conflict THEN (EXISTS ( SELECT 1
                       FROM object_amenity am
                         JOIN ref_amenity a ON a.id = am.amenity_id
                         LEFT JOIN ref_code_amenity_family f ON f.id = a.family_id
                      WHERE am.object_id = o.id AND (COALESCE(f.code, ''::text) <> ALL (ARRAY['accessibility'::text, 'visit_mediation'::text])) AND (lower(a.code::text) <> ALL (ARRAY['visite_libre'::text, 'visite_guidee'::text, 'audioguide'::text]))))
                    ELSE true
                END AS a_typeblock,
            vi.no_public_contact
           FROM object o
             LEFT JOIN internal.object_visitor_information vi ON vi.object_id = o.id
             CROSS JOIN LATERAL internal.object_visitor_info_qualifiers(o.id) q(own_visit_conflict, linked_visit_warning, sustainability_conflict, wheelchair_conflict)
          WHERE o.object_type <> 'ORG'::object_type
        ), applicable AS (
         SELECT b.*, NOT (b.object_type='PNA' AND b.no_public_contact IS TRUE AND NOT b.e_contact) AS a_contact
         FROM base b
        )
 SELECT object_id,
    object_type,
    e_name,
    e_subcat,
    e_location,
    e_contact,
    e_desc,
    n_photos,
    photo_target,
    e_typeblock,
    e_tags,
    array_remove(ARRAY[
        CASE
            WHEN NOT e_name THEN 'name'::text
            ELSE NULL::text
        END,
        CASE
            WHEN NOT e_subcat THEN 'subcategory'::text
            ELSE NULL::text
        END,
        CASE
            WHEN NOT e_location THEN 'location'::text
            ELSE NULL::text
        END,
        CASE
            WHEN a_contact AND NOT e_contact THEN 'contact'::text
            ELSE NULL::text
        END,
        CASE
            WHEN NOT e_desc THEN 'description'::text
            ELSE NULL::text
        END,
        CASE
            WHEN n_photos < photo_target THEN 'photos'::text
            ELSE NULL::text
        END,
        CASE
            WHEN a_typeblock AND NOT COALESCE(e_typeblock, false) THEN 'type_block'::text
            ELSE NULL::text
        END,
        CASE
            WHEN NOT e_tags THEN 'tags'::text
            ELSE NULL::text
        END], NULL::text) AS missing_essentials,
    a_typeblock,
    6 + a_contact::integer + a_typeblock::integer AS essential_applicable_count,
    (e_name::integer + e_subcat::integer + e_location::integer + (a_contact AND e_contact)::integer + e_desc::integer)::numeric + LEAST(n_photos::numeric / photo_target::numeric, 1.0) +
        CASE
            WHEN a_typeblock THEN COALESCE(e_typeblock, false)::integer
            ELSE 0
        END::numeric + e_tags::integer::numeric AS essential_earned,
    CASE WHEN object_type='PNA' THEN 'visitor-completion-v3' ELSE 'visitor-completion-v2' END::text AS model_version,
    a_contact
   FROM applicable;

CREATE OR REPLACE FUNCTION api.get_dashboard_completeness(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date, p_below_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'internal', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
  WITH filtered_ids AS (
    SELECT object_id
    FROM api.get_filtered_object_ids(
      p_filters,
      COALESCE(p_types, ARRAY(
        SELECT t FROM unnest(enum_range(null::object_type)) AS t WHERE t <> 'ORG'
      )),
      COALESCE(p_status, ARRAY['published']::object_status[])
    )
  ),
  scored AS (
    SELECT
      e.object_id AS id, e.object_type, o.name,
      CASE WHEN cardinality(e.missing_essentials)=0 THEN 100
           ELSE LEAST(99,ROUND(100.0*e.essential_earned/e.essential_applicable_count)::int) END AS score,
      cardinality(e.missing_essentials)=0 AS complete,
      e.missing_essentials AS missing_fields
    FROM   internal.v_object_essentials e
    JOIN   object o        ON o.id = e.object_id
    JOIN   filtered_ids f  ON f.object_id = e.object_id
    WHERE  (p_updated_at_from IS NULL OR o.updated_at >= p_updated_at_from::timestamptz)
      AND  (p_updated_at_to   IS NULL OR o.updated_at <  (p_updated_at_to + 1)::timestamptz)
  ),
  field_gaps AS (
    SELECT object_type, mf, COUNT(*) AS gaps
    FROM   scored, LATERAL unnest(missing_fields) AS mf
    GROUP  BY object_type, mf
  ),
  top_gap AS (
    SELECT DISTINCT ON (object_type) object_type, mf AS missing_top_field
    FROM   field_gaps
    ORDER  BY object_type, gaps DESC, mf
  ),
  below AS (
    SELECT object_type,
           jsonb_agg(
             jsonb_build_object('id', id, 'name', name, 'score', score,
                                'missing_fields', to_jsonb(missing_fields))
             ORDER BY score ASC, name
           ) FILTER (WHERE rn <= p_below_limit) AS below_80
    FROM (
      SELECT id, object_type, name, score, missing_fields,
             ROW_NUMBER() OVER (PARTITION BY object_type ORDER BY score ASC, name) AS rn
      FROM   scored
      WHERE  score < 80
    ) ranked
    GROUP BY object_type
  ),
  agg AS (
    SELECT object_type,
           COUNT(*)                                                                  AS total,
           ROUND(AVG(score))::int                                                    AS avg_score,
           ROUND(100.0 * COUNT(*) FILTER (WHERE complete) / NULLIF(COUNT(*), 0), 1)  AS complete_pct
    FROM   scored
    GROUP  BY object_type
  )
  SELECT jsonb_build_object(
    'model_version', 'visitor-completion-v3',
    'rows', COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'type',              a.object_type::text,
          'total',             a.total,
          'avg_score',         a.avg_score,
          'complete_pct',      a.complete_pct,
          'missing_top_field', COALESCE(g.missing_top_field, ''),
          'below_80',          COALESCE(b.below_80, '[]'::jsonb)
        )
        ORDER BY a.total DESC
      ),
      '[]'::jsonb
    )
  )
  FROM   agg a
  LEFT   JOIN top_gap g ON g.object_type = a.object_type
  LEFT   JOIN below   b ON b.object_type = a.object_type;
$function$;

CREATE OR REPLACE FUNCTION internal.capture_dashboard_realm_snapshots(p_date date, p_is_test boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'internal', 'api', 'pg_temp'
AS $function$
DECLARE v_rows integer;
BEGIN
  IF p_date IS NULL OR p_is_test IS NULL THEN
    RAISE EXCEPTION 'Snapshot date and realm are required' USING ERRCODE = '22023';
  END IF;

  WITH objects AS MATERIALIZED (
    SELECT o.id, o.object_type, o.status FROM public.object o
    WHERE o.object_type <> 'ORG' AND o.is_test = p_is_test
  ),
  scored AS (
    SELECT e.object_type,
      CASE WHEN cardinality(e.missing_essentials)=0 THEN 100
           ELSE LEAST(99,ROUND(100.0*e.essential_earned/e.essential_applicable_count)::int) END AS score,
      cardinality(e.missing_essentials)=0 AS complete
    FROM internal.v_object_essentials e
    JOIN objects o ON o.id = e.object_id WHERE o.status = 'published'
  ),
  completeness AS (
    SELECT object_type, COUNT(*)::int AS total,
      ROUND(AVG(score))::int AS avg_score,
      ROUND(100.0 * COUNT(*) FILTER (WHERE complete) / NULLIF(COUNT(*), 0), 1) AS complete_pct
    FROM scored GROUP BY object_type
  ),
  crm AS (
    SELECT ci.* FROM public.crm_interaction ci
    LEFT JOIN public.object o ON o.id = ci.object_id
    LEFT JOIN public.actor a ON a.id = ci.actor_id
    WHERE (ci.object_id IS NOT NULL OR ci.actor_id IS NOT NULL)
      AND (ci.object_id IS NULL OR o.is_test = p_is_test)
      AND (ci.actor_id IS NULL OR a.is_test = p_is_test)
  ),
  metrics(scope, scope_key, metric_key, value, denominator) AS (
    SELECT 'type'::text, object_type::text,
      CASE WHEN object_type='PNA' THEN 'completeness_v3_avg' ELSE 'completeness_v2_avg' END,
      avg_score::numeric, total FROM completeness
    UNION ALL
    SELECT 'type', object_type::text,
      CASE WHEN object_type='PNA' THEN 'completeness_v3_complete_pct' ELSE 'completeness_v2_complete_pct' END,
      complete_pct, total FROM completeness
    UNION ALL
    SELECT 'global', '', 'completeness_v3_avg',
      ROUND(SUM(avg_score::numeric * total) / NULLIF(SUM(total), 0), 1), SUM(total)::int
      FROM completeness HAVING SUM(total) > 0
    UNION ALL
    SELECT 'global', '', 'corpus_count', count(*), NULL::int FROM objects
    UNION ALL
    SELECT 'type', object_type::text, 'corpus_count', count(*), NULL::int FROM objects GROUP BY object_type
    UNION ALL
    SELECT 'status', status::text, 'corpus_count', count(*), NULL::int FROM objects GROUP BY status
    UNION ALL
    SELECT 'global', '', 'classified_count', count(DISTINCT oc.object_id), NULL::int
      FROM public.object_classification oc JOIN objects o ON o.id = oc.object_id WHERE oc.status = 'granted'
    UNION ALL
    SELECT 'commune', COALESCE(NULLIF(btrim(ol.city), ''), '(inconnu)'), 'classified_count',
      count(DISTINCT oc.object_id), NULL::int
      FROM public.object_classification oc JOIN objects o ON o.id = oc.object_id
      JOIN public.object_location ol ON ol.object_id = oc.object_id AND ol.is_main_location
      WHERE oc.status = 'granted' GROUP BY 2
    UNION ALL
    SELECT 'global', '', 'sustainability_count', count(DISTINCT osa.object_id), NULL::int
      FROM public.object_sustainability_action osa JOIN objects o ON o.id = osa.object_id
    UNION ALL
    SELECT 'global', '', 'accessibility_count', count(DISTINCT oa.object_id), NULL::int
      FROM public.object_amenity oa JOIN objects o ON o.id = oa.object_id
      JOIN public.ref_amenity ra ON ra.id = oa.amenity_id
      JOIN public.ref_code_amenity_family f ON f.id = ra.family_id WHERE f.code = 'accessibility'
    UNION ALL
    SELECT 'global', '', 'crm_backlog', count(*), NULL::int FROM crm
      WHERE resolved_at IS NULL
        AND status = ANY (ARRAY['new','in_progress','awaiting_provider']::public.crm_status[])
  )
  INSERT INTO public.metric_snapshot(snapshot_date, scope, scope_key, metric_key, value, denominator, is_test)
  SELECT p_date, scope, scope_key, metric_key, value, denominator, p_is_test FROM metrics
  ON CONFLICT (snapshot_date, scope, scope_key, metric_key, is_test)
    DO UPDATE SET value = EXCLUDED.value, denominator = EXCLUDED.denominator, captured_at = now();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $function$;

COMMENT ON VIEW internal.v_object_essentials IS
 'Visitor essentials with stable missing identities. PNA uses one photo and explicit public contact applicability; other types retain v2 rules.';
COMMENT ON FUNCTION api.get_dashboard_completeness(public.object_type[],public.object_status[],jsonb,date,date,integer) IS
 'Visitor essentials by type, PNA v3 and other types v2. Excludes explicitly inapplicable checks and preserves caller scope.';
COMMENT ON FUNCTION internal.capture_dashboard_realm_snapshots(date,boolean) IS
 'Realm-scoped observations. PNA and global completion use v3. Other completion series continue in v2. Prior observations are retained.';

DO $metadata$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c
      WHERE c.oid='internal.v_object_essentials'::regclass
        AND c.relowner='postgres'::regrole AND c.relacl IS NULL AND c.reloptions IS NULL)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
      JOIN (VALUES
        ('internal.object_has_public_contact(text)'::regprocedure, '{postgres=X/postgres}', false),
        ('api.get_object_visitor_information(text)'::regprocedure, '{postgres=X/postgres,authenticated=X/postgres}', true),
        ('api.save_object_visitor_information(text,jsonb,jsonb)'::regprocedure, '{postgres=X/postgres,authenticated=X/postgres}', true),
        ('api.get_dashboard_completeness(public.object_type[],public.object_status[],jsonb,date,date,integer)'::regprocedure, '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', true),
        ('internal.capture_dashboard_realm_snapshots(date,boolean)'::regprocedure, '{postgres=X/postgres}', false)
      ) reviewed (signature, acl, definer) ON p.oid=reviewed.signature
      WHERE p.proowner<>'postgres'::regrole OR p.proacl::text IS DISTINCT FROM reviewed.acl
         OR p.prosecdef IS DISTINCT FROM reviewed.definer) THEN
    RAISE EXCEPTION 'Unexpected PNA completion routine or view privileges' USING ERRCODE='55000';
  END IF;
END $metadata$;

DO $view_postimage$
BEGIN
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.replace(pg_catalog.pg_get_viewdef('internal.v_object_essentials'::regclass,true),chr(13),''),'UTF8')),'hex')
      <> 'cda96aef24fd1461cb98d9f2e270dd167add15c637ff1f7dba116303e575f7b5' THEN
    RAISE EXCEPTION 'PNA essentials view differs from the rehearsed candidate' USING ERRCODE='55000';
  END IF;
END $view_postimage$;

NOTIFY pgrst,'reload schema';
COMMIT;
