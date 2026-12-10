-- Restore only the clauses lost when the filter engine was re-emitted from
-- an older bootstrap definition. Both the deployed and already-correct fresh
-- paths are supported. Refuse ambiguous anchors or partially installed clauses.
BEGIN;
DO $repair$
DECLARE
  target oid := 'api.get_filtered_object_ids(jsonb,public.object_type[],public.object_status[],text)'::regprocedure;
  original text := pg_get_functiondef(target);
  definition text := replace(original, E'\r\n', E'\n');
  contract jsonb;
  patch record;
  changed boolean := false;
BEGIN
  SELECT to_jsonb(p) - 'prosrc' INTO STRICT contract FROM pg_proc p WHERE oid = target;
  -- psql can preserve CRLF inside dollar-quoted fragments on Windows.
  FOR patch IN SELECT label, marker, anchor, replace(fragment, E'\r\n', E'\n') AS fragment
  FROM (VALUES
      ('Remplissage buckets and fields', $marker$END AS missing_buckets,$marker$,
       $anchor$      COALESCE((n.filters->>'label_scheme_ranked_exact_only')::boolean, false) AS exact_only,$anchor$,
       $sql$      CASE WHEN n.filters ? 'missing_essentials_buckets'
        THEN NULLIF(
          ARRAY(SELECT jsonb_array_elements_text(n.filters->'missing_essentials_buckets')),
          ARRAY[]::text[]
        )
      END AS missing_buckets,
      CASE WHEN n.filters ? 'missing_essentials_any'
        THEN NULLIF(
          ARRAY(SELECT jsonb_array_elements_text(n.filters->'missing_essentials_any')),
          ARRAY[]::text[]
        )
      END AS missing_any,$sql$),
      ('Remplissage editor access', $marker$END AS can_use_remplissage,$marker$,
       $anchor$      COALESCE((n.filters->>'label_scheme_ranked_exact_only')::boolean, false) AS exact_only,$anchor$,
       $sql$      CASE WHEN n.filters ? 'missing_essentials_buckets'
             OR n.filters ? 'missing_essentials_any'
           THEN COALESCE(api.current_user_can_edit_objects(), FALSE)
           ELSE FALSE
      END AS can_use_remplissage,$sql$),
      ('Remplissage result membership', $marker$WHEN NOT params.can_use_remplissage$marker$,
       $anchor$    AND (NOT (params.filters ? 'pet_accepted') OR EXISTS ($anchor$,
       $sql$    AND CASE
      WHEN NOT params.can_use_remplissage THEN TRUE
      WHEN params.missing_buckets IS NULL AND params.missing_any IS NULL THEN TRUE
      ELSE EXISTS (
        SELECT 1
        FROM internal.v_object_essentials ess
        WHERE ess.object_id = src.object_id
          AND (params.missing_buckets IS NULL OR
               CASE
                 WHEN cardinality(ess.missing_essentials) = 0  THEN 'complete'
                 WHEN cardinality(ess.missing_essentials) <= 2 THEN 'few'
                 ELSE 'many'
               END = ANY(params.missing_buckets))
          -- `&&` = recouvrement de tableaux : « au moins un des essentiels
          -- demandes est manquant ». C est le OU interne de la facette.
          AND (params.missing_any IS NULL OR ess.missing_essentials && params.missing_any)
      )
    END$sql$),
      ('hotel positioning', $marker$params.filters ? 'accommodation_positionings_any'$marker$,
       $anchor$    AND (params.tags_any IS NULL OR EXISTS ($anchor$,
       $sql$    AND (
      NOT (params.filters ? 'accommodation_positionings_any')
      OR jsonb_array_length(params.filters->'accommodation_positionings_any') = 0
      OR EXISTS (
        SELECT 1
          FROM object_hotel_positioning ohp
          JOIN ref_code rc
            ON rc.id = ohp.positioning_id
           AND rc.domain = ohp.positioning_domain
         WHERE ohp.object_id = src.object_id
           AND rc.code IN (
             SELECT jsonb_array_elements_text(params.filters->'accommodation_positionings_any')
           )
      )
    )$sql$)
  ) AS clauses(label, marker, anchor, fragment)
  LOOP
    IF position(patch.fragment IN definition) > 0 THEN
      CONTINUE;
    END IF;
    IF position(patch.marker IN definition) > 0
       OR (length(definition) - length(replace(definition, patch.anchor, ''))) <> length(patch.anchor) THEN
      RAISE EXCEPTION 'Unsupported installed filter definition at %', patch.label;
    END IF;
    definition := replace(definition, patch.anchor, patch.fragment || E'\n' || patch.anchor);
    changed := true;
  END LOOP;
  IF changed THEN
    EXECUTE definition;
    IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE oid = target) IS DISTINCT FROM contract THEN
      RAISE EXCEPTION 'The Explorer filter function contract changed';
    END IF;
  END IF;
END
$repair$;
COMMIT;
