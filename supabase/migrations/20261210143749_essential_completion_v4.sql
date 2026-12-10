-- Additive R1 essential completion. Existing v2/v3 live contracts are retained.
-- Staging stays on v3 until a reviewed operator activation; no publication gate changes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=pg_catalog;
-- New dashboard functions depend on additive Explorer facades installed next.
SET LOCAL check_function_bodies=off;

CREATE TABLE internal.visitor_completion_activation_v4(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 activated_at timestamptz NOT NULL CHECK(isfinite(activated_at)),
 archive_sha256 text NOT NULL CHECK(archive_sha256~'^[0-9a-f]{64}$'),
 release_reference text NOT NULL CHECK(length(btrim(release_reference))>0)
);
ALTER TABLE internal.visitor_completion_activation_v4 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.visitor_completion_activation_v4 FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE internal.visitor_completion_activation_v4 IS
 'Private append-only cutover receipt. Empty means v3. Only reviewed activation with the exact archived completion hash creates its single row.';

SELECT routine_guard.declare_change('internal.visitor_completion_has_text_v4(text)',NULL,'622c76a421c47d57d6850fe1740eef9470b7eed4742ea4b523f0f80624820933','replace');
SELECT routine_guard.declare_change('internal.visitor_completion_media_url_v4(text)',NULL,'6d2358e4ac1f78a6ec2a9a4cf09c5a565147a412acbed3b00e99f1d067d7c71f','replace');
SELECT routine_guard.declare_change('api.get_visitor_completion_model()',NULL,'efd0fcd63e7ed4f1aff5eba7005aad23da4d3a74c4e51ad8165809266fc7bbe6','replace');
SELECT routine_guard.declare_change('internal.visitor_completion_archive_sha256_v4()',NULL,'87e38e049e796bad489a785c6a2813a5b540cc973ede37c1a21a77bc21b55047','replace');
SELECT routine_guard.declare_change('api.get_dashboard_completeness_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)',NULL,'03b7a8be75e79d0447a515d73348f39cf22ea84f6fd41f20f8da06af38d7ff77','replace');
SELECT routine_guard.declare_change('api.get_dashboard_scorecards_v4(public.object_type[],public.object_status[],jsonb,date,date)',NULL,'f3a15367b3578fb16078b7ca9e22c845b485446cee0db196c4d4a55b440f678a','replace');
SELECT routine_guard.declare_change('internal.capture_dashboard_realm_snapshots_v4(date,boolean)',NULL,'902dd862d5b411cef8aa2a51fd5e209ca447dfa28ab5a374120e8c52b945c3cc','replace');
SELECT routine_guard.declare_change('internal.capture_dashboard_realm_snapshots(date,boolean)','be85faceec0de4abecb0496aa8220347ed18a3230429914260d58b12ff65b9db','a60d8dde96b36b0ff0bd6d1fe6d1ba1aaef660fa410d80793a445cba42aa2ada','replace');
SELECT routine_guard.declare_change('api.capture_metric_snapshots(date)','055dd82f1ede7d3694671d8474beca7c6ae0d8640290572e80cd9b5447c23657','9b5f1011779713c101ae17f03db2a38a8245adba3f57cfcdf86e546d7f098e78','replace');
SELECT routine_guard.declare_change('internal.activate_visitor_completion_v4(text,text)',NULL,'5182545e854a0ac0028307cd5eae89f3d2ee868a93875b566a66d2703de47399','replace');

SELECT routine_guard.declare_change('api.get_dashboard_actualisation_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)',NULL,'18b8d4af9cf6f95fb961d0690b92e0a4be70bd95dc13a19c4925a8cec084bd62','replace');
SELECT routine_guard.declare_change('api.get_dashboard_city_distribution_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)',NULL,'77a5ee5e6d0c3f637bbf102491cb181506cf86eaf33152a72eb61ac6d7844b43','replace');
SELECT routine_guard.declare_change('api.get_dashboard_distinction_overview_v4(public.object_type[],public.object_status[],jsonb,date,date)',NULL,'fb739c0f2923aafc55089ba66fb797812a3b11220bd2756ced8ff837bae76ebc','replace');
SELECT routine_guard.declare_change('api.get_dashboard_type_breakdown_v4(public.object_type[],public.object_status[],jsonb,date,date)',NULL,'ddb40361ce08fee3b9794b8a2e1ccb1c6e5d4d36dd6f03e1b6344d89c6361e1d','replace');

