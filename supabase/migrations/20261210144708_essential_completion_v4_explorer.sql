-- Add the v4 Explorer facades alongside the existing bookmark and list contract.
-- The two public result facades derive from the reviewed live definitions saved
-- under supabase/releases/20261210_essential_completion_v4/explorer-preimages.json.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

SELECT routine_guard.declare_change(
  'internal.get_filtered_object_ids_for_completion(jsonb,public.object_type[],public.object_status[],text)', NULL,
  'b5e37f01051f3a015e7df4fbf2f60033f0b3c144996bbd2d859180b51034d998', 'replace');
SELECT routine_guard.declare_change(
  'api.get_filtered_object_ids_v4(jsonb,public.object_type[],public.object_status[],text)', NULL,
  '4a2e507cc4e695e01a7e2754fd9699a1a65619a9d671ed0e05cd28b5633af4b3', 'replace');
SELECT routine_guard.declare_change(
  'api.object_missing_essentials_v4(text[])', NULL,
  '5a00d2a2fda488099d226e8c2d42dedbf036ce31d4b6ae2219184ecee662b8cf', 'replace');
SELECT routine_guard.declare_change(
  'api.list_object_resources_filtered_page_v4(text,text[],integer,jsonb,public.object_type[],public.object_status[],text,text,boolean,text,text)', NULL,
  'e6aa47446b67dab1f12a1c6edf667682bb29910859b45dc67b003f8aa87b02f5', 'replace');
SELECT routine_guard.declare_change(
  'api.list_object_markers_v4(public.object_type[],public.object_status[],jsonb,text)', NULL,
  '52d9131b2538587870b80ebceba5a121887c0152a165d6954f07383f91d2c90d', 'replace');

CREATE FUNCTION internal.get_filtered_object_ids_for_completion(
  p_filters jsonb, p_types public.object_type[], p_status public.object_status[], p_search text
)
RETURNS TABLE(object_id text, label_rank integer, label_match jsonb, relevance real)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $function$
DECLARE
  v_filters jsonb := COALESCE(p_filters, '{}'::jsonb);
  v_buckets text[];
  v_missing text[];
BEGIN
  IF v_filters->>'completion_model' IS DISTINCT FROM 'v4' THEN
    RETURN QUERY SELECT f.* FROM api.get_filtered_object_ids(p_filters, p_types, p_status, p_search) f;
    RETURN;
  END IF;
  IF NOT COALESCE(api.current_user_can_edit_objects(), false) THEN
    RETURN QUERY SELECT f.* FROM api.get_filtered_object_ids(
      v_filters - ARRAY['missing_essentials_buckets', 'missing_essentials_any', 'completion_model'],
      p_types, p_status, p_search
    ) f;
    RETURN;
  END IF;

  v_buckets := NULLIF(ARRAY(SELECT jsonb_array_elements_text(v_filters->'missing_essentials_buckets')), ARRAY[]::text[]);
  v_missing := NULLIF(ARRAY(SELECT jsonb_array_elements_text(v_filters->'missing_essentials_any')), ARRAY[]::text[]);
  v_filters := v_filters - ARRAY['missing_essentials_buckets', 'missing_essentials_any', 'completion_model'];
  IF v_buckets IS NULL AND v_missing IS NULL THEN
    RETURN QUERY SELECT f.* FROM api.get_filtered_object_ids(v_filters, p_types, p_status, p_search) f;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT f.*
  FROM api.get_filtered_object_ids(v_filters, p_types, p_status, p_search) f
  JOIN internal.v_object_essentials_v4 e ON e.object_id = f.object_id
  WHERE (
    v_buckets IS NULL OR CASE
      WHEN cardinality(e.missing_essentials) = 0 THEN 'complete'
      WHEN cardinality(e.missing_essentials) <= 2 THEN 'few'
      ELSE 'many'
    END = ANY(v_buckets)
  ) AND (
    v_missing IS NULL
    OR e.missing_essentials && array_remove(v_missing, 'photos')
    OR (
      'photos' = ANY(v_missing)
      AND NOT EXISTS (
        SELECT 1 FROM public.media m
        JOIN public.ref_code_media_type t ON t.id = m.media_type_id
        WHERE m.object_id = f.object_id AND t.code = 'photo'
      )
    )
  );
