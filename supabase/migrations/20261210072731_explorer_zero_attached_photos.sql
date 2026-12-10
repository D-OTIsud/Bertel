-- Forward product correction: selecting Il manque · Photos means zero attached
-- photo media, not an album below its completeness target. The completeness
-- buckets, scores, card badges, permissions and every other predicate stay intact.
-- photo = public.media attached through object_id, whose authoritative
-- ref_code_media_type.code is 'photo'. Videos/documents never count; publication
-- and visibility do not turn an attached photo into an absent one.
--
-- Install after restore_explorer_filter_contract, routine_definition_guard and
-- its reviewed historical seed. Exact predecessor/postimage pairs below are
-- independently measured on the production clone and the fresh-bootstrap path.
-- Unknown definitions fail closed; never compute an arbitrary target declaration
-- from unreviewed live code merely to get past the guard.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = pg_catalog;
DO $zero_photos$
DECLARE
  routine_identity constant text := 'api.get_filtered_object_ids(jsonb,public.object_type[],public.object_status[],text)';
  routine_oid oid := 'api.get_filtered_object_ids(jsonb,public.object_type[],public.object_status[],text)'::regprocedure;
  old_clause constant text := $old$          AND (params.missing_any IS NULL OR ess.missing_essentials && params.missing_any)$old$;
  new_clause text := replace($new$          -- strict_zero_attached_photos_v1: Photos is absence, other fields retain OR semantics.
          AND (
            params.missing_any IS NULL
            OR ess.missing_essentials && array_remove(params.missing_any, 'photos')
            OR (
              'photos' = ANY(params.missing_any)
              AND NOT EXISTS (
                SELECT 1
                FROM public.media attached_photo
                JOIN public.ref_code_media_type photo_type ON photo_type.id=attached_photo.media_type_id
                WHERE attached_photo.object_id=src.object_id AND photo_type.code='photo'
              )
            )
          )$new$,chr(13),'');
  original text := replace(pg_get_functiondef(routine_oid),chr(13),'');
  proposed text;
  previous_sha256 text;
  expected_target text;
  proposed_sha256 text;
  saved_contract jsonb;
BEGIN
  SELECT f.definition_sha256 INTO STRICT previous_sha256
  FROM routine_guard.current_fingerprint(routine_identity) f;
  IF previous_sha256 IN (
    'f274ee7fc18e125aeb28c8214b5032799d74723f3c3c03462181b660e906c8d0',
    'fba27d7fe944097e0d2e67be2195b9aa30bbbc63ea6bfcbace10fc14108acf4c'
  ) AND position(new_clause IN original)>0 THEN RETURN; END IF;

  SELECT known.target_sha256 INTO expected_target
  FROM (VALUES
    ('4a63819827db8bf27a076b9caed2f1e28b52a31f0e825b3ec2f2b24e92b80b47', 'f274ee7fc18e125aeb28c8214b5032799d74723f3c3c03462181b660e906c8d0'),
    ('b32adb60067f489ce11d88a726a56283fc7136a78bb37010f61761bb0595b1d0', 'fba27d7fe944097e0d2e67be2195b9aa30bbbc63ea6bfcbace10fc14108acf4c')
  ) known(predecessor_sha256,target_sha256)
  WHERE known.predecessor_sha256=previous_sha256;
  IF expected_target IS NULL
    OR (length(original)-length(replace(original,old_clause,'')))<>length(old_clause)
    OR position('strict_zero_attached_photos_v1' IN original)>0 THEN
    RAISE EXCEPTION 'Unsupported Explorer predecessor for zero-attached-photos contract: %',previous_sha256
      USING ERRCODE='55000';
  END IF;
  proposed:=replace(original,old_clause,new_clause);
  proposed_sha256:=encode(sha256(convert_to(proposed,'UTF8')),'hex');
  IF proposed_sha256<>expected_target THEN
    RAISE EXCEPTION 'Reviewed zero-attached-photos target differs: expected %, got %',
      expected_target,proposed_sha256 USING ERRCODE='55000';
  END IF;
  SELECT to_jsonb(p)-'prosrc' INTO STRICT saved_contract FROM pg_proc p WHERE oid=routine_oid;
  PERFORM routine_guard.declare_change(routine_identity,previous_sha256,expected_target,'replace');
  EXECUTE proposed;
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=routine_oid) IS DISTINCT FROM saved_contract THEN
    RAISE EXCEPTION 'The zero-attached-photos correction changed unrelated routine metadata'
      USING ERRCODE='55000';
  END IF;
END
$zero_photos$;
COMMIT;