CREATE FUNCTION internal.visitor_completion_has_text_v4(p_value text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER
SET search_path=pg_catalog
AS $function$
 SELECT COALESCE(length(btrim(p_value,U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))>0,false);
$function$;

CREATE FUNCTION internal.visitor_completion_media_url_v4(p_value text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER
SET search_path=pg_catalog
AS $function$
 WITH candidate AS (
   SELECT btrim(p_value,U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') AS url
 ), parsed AS (
   SELECT url,regexp_match(url COLLATE "C",'^https?://([a-z0-9]([a-z0-9.-]*[a-z0-9])?)(:([0-9]{1,5}))?([/?#].*)?$','i') AS parts FROM candidate
 )
 SELECT COALESCE(parts IS NOT NULL AND strpos(url,chr(92))=0 AND url COLLATE "C" !~ U&'[\0001-\0020\007F]'
   AND (parts[4] IS NULL OR parts[4]::integer<=65535),false) FROM parsed;
$function$;

CREATE VIEW internal.v_object_essentials_v4 WITH (security_invoker=true) AS
WITH base AS (
 SELECT o.id AS object_id,o.object_type,
   internal.visitor_completion_has_text_v4(o.name) AND (NOT EXISTS(
     SELECT 1 FROM public.ref_code_domain_registry registry
     WHERE registry.domain='taxonomy_'||lower(o.object_type::text)
       AND registry.is_active AND registry.is_taxonomy
       AND (registry.object_type IS NULL OR registry.object_type=o.object_type)
   ) OR EXISTS(
     SELECT 1 FROM public.object_taxonomy x JOIN public.ref_code r ON r.id=x.ref_code_id AND r.domain=x.domain
     WHERE x.object_id=o.id AND x.domain='taxonomy_'||lower(o.object_type::text) AND r.is_assignable
   )) AS e_identity,
   internal.has_valid_object_main_gps(o.id) AS e_location,
   EXISTS(SELECT 1 FROM public.contact_channel c WHERE c.object_id=o.id AND c.is_public IS TRUE
     AND internal.visitor_completion_has_text_v4(c.value)) AS e_contact,
   EXISTS(
     SELECT 1 FROM public.object_description d
     WHERE d.object_id=o.id AND d.org_object_id IS NULL AND (d.visibility IS NULL OR d.visibility='public')
       AND ((internal.visitor_completion_has_text_v4(d.description) AND internal.visitor_completion_has_text_v4(d.description_chapo))
         OR EXISTS(
           SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(d.description_i18n)='object' THEN d.description_i18n ELSE '{}' END) body
           JOIN jsonb_each(CASE WHEN jsonb_typeof(d.description_chapo_i18n)='object' THEN d.description_chapo_i18n ELSE '{}' END) chapo
             ON chapo.key=body.key
           WHERE jsonb_typeof(body.value)='string' AND jsonb_typeof(chapo.value)='string'
             AND internal.visitor_completion_has_text_v4(body.value#>>'{}')
             AND internal.visitor_completion_has_text_v4(chapo.value#>>'{}')
         ))
   ) AS e_description,
   EXISTS(
     SELECT 1 FROM public.media m JOIN public.ref_code_media_type t ON t.id=m.media_type_id
     WHERE m.object_id=o.id AND m.place_id IS NULL
       AND t.code IN ('photo','video') AND m.is_published IS TRUE
       AND (m.visibility IS NULL OR m.visibility='public') AND internal.visitor_completion_media_url_v4(m.url)
       AND (m.rights_expires_at IS NULL OR (isfinite(m.rights_expires_at) AND m.rights_expires_at>=(now() AT TIME ZONE 'Indian/Reunion')::date))
   ) AS e_public_media,
   EXISTS(
     SELECT 1 FROM public.object_capacity c JOIN public.ref_capacity_metric mt ON mt.id=c.metric_id
     WHERE c.object_id=o.id AND c.value_integer>0
       AND (mt.code='max_capacity' OR (o.object_type IN ('HPA','CAMP') AND mt.code='pitches'))
       AND (c.effective_from IS NULL OR (isfinite(c.effective_from) AND c.effective_from<=(now() AT TIME ZONE 'Indian/Reunion')::date))
       AND (c.effective_to IS NULL OR (isfinite(c.effective_to) AND c.effective_to>=(now() AT TIME ZONE 'Indian/Reunion')::date))
   ) OR (
     EXISTS(SELECT 1 FROM public.object_room_type r WHERE r.object_id=o.id AND r.is_published IS TRUE)
     AND NOT EXISTS(
       SELECT 1 FROM public.object_room_type r WHERE r.object_id=o.id AND r.is_published IS TRUE
         AND NOT(COALESCE(r.total_rooms,0)>0 AND (
           COALESCE(r.capacity_total,0)>0
           OR (COALESCE(r.capacity_adults,0)>=0 AND COALESCE(r.capacity_children,0)>=0
             AND COALESCE(r.capacity_adults,0)::bigint+COALESCE(r.capacity_children,0)::bigint>0)
         ))
     )
   ) AS e_capacity,
   EXISTS(SELECT 1 FROM public.object_fma f WHERE f.object_id=o.id AND isfinite(f.event_start_date)
     AND (f.event_end_date IS NULL OR (isfinite(f.event_end_date) AND f.event_end_date>=f.event_start_date)))
   OR EXISTS(SELECT 1 FROM public.object_fma_occurrence f WHERE f.object_id=o.id AND isfinite(f.start_at)
     AND (f.end_at IS NULL OR (isfinite(f.end_at) AND f.end_at>=f.start_at))) AS e_event_date,
   EXISTS(SELECT 1 FROM public.object_iti i WHERE i.object_id=o.id AND i.geom IS NOT NULL
     AND NOT extensions.st_isempty(i.geom::extensions.geometry)
     AND extensions.st_geometrytype(i.geom::extensions.geometry)='ST_LineString'
     AND extensions.st_npoints(i.geom::extensions.geometry)>=2
     AND extensions.st_isvalid(i.geom::extensions.geometry)) AS e_itinerary,
   vi.no_public_contact
 FROM public.object o LEFT JOIN internal.object_visitor_information vi ON vi.object_id=o.id
 WHERE o.object_type<>'ORG'
), scoped AS (
 SELECT b.*,NOT(object_type='PNA' AND no_public_contact IS TRUE AND NOT e_contact) AS a_contact,
   object_type IN ('HOT','HLO','RVA','HPA','CAMP') AS a_capacity,
   object_type='FMA' AS a_event_date,object_type='ITI' AS a_itinerary
 FROM base b
)
SELECT s.object_id,s.object_type,checks.missing_essentials,checks.essential_earned,checks.essential_applicable_count,
 'visitor-completion-v4'::text AS model_version,
 s.e_identity,s.e_location,s.e_contact,s.e_description,s.e_public_media,s.e_capacity,s.e_event_date,s.e_itinerary,
 s.a_contact,s.a_capacity,s.a_event_date,s.a_itinerary
FROM scoped s
CROSS JOIN LATERAL (
 SELECT COALESCE(array_agg(code ORDER BY position) FILTER(WHERE applicable AND NOT satisfied),ARRAY[]::text[]) AS missing_essentials,
   count(*) FILTER(WHERE applicable AND satisfied)::numeric AS essential_earned,
   count(*) FILTER(WHERE applicable)::integer AS essential_applicable_count
 FROM (VALUES
   (1,'identity',true,s.e_identity),(2,'location',true,s.e_location),
   (3,'contact',s.a_contact,s.e_contact),(4,'description',true,s.e_description),
   (5,'public_media',true,s.e_public_media),(6,'capacity',s.a_capacity,s.e_capacity),
   (7,'event_date',s.a_event_date,s.e_event_date),(8,'itinerary',s.a_itinerary,s.e_itinerary)
 ) checks(position,code,applicable,satisfied)
) checks;


CREATE FUNCTION api.get_visitor_completion_model()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog
AS $function$
 SELECT jsonb_build_object(
   'model_version',CASE WHEN EXISTS(SELECT 1 FROM internal.visitor_completion_activation_v4 a WHERE a.activated_at<=now())
      THEN 'visitor-completion-v4' ELSE 'visitor-completion-v3' END,
   'as_of',(now() AT TIME ZONE 'Indian/Reunion')::date);
$function$;

CREATE FUNCTION internal.visitor_completion_archive_sha256_v4()
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog
AS $function$
 SELECT encode(sha256(convert_to(COALESCE(string_agg(to_jsonb(s)::text,E'\n'
   ORDER BY s.snapshot_date,s.is_test,s.scope,s.scope_key,s.metric_key),''),'UTF8')),'hex')
 FROM public.metric_snapshot s
 WHERE s.metric_key IN ('completeness_avg','completeness_complete_pct',
   'completeness_v2_avg','completeness_v2_complete_pct','completeness_v3_avg','completeness_v3_complete_pct');
$function$;

CREATE OR REPLACE FUNCTION api.get_dashboard_completeness_v4(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date, p_below_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'internal', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
  WITH filtered_ids AS (
    SELECT object_id
    FROM internal.get_filtered_object_ids_for_completion(
      p_filters,
      COALESCE(p_types, ARRAY(
        SELECT t FROM unnest(enum_range(null::object_type)) AS t WHERE t <> 'ORG'
      )),
      COALESCE(p_status, ARRAY['published']::object_status[]),NULL::text
    )
  ),
  scored AS (
    SELECT
      e.object_id AS id, e.object_type, o.name,
      CASE WHEN cardinality(e.missing_essentials)=0 THEN 100
           ELSE LEAST(99,ROUND(100.0*e.essential_earned/e.essential_applicable_count)::int) END AS score,
      cardinality(e.missing_essentials)=0 AS complete,
      e.missing_essentials AS missing_fields
    FROM   internal.v_object_essentials_v4 e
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
    'model_version', 'visitor-completion-v4',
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
$function$
;

CREATE OR REPLACE FUNCTION api.get_dashboard_scorecards_v4(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
  WITH filtered_ids AS (
    SELECT object_id
    FROM internal.get_filtered_object_ids_for_completion(
      p_filters,
      COALESCE(p_types, ARRAY(
        SELECT t
        FROM   unnest(enum_range(null::object_type)) AS t
        WHERE  t <> 'ORG'
      )),
      COALESCE(p_status, ARRAY['published']::object_status[]),NULL::text
    )
  ),
  scoped AS (
    SELECT o.id, o.status, o.created_at
    FROM   object o
    JOIN   filtered_ids f ON f.object_id = o.id
    WHERE  o.object_type <> 'ORG'
      AND  (p_updated_at_from IS NULL OR o.updated_at >= p_updated_at_from::timestamptz)
      AND  (p_updated_at_to   IS NULL OR o.updated_at <  (p_updated_at_to + 1)::timestamptz)
  ),
  metrics AS (
    SELECT
      COUNT(*)                                                           AS total,
      COUNT(*) FILTER (WHERE status = 'published')                      AS published,
      COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')  AS delta_30d,
      COUNT(*) FILTER (
        WHERE created_at >= NOW() - INTERVAL '60 days'
          AND created_at <  NOW() - INTERVAL '30 days'
      )                                                                  AS prior_30d
    FROM scoped
  ),
  pending AS (
    SELECT
      COUNT(*) FILTER (WHERE pc.status = 'pending')                               AS cnt,
      ROUND(
        (AVG(
          EXTRACT(EPOCH FROM (COALESCE(pc.applied_at, pc.reviewed_at) - pc.submitted_at))
          / 86400.0
        ) FILTER (
          WHERE pc.status IN ('approved', 'rejected', 'applied')
            AND COALESCE(pc.applied_at, pc.reviewed_at) IS NOT NULL
        ))::numeric,
        1
      )                                                                            AS avg_days
    FROM pending_change pc
    WHERE pc.object_id IN (SELECT object_id FROM filtered_ids)
  ),
  completeness AS (
    SELECT
      SUM((r.value->>'total')::int)                                          AS comp_total,
      SUM((r.value->>'avg_score')::numeric * (r.value->>'total')::int)       AS comp_weighted
    FROM jsonb_array_elements(
           COALESCE(
             api.get_dashboard_completeness_v4(
               p_types, p_status, p_filters, p_updated_at_from, p_updated_at_to, 0
             ) -> 'rows',
             '[]'::jsonb
           )
         ) AS r(value)
  ),
  distinctions AS (
    SELECT COUNT(DISTINCT oc.object_id) AS cnt
    FROM   object_classification oc
    JOIN   ref_classification_scheme s ON s.id = oc.scheme_id
    WHERE  oc.status = 'granted'
      AND  s.is_distinction = TRUE
      AND  oc.object_id IN (SELECT id FROM scoped)
  )
  SELECT jsonb_build_object(
    'total',                m.total,
    'published',            m.published,
    'published_pct',        COALESCE(ROUND(m.published * 100.0 / NULLIF(m.total, 0), 1), 0.0),
    'avg_completeness',     CASE WHEN COALESCE(cp.comp_total, 0) = 0 THEN NULL
                                 ELSE ROUND(cp.comp_weighted / cp.comp_total, 1) END,
    'distinctions',         d.cnt,
    'distinctions_pct',     COALESCE(ROUND(d.cnt * 100.0 / NULLIF(m.total, 0), 1), 0.0),
    'pending_changes',      p.cnt,
    'delta_30d',            m.delta_30d,
    'delta_pct',            CASE
                              WHEN COALESCE(m.prior_30d, 0) = 0 THEN NULL
                              ELSE ROUND((m.delta_30d::numeric / m.prior_30d - 1) * 100, 1)
                            END,
    'avg_processing_days',  p.avg_days
  )
  FROM metrics m, pending p, completeness cp, distinctions d;
$function$
;

CREATE OR REPLACE FUNCTION internal.capture_dashboard_realm_snapshots_v4(p_date date, p_is_test boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'internal', 'api', 'pg_temp'
AS $function$
DECLARE v_rows integer;
BEGIN
  IF p_date IS NULL OR p_is_test IS NULL THEN
    RAISE EXCEPTION 'Snapshot date and realm are required' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('bertel.visitor_completion.capture_activation.v4',0));

  WITH objects AS MATERIALIZED (
    SELECT o.id, o.object_type, o.status FROM public.object o
    WHERE o.object_type <> 'ORG' AND o.is_test = p_is_test
  ),
  scored AS (
    SELECT e.object_type,
      CASE WHEN cardinality(e.missing_essentials)=0 THEN 100
           ELSE LEAST(99,ROUND(100.0*e.essential_earned/e.essential_applicable_count)::int) END AS score,
      cardinality(e.missing_essentials)=0 AS complete
    FROM internal.v_object_essentials_v4 e
    JOIN objects o ON o.id = e.object_id WHERE o.status = 'published'
      AND p_date=(now() AT TIME ZONE 'Indian/Reunion')::date
      AND EXISTS(SELECT 1 FROM internal.visitor_completion_activation_v4 a WHERE a.activated_at<=now())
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
      'completeness_v4_avg',
      avg_score::numeric, total FROM completeness
    UNION ALL
    SELECT 'type', object_type::text,
      'completeness_v4_complete_pct',
      complete_pct, total FROM completeness
    UNION ALL
    SELECT 'global', '', 'completeness_v4_avg',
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
END $function$
;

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

  PERFORM pg_advisory_xact_lock(hashtextextended('bertel.visitor_completion.capture_activation.v4',0));
  IF EXISTS(SELECT 1 FROM internal.visitor_completion_activation_v4 a WHERE a.activated_at<=now()) THEN
    RETURN internal.capture_dashboard_realm_snapshots_v4(p_date,p_is_test);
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
END $function$
;

CREATE OR REPLACE FUNCTION api.capture_metric_snapshots(p_date date DEFAULT ((now() AT TIME ZONE 'Indian/Reunion')::date))
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'internal', 'pg_temp'
AS $function$
DECLARE v_real integer; v_test integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('bertel.visitor_completion.capture_activation.v4',0));
  v_real := internal.capture_dashboard_realm_snapshots(p_date, false);
  v_test := internal.capture_dashboard_realm_snapshots(p_date, true);
  RETURN v_real + v_test;
END $function$
;

CREATE OR REPLACE FUNCTION api.get_dashboard_actualisation_v4(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date, p_threshold_days integer DEFAULT 90)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
  WITH filtered_ids AS (
    SELECT object_id
    FROM internal.get_filtered_object_ids_for_completion(
      p_filters,
      COALESCE(p_types, ARRAY(
        SELECT t
        FROM   unnest(enum_range(null::object_type)) AS t
        WHERE  t <> 'ORG'
      )),
      COALESCE(p_status, ARRAY['published']::object_status[]),NULL::text
    )
  ),
  scoped AS (
    SELECT o.object_type, o.updated_at
    FROM   object o
    JOIN   filtered_ids f ON f.object_id = o.id
    WHERE  o.object_type <> 'ORG'
      AND  (p_updated_at_from IS NULL OR o.updated_at >= p_updated_at_from::timestamptz)
      AND  (p_updated_at_to   IS NULL OR o.updated_at <  (p_updated_at_to + 1)::timestamptz)
  ),
  by_type AS (
    SELECT
      object_type::TEXT                                                   AS type,
      COUNT(*)                                                            AS total,
      COUNT(*) FILTER (
        WHERE updated_at >= NOW() - make_interval(days => p_threshold_days)
      )                                                                   AS up_to_date,
      COUNT(*) FILTER (
        WHERE updated_at <  NOW() - make_interval(days => p_threshold_days)
          AND updated_at >= NOW() - make_interval(days => p_threshold_days * 2)
      )                                                                   AS to_review,
      COUNT(*) FILTER (
        WHERE updated_at <  NOW() - make_interval(days => p_threshold_days * 2)
      )                                                                   AS stale
    FROM scoped
    GROUP BY object_type
  )
  SELECT jsonb_build_object(
    'threshold_days', p_threshold_days,
    'rows', COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'type',         type,
          'total',        total,
          'up_to_date',   up_to_date,
          'to_review',    to_review,
          'stale',        stale,
          'rate',         ROUND(up_to_date * 100.0 / NULLIF(total, 0), 1),
          'weekly_rates', NULL::jsonb
        )
        ORDER BY type
      ),
      '[]'::jsonb
    )
  )
  FROM by_type;
$function$
;

CREATE OR REPLACE FUNCTION api.get_dashboard_city_distribution_v4(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
  WITH filtered_ids AS (
    SELECT object_id
    FROM internal.get_filtered_object_ids_for_completion(
      p_filters,
      COALESCE(p_types, ARRAY(
        SELECT t
        FROM   unnest(enum_range(null::object_type)) AS t
        WHERE  t <> 'ORG'
      )),
      COALESCE(p_status, ARRAY['published']::object_status[]),NULL::text
    )
  ),
  scoped AS (
    SELECT o.id, o.created_at
    FROM   object o
    JOIN   filtered_ids f ON f.object_id = o.id
    WHERE  o.object_type <> 'ORG'
      AND  (p_updated_at_from IS NULL OR o.updated_at >= p_updated_at_from::timestamptz)
      AND  (p_updated_at_to   IS NULL OR o.updated_at <  (p_updated_at_to + 1)::timestamptz)
  ),
  city_counts AS (
    SELECT
      loc.city,
      COUNT(DISTINCT s.id)                                                AS cnt,
      COUNT(DISTINCT s.id) FILTER (
        WHERE s.created_at >= NOW() - INTERVAL '30 days'
      )                                                                   AS delta_30d
    FROM   scoped s
    JOIN   object_location loc
      ON   loc.object_id        = s.id
      AND  loc.is_main_location = TRUE
      AND  loc.city             IS NOT NULL
      AND  loc.city             <> ''
    GROUP BY loc.city
    ORDER BY cnt DESC
    LIMIT p_limit
  )
  SELECT jsonb_build_object(
    'rows', COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'city',      city,
          'count',     cnt,
          'delta_30d', delta_30d
        )
        ORDER BY cnt DESC
      ),
      '[]'::jsonb
    )
  )
  FROM city_counts;
$function$
;

CREATE OR REPLACE FUNCTION api.get_dashboard_distinction_overview_v4(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
  WITH filtered_ids AS (
    SELECT object_id
    FROM   internal.get_filtered_object_ids_for_completion(
      p_filters,
      COALESCE(p_types, ARRAY(
        SELECT t FROM unnest(enum_range(null::object_type)) AS t WHERE t <> 'ORG'
      )),
      COALESCE(p_status, ARRAY['published']::object_status[]),NULL::text
    )
  ),
  scoped AS (
    SELECT o.id
    FROM   object o
    JOIN   filtered_ids f ON f.object_id = o.id
    WHERE  o.object_type <> 'ORG'
      AND  (p_updated_at_from IS NULL OR o.updated_at >= p_updated_at_from::timestamptz)
      AND  (p_updated_at_to   IS NULL OR o.updated_at <  (p_updated_at_to + 1)::timestamptz)
  ),
  -- Schemes flagged is_distinction = TRUE in ref_classification_scheme.
  -- New labels are picked up automatically when seeded with that flag set;
  -- no SQL change required here.
  distinctions AS (
    SELECT oc.object_id, s.code AS scheme_code, s.name AS scheme_name, s.display_group
    FROM   object_classification oc
    JOIN   ref_classification_scheme s ON s.id = oc.scheme_id
    WHERE  oc.status = 'granted'
      AND  s.is_distinction = TRUE
      AND  oc.object_id IN (SELECT id FROM scoped)
  ),
  by_scheme AS (
    SELECT scheme_code, scheme_name, display_group, COUNT(DISTINCT object_id) AS cnt
    FROM   distinctions
    GROUP  BY scheme_code, scheme_name, display_group
  ),
  totals AS (
    SELECT COUNT(*) AS total_scoped FROM scoped
  ),
  with_dist AS (
    SELECT COUNT(DISTINCT object_id) AS cnt FROM distinctions
  )
  SELECT jsonb_build_object(
    'total_scoped',        t.total_scoped,
    'with_distinction',    d.cnt,
    'without_distinction', t.total_scoped - d.cnt,
    'distinction_pct',     COALESCE(ROUND(d.cnt * 100.0 / NULLIF(t.total_scoped, 0), 1), 0.0),
    'by_scheme',           COALESCE(
                             (SELECT jsonb_agg(
                                jsonb_build_object(
                                  'scheme_code',   bs.scheme_code,
                                  'scheme_name',   bs.scheme_name,
                                  'display_group', bs.display_group,
                                  'count',         bs.cnt
                                ) ORDER BY bs.cnt DESC
                              )
                              FROM by_scheme bs
                             ),
                             '[]'::jsonb
                           )
  )
  FROM totals t, with_dist d;
$function$
;

CREATE OR REPLACE FUNCTION api.get_dashboard_type_breakdown_v4(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
  WITH filtered_ids AS (
    SELECT object_id
    FROM internal.get_filtered_object_ids_for_completion(
      p_filters,
      COALESCE(p_types, ARRAY(
        SELECT t
        FROM   unnest(enum_range(null::object_type)) AS t
        WHERE  t <> 'ORG'
      )),
      COALESCE(p_status, ARRAY['published']::object_status[]),NULL::text
    )
  ),
  scoped AS (
    SELECT o.object_type, o.status
    FROM   object o
    JOIN   filtered_ids f ON f.object_id = o.id
    WHERE  o.object_type <> 'ORG'
      AND  (p_updated_at_from IS NULL OR o.updated_at >= p_updated_at_from::timestamptz)
      AND  (p_updated_at_to   IS NULL OR o.updated_at <  (p_updated_at_to + 1)::timestamptz)
  ),
  breakdown AS (
    SELECT
      object_type::TEXT                                                   AS type,
      COUNT(*)                                                            AS cnt,
      COUNT(*) FILTER (WHERE status = 'published')                       AS published,
      COUNT(*) FILTER (WHERE status = 'draft')                           AS draft,
      COUNT(*) FILTER (WHERE status = 'archived')                        AS archived,
      SUM(COUNT(*)) OVER ()                                               AS grand_total
    FROM scoped
    GROUP BY object_type
  )
  SELECT jsonb_build_object(
    'total', COALESCE(MAX(grand_total), 0),
    'rows',  COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'type',         type,
          'count',        cnt,
          'published',    published,
          'draft',        draft,
          'archived',     archived,
          'pct_of_total', ROUND(cnt * 100.0 / NULLIF(grand_total, 0), 1)
        )
        ORDER BY cnt DESC
      ),
      '[]'::jsonb
    )
  )
  FROM breakdown;
$function$
;

CREATE FUNCTION internal.activate_visitor_completion_v4(p_expected_archive_sha256 text,p_release_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog
AS $function$
DECLARE v_existing internal.visitor_completion_activation_v4%ROWTYPE; v_rows integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('bertel.visitor_completion.capture_activation.v4',0));
 IF EXISTS(SELECT 1 FROM unnest(ARRAY[
   'internal.get_filtered_object_ids_for_completion(jsonb,public.object_type[],public.object_status[],text)',
   'api.get_filtered_object_ids_v4(jsonb,public.object_type[],public.object_status[],text)',
   'api.object_missing_essentials_v4(text[])',
   'api.list_object_resources_filtered_page_v4(text,text[],integer,jsonb,public.object_type[],public.object_status[],text,text,boolean,text,text)',
   'api.list_object_markers_v4(public.object_type[],public.object_status[],jsonb,text)',
   'api.get_dashboard_actualisation_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)',
   'api.get_dashboard_city_distribution_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)',
   'api.get_dashboard_distinction_overview_v4(public.object_type[],public.object_status[],jsonb,date,date)',
   'api.get_dashboard_type_breakdown_v4(public.object_type[],public.object_status[],jsonb,date,date)'
 ]) required(identity) WHERE to_regprocedure(required.identity) IS NULL) THEN
   RAISE EXCEPTION 'Completion v4 activation requires the complete reviewed Explorer facade migration' USING ERRCODE='55000';
 END IF;
 IF p_expected_archive_sha256 IS NULL OR p_expected_archive_sha256 !~ '^[0-9a-f]{64}$'
    OR NOT internal.visitor_completion_has_text_v4(p_release_reference) THEN
   RAISE EXCEPTION 'A reviewed completion archive hash and release reference are required' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v_existing FROM internal.visitor_completion_activation_v4 WHERE singleton;
 IF FOUND THEN
   IF v_existing.archive_sha256=p_expected_archive_sha256 AND v_existing.release_reference=p_release_reference THEN
     RETURN api.get_visitor_completion_model();
   END IF;
   RAISE EXCEPTION 'Completion v4 is already activated; its cutover is immutable' USING ERRCODE='55000';
 END IF;
 IF internal.visitor_completion_archive_sha256_v4() IS DISTINCT FROM p_expected_archive_sha256 THEN
   RAISE EXCEPTION 'Completion archive drifted since the reviewed cutover preflight' USING ERRCODE='55000';
 END IF;
 INSERT INTO internal.visitor_completion_activation_v4(singleton,activated_at,archive_sha256,release_reference)
 VALUES(true,now(),p_expected_archive_sha256,p_release_reference);
 v_rows:=api.capture_metric_snapshots((now() AT TIME ZONE 'Indian/Reunion')::date);
 IF internal.visitor_completion_archive_sha256_v4() IS DISTINCT FROM p_expected_archive_sha256 THEN
   RAISE EXCEPTION 'Completion activation changed an archived formula observation' USING ERRCODE='55000';
 END IF;
 RETURN api.get_visitor_completion_model()||jsonb_build_object('captured_rows',v_rows);
END;
$function$;

REVOKE ALL ON FUNCTION internal.visitor_completion_has_text_v4(text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION internal.visitor_completion_media_url_v4(text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION api.get_visitor_completion_model() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION internal.visitor_completion_archive_sha256_v4() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION api.get_dashboard_completeness_v4(public.object_type[],public.object_status[],jsonb,date,date,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION api.get_dashboard_scorecards_v4(public.object_type[],public.object_status[],jsonb,date,date) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION internal.capture_dashboard_realm_snapshots_v4(date,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION internal.capture_dashboard_realm_snapshots(date,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION api.capture_metric_snapshots(date) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION internal.activate_visitor_completion_v4(text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION api.get_visitor_completion_model() TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION api.get_dashboard_completeness_v4(public.object_type[],public.object_status[],jsonb,date,date,integer) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION api.get_dashboard_scorecards_v4(public.object_type[],public.object_status[],jsonb,date,date) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION api.capture_metric_snapshots(date) TO service_role;

COMMENT ON VIEW internal.v_object_essentials_v4 IS 'R1 data-only binary visitor requirements; rights and optional enrichment are outside the score. Same as-of date as the activation RPC.';
COMMENT ON FUNCTION api.get_dashboard_completeness_v4(public.object_type[],public.object_status[],jsonb,date,date,integer) IS 'Additive v4 essential score; unchanged caller filters and realm. completion_model=v4 is explicit in the filter payload.';
COMMENT ON FUNCTION api.capture_metric_snapshots(date) IS 'Capture current KPI stocks in both realms. At v4 activation old completion keys freeze. Only authoritative Reunion today emits new completion metrics; explicit other dates retain non-completion KPI behavior.';

REVOKE ALL ON FUNCTION api.get_dashboard_actualisation_v4(public.object_type[],public.object_status[],jsonb,date,date,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION api.get_dashboard_actualisation_v4(public.object_type[],public.object_status[],jsonb,date,date,integer) TO authenticated,service_role;
REVOKE ALL ON FUNCTION api.get_dashboard_city_distribution_v4(public.object_type[],public.object_status[],jsonb,date,date,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION api.get_dashboard_city_distribution_v4(public.object_type[],public.object_status[],jsonb,date,date,integer) TO authenticated,service_role;
REVOKE ALL ON FUNCTION api.get_dashboard_distinction_overview_v4(public.object_type[],public.object_status[],jsonb,date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION api.get_dashboard_distinction_overview_v4(public.object_type[],public.object_status[],jsonb,date,date) TO authenticated,service_role;
REVOKE ALL ON FUNCTION api.get_dashboard_type_breakdown_v4(public.object_type[],public.object_status[],jsonb,date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION api.get_dashboard_type_breakdown_v4(public.object_type[],public.object_status[],jsonb,date,date) TO authenticated,service_role;

DO $metadata$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN (VALUES
   ('internal.visitor_completion_has_text_v4(text)'::regprocedure,'{postgres=X/postgres}'),
   ('internal.visitor_completion_media_url_v4(text)'::regprocedure,'{postgres=X/postgres}'),
   ('api.get_visitor_completion_model()'::regprocedure,'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
   ('internal.visitor_completion_archive_sha256_v4()'::regprocedure,'{postgres=X/postgres}'),
   ('api.get_dashboard_completeness_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)'::regprocedure,'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
   ('api.get_dashboard_scorecards_v4(public.object_type[],public.object_status[],jsonb,date,date)'::regprocedure,'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
   ('internal.capture_dashboard_realm_snapshots_v4(date,boolean)'::regprocedure,'{postgres=X/postgres}'),
   ('internal.capture_dashboard_realm_snapshots(date,boolean)'::regprocedure,'{postgres=X/postgres}'),
   ('api.capture_metric_snapshots(date)'::regprocedure,'{postgres=X/postgres,service_role=X/postgres}'),
   ('internal.activate_visitor_completion_v4(text,text)'::regprocedure,'{postgres=X/postgres}'),
   ('api.get_dashboard_actualisation_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)'::regprocedure,'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
   ('api.get_dashboard_city_distribution_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)'::regprocedure,'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
   ('api.get_dashboard_distinction_overview_v4(public.object_type[],public.object_status[],jsonb,date,date)'::regprocedure,'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
   ('api.get_dashboard_type_breakdown_v4(public.object_type[],public.object_status[],jsonb,date,date)'::regprocedure,'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}')
 ) reviewed(signature,acl) ON p.oid=reviewed.signature
 WHERE p.proowner<>'postgres'::regrole OR p.proacl::text IS DISTINCT FROM reviewed.acl)
 OR has_table_privilege('authenticated','internal.v_object_essentials_v4','SELECT')
 OR has_table_privilege('service_role','internal.visitor_completion_activation_v4','INSERT') THEN
   RAISE EXCEPTION 'Unexpected essential completion v4 privileges' USING ERRCODE='55000';
 END IF;
END $metadata$;

NOTIFY pgrst,'reload schema';
DO $view_postimage$
BEGIN
 IF encode(sha256(convert_to(replace(pg_get_viewdef('internal.v_object_essentials_v4'::regclass,true),chr(13),''),'UTF8')),'hex')
   <>'f7c00e1db22d01c5b93bf5d140de6fdf9e3f82b3a7848c95e763d9b61718572b' THEN
   RAISE EXCEPTION 'Essential completion v4 view differs from the rehearsed candidate' USING ERRCODE='55000';
 END IF;
END $view_postimage$;
COMMIT;
