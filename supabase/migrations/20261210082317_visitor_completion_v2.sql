-- Visitor completion v2: applicable essentials, explicit natural-site access,
-- main GPS/commune, and authoritative attached photos. Based on the complete live
-- definitions captured in docs/releases/2026-12-10-visitor-completion-preimage.json.
-- The Explorer strict zero-attached-Photos projection from #255 is untouched.
-- The view stays live; no materialized refresh or object backfill is required.
-- Historical v1 snapshots remain immutable; all subsequent captures use v2 keys.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=public,pg_catalog;

DO $view_preimage$
BEGIN
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.replace(pg_catalog.pg_get_viewdef('internal.v_object_essentials'::regclass,true),chr(13),''),'UTF8')),'hex')
      <> 'e1c703b6c6270368ef4404f6648b8faf115fa67cc672e12ccca4167b3cc3c7fe' THEN
    RAISE EXCEPTION 'Unsupported installed essentials view; rebase v2 on the current definition' USING ERRCODE='55000';
  END IF;
END $view_preimage$;

SELECT routine_guard.declare_change(
 'api.get_dashboard_completeness(public.object_type[],public.object_status[],jsonb,date,date,integer)',
 '00f21e44443ef3eb1200ccef4eed6c566270e622a79dca7288ae6c788c73c1f3',
 'c19c91765dc2ceab608f6b8c3519fa72c3d2ccfa5be55031d8014e0a5dc1953e','replace');
SELECT routine_guard.declare_change(
 'internal.capture_dashboard_realm_snapshots(date,boolean)',
 '2a4d84bee73b734432cd6cf891c3cdb6ec28c21693d1735139049c60d590b0cd',
 '38b95b2fdd7a3f724a2c0fc150058dd2e09c1aa735bd45e61fadf1cebde7f473','replace');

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
                  WHERE c.object_id = o.id AND c.is_public AND NULLIF(btrim(c.value), ''::text) IS NOT NULL)) AS e_contact,
            (EXISTS ( SELECT 1
                   FROM object_description d
                  WHERE d.object_id = o.id AND d.org_object_id IS NULL AND NULLIF(btrim(d.description), ''::text) IS NOT NULL AND NULLIF(btrim(d.description_chapo), ''::text) IS NOT NULL)) AS e_desc,
            ( SELECT count(*) AS count
                   FROM media m
                   JOIN public.ref_code_media_type photo_type ON photo_type.id=m.media_type_id
                  WHERE m.object_id = o.id AND photo_type.code='photo') AS n_photos,
                CASE
                    WHEN o.object_type = 'FMA'::object_type THEN 1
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
                    WHEN o.object_type = 'PNA'::object_type THEN vi.pna_access IN ('unrestricted','restricted','closed_to_public')
                    WHEN o.object_type IN ('LOI'::object_type,'PCU'::object_type,'PRD'::object_type) THEN
                      CASE WHEN vi.visit_no_offer IS TRUE AND q.own_visit_conflict THEN false
                           ELSE q.own_visit_conflict OR EXISTS (
                             SELECT 1 FROM public.object_amenity am
                             JOIN public.ref_amenity a ON a.id=am.amenity_id
                             LEFT JOIN public.ref_code_amenity_family f ON f.id=a.family_id
                             WHERE am.object_id=o.id
                               AND COALESCE(f.code,'') NOT IN ('accessibility','visit_mediation')
                               AND lower(a.code) NOT IN ('visite_libre','visite_guidee','audioguide')
                           ) END
                    ELSE (EXISTS ( SELECT 1
                       FROM object_amenity am
                      WHERE am.object_id = o.id))
                END AS e_typeblock,
            (EXISTS ( SELECT 1
                   FROM tag_link tl
                  WHERE tl.target_table = 'object'::text AND tl.target_pk = o.id)) AS e_tags,
            CASE WHEN o.object_type IN ('LOI'::object_type,'PCU'::object_type,'PRD'::object_type)
                   AND vi.visit_no_offer IS TRUE AND NOT q.own_visit_conflict
                 THEN EXISTS (
                   SELECT 1 FROM public.object_amenity am
                   JOIN public.ref_amenity a ON a.id=am.amenity_id
                   LEFT JOIN public.ref_code_amenity_family f ON f.id=a.family_id
                   WHERE am.object_id=o.id
                     AND COALESCE(f.code,'') NOT IN ('accessibility','visit_mediation')
                     AND lower(a.code) NOT IN ('visite_libre','visite_guidee','audioguide')
                 )
                 ELSE true END AS a_typeblock
           FROM object o
           LEFT JOIN internal.object_visitor_information vi ON vi.object_id=o.id
           CROSS JOIN LATERAL internal.object_visitor_info_qualifiers(o.id) q
          WHERE o.object_type <> 'ORG'::object_type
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
            WHEN NOT e_contact THEN 'contact'::text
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
            WHEN a_typeblock AND NOT COALESCE(e_typeblock,false) THEN 'type_block'::text
            ELSE NULL::text
        END,
        CASE
            WHEN NOT e_tags THEN 'tags'::text
            ELSE NULL::text
        END], NULL::text) AS missing_essentials,
    a_typeblock,
    (7 + a_typeblock::integer) AS essential_applicable_count,
    (e_name::int + e_subcat::int + e_location::int + e_contact::int + e_desc::int
      + LEAST(n_photos::numeric / photo_target,1.0)
      + CASE WHEN a_typeblock THEN COALESCE(e_typeblock,false)::int ELSE 0 END + e_tags::int) AS essential_earned,
    'visitor-completion-v2'::text AS model_version
   FROM base b;