END
$function$;

-- The existing page facade runs with caller rights. Delegate only this
-- authorization-scoped selection; do not grant it access to the private view.
CREATE FUNCTION api.get_filtered_object_ids_v4(
  p_filters jsonb, p_types public.object_type[], p_status public.object_status[], p_search text
)
RETURNS TABLE(object_id text, label_rank integer, label_match jsonb, relevance real)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
  SELECT f.*
  FROM internal.get_filtered_object_ids_for_completion(
    COALESCE(p_filters, '{}'::jsonb) || '{"completion_model":"v4"}'::jsonb, p_types, p_status, p_search
  ) f
  WHERE f.object_id IN (SELECT api.current_user_readable_object_ids());
$function$;

CREATE FUNCTION api.object_missing_essentials_v4(p_object_ids text[])
 RETURNS TABLE(object_id text, missing text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'internal', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
  SELECT e.object_id, e.missing_essentials
  FROM   internal.v_object_essentials_v4 e
  -- COALESCE(..., FALSE) N'EST PAS DÉCORATIF : current_user_can_edit_objects()
  -- est à TROIS valeurs. Sa chaîne de OR passe par auth.role(), NULL hors
  -- contexte HTTP, donc la fonction rend NULL — pas FALSE — dans toute session
  -- sans JWT. Un WHERE écarterait déjà la ligne, mais on ne laisse pas le sens
  -- de NULL implicite : ici NULL vaut « pas éditeur ».
  WHERE  COALESCE(api.current_user_can_edit_objects(), FALSE)
    AND  e.object_id = ANY(COALESCE(p_object_ids, ARRAY[]::text[]))
    AND  e.object_id IN (SELECT api.current_user_readable_object_ids());
$function$;

CREATE FUNCTION api.list_object_resources_filtered_page_v4(p_cursor text DEFAULT NULL::text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_page_size integer DEFAULT 50, p_filters jsonb DEFAULT '{}'::jsonb, p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_search text DEFAULT NULL::text, p_track_format text DEFAULT 'none'::text, p_include_stages boolean DEFAULT NULL::boolean, p_stage_color text DEFAULT NULL::text, p_view text DEFAULT 'card'::text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'api', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
DECLARE
  v_cur JSONB;
  v_offset INTEGER := 0;
  v_limit  INTEGER := LEAST(GREATEST(COALESCE(p_page_size,50),1), 200);
  v_filters JSONB := COALESCE(p_filters, '{}'::jsonb);
  v_types object_type[] := p_types;
  v_status object_status[] := p_status;
  v_search TEXT := p_search;
  v_lang_prefs TEXT[] := p_lang_prefs;
  v_total BIGINT;
  v_cursor JSONB;
  v_next TEXT;
  v_data JSONB;
  v_track TEXT := lower(coalesce(p_track_format,'none'));
  v_inc   BOOLEAN := p_include_stages;
  v_color TEXT    := p_stage_color;
  v_render_enabled BOOLEAN := TRUE;
  v_render_locale TEXT := NULL;
  v_render_tz TEXT := 'UTC';
  v_render_version TEXT := '1.0';
  v_view TEXT := lower(COALESCE(p_view, 'card'));
  v_current_cursor TEXT;
  v_rank0 INT;
  v_rank1 INT;
BEGIN
  v_render_locale := CASE
    WHEN array_length(p_lang_prefs,1) >= 1 AND position('-' IN p_lang_prefs[1]) > 0 THEN p_lang_prefs[1]
    WHEN array_length(p_lang_prefs,1) >= 1 AND char_length(p_lang_prefs[1]) = 2 THEN lower(p_lang_prefs[1]) || '-' || upper(p_lang_prefs[1])
    ELSE 'fr-FR'
  END;
  v_render_locale := lower(split_part(v_render_locale, '-', 1)) || '-' ||
                     upper(CASE WHEN position('-' IN v_render_locale) > 0 THEN split_part(v_render_locale, '-', 2)
                                ELSE split_part(v_render_locale, '-', 1) END);

  -- Cursor (offset/page_size + options)
  IF p_cursor IS NOT NULL THEN
    v_cur := api.cursor_unpack(p_cursor);
    v_offset := COALESCE((v_cur->>'offset')::INT, 0);
    v_limit  := LEAST(GREATEST(COALESCE((v_cur->>'page_size')::INT, v_limit),1),200);
    IF v_cur ? 'filters'      THEN v_filters := v_cur->'filters'; END IF;
    IF v_cur ? 'types'        THEN v_types := ARRAY(SELECT jsonb_array_elements_text(v_cur->'types'))::object_type[]; END IF;
    IF v_cur ? 'status' THEN
      IF (v_cur->'status') IS NULL OR jsonb_typeof(v_cur->'status') <> 'array' THEN
        v_status := NULL;
      ELSE
        v_status := ARRAY(SELECT jsonb_array_elements_text(v_cur->'status'))::object_status[];
      END IF;
    END IF;
    IF v_cur ? 'search'       THEN v_search := v_cur->>'search'; END IF;
    IF v_cur ? 'lang'         THEN v_lang_prefs := ARRAY(SELECT jsonb_array_elements_text(v_cur->'lang')); END IF;
    IF v_cur ? 'track_format'   THEN v_track := lower(v_cur->>'track_format'); END IF;
    IF v_cur ? 'include_stages' THEN v_inc   := (v_cur->>'include_stages')::boolean; END IF;
    IF v_cur ? 'stage_color'    THEN v_color := v_cur->>'stage_color'; END IF;
    IF v_cur ? 'render'         THEN v_render_enabled := (v_cur->>'render')::boolean; END IF;
    IF v_cur ? 'render_locale'  THEN v_render_locale := v_cur->>'render_locale'; END IF;
    IF v_cur ? 'render_tz'      THEN v_render_tz := v_cur->>'render_tz'; END IF;
    IF v_cur ? 'render_version' THEN v_render_version := v_cur->>'render_version'; END IF;
    IF v_cur ? 'view'           THEN v_view := lower(v_cur->>'view'); END IF;
  END IF;

  IF v_status IS NULL THEN
    v_status := ARRAY['published']::object_status[];
  END IF;

  IF v_view NOT IN ('card', 'full') THEN
    v_view := 'card';
  END IF;

  IF v_render_locale IS NULL OR v_render_locale = '' THEN
    v_render_locale := 'fr-FR';
  END IF;
  v_render_locale := lower(split_part(v_render_locale, '-', 1)) || '-' ||
                     upper(CASE WHEN position('-' IN v_render_locale) > 0 THEN split_part(v_render_locale, '-', 2)
                                ELSE split_part(v_render_locale, '-', 1) END);

  WITH filt AS (
    SELECT
      o.id,
      o.name_normalized,
      o.updated_at,
      o.updated_at_source,
      -- label_rank: 0 = exact label, 1 = equivalent evidence; always 0 when no label_scheme_ranked filter
      fids.label_rank,
      fids.label_match,
      -- relevance (§109): full-text rank; 0 when no search term (ordering then identical to legacy)
      fids.relevance
    FROM api.get_filtered_object_ids_v4(v_filters, v_types, v_status, v_search) fids
    JOIN object o ON o.id = fids.object_id
  ),
  paged AS (
    SELECT f.*, ROW_NUMBER() OVER (ORDER BY CASE WHEN v_filters ? 'label_scheme_ranked' THEN f.label_rank END, f.relevance DESC, f.label_rank, f.name_normalized NULLS LAST, f.id) AS ord
    FROM filt f
    ORDER BY CASE WHEN v_filters ? 'label_scheme_ranked' THEN f.label_rank END, f.relevance DESC, f.label_rank, f.name_normalized NULLS LAST, f.id
    OFFSET v_offset LIMIT v_limit
  ),
  raw_data AS (
    SELECT
      CASE
        WHEN v_view = 'full' THEN
          api.get_object_resources_batch(
            (SELECT ARRAY_AGG(p.id ORDER BY p.ord) FROM paged p),
            v_lang_prefs,
            v_track,
            jsonb_build_object(
              'include_stages', v_inc,
              'stage_color', v_color,
              'render', v_render_enabled,
              'render_locale', v_render_locale,
              'render_tz', v_render_tz,
              'render_version', v_render_version
            )
          )::jsonb
        ELSE
          api.get_object_cards_batch(
            (SELECT ARRAY_AGG(p.id ORDER BY p.ord) FROM paged p),
            v_lang_prefs
          )::jsonb
      END AS data
  ),
  decorated_data AS (
    -- Attach per-card label_match by array position. Sound because this function is
    -- SECURITY INVOKER (paged ids are already RLS-filtered to the caller's readable set,
    -- the same set the batch functions authorize) and both batch functions return items
    -- in input order (ORDER BY input ordinality).
    -- `relevance` (spec 2026-08-26) suit le MÊME chemin d'attache et est TOUJOURS émis :
    -- le front recolle les pages de plusieurs buckets et n'a aucune autre clé pour
    -- restituer l'ordre serveur. Sans terme de recherche il vaut 0 partout ⇒ le tri
    -- alphabétique historique est préservé à l'identique.
    SELECT COALESCE(
      jsonb_agg(
        CASE
          WHEN p.label_match IS NULL THEN item.value || jsonb_build_object('relevance', p.relevance)
          ELSE item.value || jsonb_build_object('label_match', p.label_match, 'relevance', p.relevance)
        END
        ORDER BY item.ordinality
      ) FILTER (WHERE item.value IS NOT NULL),
      '[]'::jsonb
    ) AS data
    FROM raw_data rd
    LEFT JOIN LATERAL jsonb_array_elements(COALESCE(rd.data, '[]'::jsonb)) WITH ORDINALITY AS item(value, ordinality) ON TRUE
    LEFT JOIN paged p ON p.ord = item.ordinality
  )
  SELECT
    (SELECT COUNT(*) FROM filt) AS total,
    (SELECT data FROM decorated_data) AS data,
    (SELECT COUNT(*) FROM filt WHERE label_rank = 0) AS rank0,
    (SELECT COUNT(*) FROM filt WHERE label_rank = 1) AS rank1
  INTO v_total, v_data, v_rank0, v_rank1;

  -- 204 — Remplissage : decoration de la page en UN SEUL appel ensembliste.
  -- Jamais par ligne. api.object_missing_essentials_v4 rend 0 ligne si l appelant
  -- n est pas editeur, donc le LEFT JOIN laisse simplement le champ absent :
  -- le gate « editeur et superieur » est porte LA-BAS, pas ici.
  -- Cette fonction est en plpgsql : le corps du IF n est planifie QUE s il
  -- s execute. Le cout est donc reellement nul pour une page vide, contrairement
  -- a un predicat SQL dont la seule presence coute de la planification.
  IF jsonb_array_length(COALESCE(v_data, '[]'::jsonb)) > 0 THEN
    SELECT COALESCE(
             jsonb_agg(
               CASE WHEN me.missing IS NULL THEN item.value
                    ELSE item.value || jsonb_build_object('missing_essentials', to_jsonb(me.missing))
               END
               ORDER BY item.ordinality
             ),
             '[]'::jsonb
           )
    INTO v_data
    FROM jsonb_array_elements(v_data) WITH ORDINALITY AS item(value, ordinality)
    LEFT JOIN api.object_missing_essentials_v4(
                ARRAY(SELECT d->>'id' FROM jsonb_array_elements(v_data) AS d)
              ) me ON me.object_id = item.value->>'id';
  END IF;

  v_cursor := jsonb_build_object(
    'kind','page',
    'offset', v_offset,
    'page_size', v_limit,
    'filters', v_filters,
    'types', CASE WHEN v_types IS NULL THEN NULL ELSE to_jsonb(v_types) END,
    'status', CASE WHEN v_status IS NULL THEN NULL ELSE to_jsonb(v_status) END,
    'search', v_search,
    'lang', to_jsonb(v_lang_prefs),
    'track_format', v_track,
    'include_stages', v_inc,
    'stage_color', v_color,
    'view', v_view,
    'render', v_render_enabled,
    'render_locale', v_render_locale,
    'render_tz', v_render_tz,
    'render_version', v_render_version
  );
  v_current_cursor := api.cursor_pack(api.json_clean(v_cursor));
  v_next := api.cursor_pack(api.json_clean(jsonb_set(v_cursor,'{offset}', to_jsonb(v_offset + v_limit))));

  RETURN json_build_object(
    'meta', json_build_object(
      'kind','page',
      'language', COALESCE(v_lang_prefs[1],'fr'),
      'language_fallbacks', v_lang_prefs,
      'page_size', v_limit,
      'offset', v_offset,
      'total', v_total,
      -- §173 — comptes corpus par rang quand le filtre label est actif (sinon null).
      'label_rank_counts', CASE WHEN v_filters ? 'label_scheme_ranked'
        THEN json_build_object('labelled', v_rank0, 'equivalent', v_rank1)
        ELSE NULL END,
      'schema_version', '3.0',
      'render_locale', v_render_locale,
      'render_tz', v_render_tz,
      'render_version', v_render_version,
      'cursor', v_current_cursor,
      'next_cursor', CASE WHEN v_offset + v_limit < v_total THEN v_next ELSE NULL END
    ),
    'data', v_data
  );
END;
$function$;

CREATE FUNCTION api.list_object_markers_v4(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_search text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'internal', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
  WITH authz AS (
    SELECT fids.object_id
    FROM internal.get_filtered_object_ids_for_completion(
           COALESCE(p_filters, '{}'::jsonb) || '{"completion_model":"v4"}'::jsonb,
           p_types,
           COALESCE(p_status, ARRAY['published']::object_status[]),
           p_search
         ) fids
    WHERE fids.object_id IN (SELECT api.current_user_readable_object_ids())
  ),
  markers AS (
    SELECT
      o.id,
      o.object_type::text AS object_type,
      o.name,
      o.cached_main_image_url AS image,
      o.cached_is_open_now    AS open_now,
      ol.latitude  AS lat,
      ol.longitude AS lon,
      ol.city
    FROM authz a
    JOIN object o ON o.id = a.object_id
    JOIN LATERAL (
      SELECT ol.latitude, ol.longitude, ol.city
      FROM object_location ol
      WHERE ol.object_id = o.id
        AND ol.is_main_location IS TRUE
        AND ol.latitude  IS NOT NULL
        AND ol.longitude IS NOT NULL
      ORDER BY ol.position NULLS LAST, ol.updated_at DESC, ol.id
      LIMIT 1
    ) ol ON TRUE
  )
  SELECT COALESCE(
    json_agg(
      json_build_object(
        'id', m.id,
        'type', m.object_type,
        'name', m.name,
        'image', m.image,
        'open_now', m.open_now,
        'location', json_build_object('lat', m.lat, 'lon', m.lon, 'city', m.city)
      )
      ORDER BY m.name NULLS LAST, m.id
    ),
    '[]'::json
  )
  FROM markers m;
$function$;

REVOKE ALL ON FUNCTION internal.get_filtered_object_ids_for_completion(jsonb,public.object_type[],public.object_status[],text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION api.get_filtered_object_ids_v4(jsonb,public.object_type[],public.object_status[],text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION api.object_missing_essentials_v4(text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION api.list_object_resources_filtered_page_v4(text,text[],integer,jsonb,public.object_type[],public.object_status[],text,text,boolean,text,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION api.list_object_markers_v4(public.object_type[],public.object_status[],jsonb,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION api.object_missing_essentials_v4(text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION api.get_filtered_object_ids_v4(jsonb,public.object_type[],public.object_status[],text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION api.list_object_resources_filtered_page_v4(text,text[],integer,jsonb,public.object_type[],public.object_status[],text,text,boolean,text,text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION api.list_object_markers_v4(public.object_type[],public.object_status[],jsonb,text) TO authenticated, service_role;

COMMENT ON FUNCTION internal.get_filtered_object_ids_for_completion(jsonb,public.object_type[],public.object_status[],text) IS
  'Use the legacy Explorer membership, with an explicit optional v4 essentials predicate. Legacy bookmarks retain their original semantics.';

NOTIFY pgrst, 'reload schema';
COMMIT;