CREATE OR REPLACE FUNCTION api.get_dashboard_completeness(p_types object_type[] DEFAULT NULL::object_type[], p_status object_status[] DEFAULT ARRAY['published'::object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date, p_below_limit integer DEFAULT 10)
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
    'model_version', 'visitor-completion-v2',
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
    SELECT 'type'::text, object_type::text, 'completeness_v2_avg'::text, avg_score::numeric, total
      FROM completeness
    UNION ALL
    SELECT 'type', object_type::text, 'completeness_v2_complete_pct', complete_pct, total FROM completeness
    UNION ALL
    SELECT 'global', '', 'completeness_v2_avg',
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
 'Visitor completion v2: stable missing identities; main GPS and canonical commune; attached photo rows; PNA explicit access; scoped no-visit exclusion with live conflict checks. Ordinary view, never stale.';
COMMENT ON FUNCTION api.get_dashboard_completeness(public.object_type[],public.object_status[],jsonb,date,date,integer) IS
 'Dashboard essential completion v2. Excludes inapplicable checks, caps incomplete records below 100, preserves caller filtering and stable missing identities. Editor additionally measures expected complementary information.';
COMMENT ON FUNCTION internal.capture_dashboard_realm_snapshots(date,boolean) IS
 'Realm-scoped current observations. Completeness v2 keys preserve all v1 historical snapshots; unrelated metric keys retain their previous behavior.';

DO $view_postimage$
BEGIN
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.replace(pg_catalog.pg_get_viewdef('internal.v_object_essentials'::regclass,true),chr(13),''),'UTF8')),'hex')
      <> 'a0646657a7e8b4c441bdf3fce8548b41910b2b55c8b747a636994412ac60013e' THEN
    RAISE EXCEPTION 'Essentials v2 view differs from the rehearsed candidate' USING ERRCODE='55000';
  END IF;
END $view_postimage$;

-- Match the live grants on fresh installs as well. The historical dashboard
-- bootstrap grants authenticated/service_role without revoking PUBLIC.
REVOKE EXECUTE ON FUNCTION api.get_dashboard_completeness(
  public.object_type[],public.object_status[],jsonb,date,date,integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION internal.capture_dashboard_realm_snapshots(date,boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- Owner and ACL are outside the routine fingerprint.
DO $metadata$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    WHERE p.oid IN (
      'api.get_dashboard_completeness(public.object_type[],public.object_status[],jsonb,date,date,integer)'::regprocedure,
      'internal.capture_dashboard_realm_snapshots(date,boolean)'::regprocedure)
      AND pg_catalog.pg_get_userbyid(p.proowner)<>'postgres'
  ) OR NOT pg_catalog.has_function_privilege('authenticated',
    'api.get_dashboard_completeness(public.object_type[],public.object_status[],jsonb,date,date,integer)','EXECUTE')
    OR NOT pg_catalog.has_function_privilege('service_role',
    'api.get_dashboard_completeness(public.object_type[],public.object_status[],jsonb,date,date,integer)','EXECUTE')
    OR pg_catalog.has_function_privilege('anon',
    'api.get_dashboard_completeness(public.object_type[],public.object_status[],jsonb,date,date,integer)','EXECUTE')
    OR pg_catalog.has_function_privilege('anon',
    'internal.capture_dashboard_realm_snapshots(date,boolean)','EXECUTE')
    OR pg_catalog.has_function_privilege('authenticated',
    'internal.capture_dashboard_realm_snapshots(date,boolean)','EXECUTE')
    OR pg_catalog.has_function_privilege('service_role',
    'internal.capture_dashboard_realm_snapshots(date,boolean)','EXECUTE') THEN
    RAISE EXCEPTION 'Visitor completion routine ownership or permissions drifted' USING ERRCODE='55000';
  END IF;
END $metadata$;
NOTIFY pgrst,'reload schema';
COMMIT;
