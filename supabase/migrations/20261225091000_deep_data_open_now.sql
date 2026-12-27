-- The record page had no open/closed state from the server, so it worked it out from the day's
-- times and showed "Fermé" for places open without fixed times, next to an Explorer card that
-- said "Ouvert". Add the state the cards already use, as one key beside `object`:
--   true / false = open / closed now, null = hours unknown.
-- Archived, hidden and draft records keep their last computed state in the cache: they get null.
-- Additive: no other key, the signature, the owner or the grants change. The web release reads
-- the key when it is there and works without it, so the two can be delivered in either order.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = pg_catalog;
DO $open_now$
DECLARE
  routine_identity constant text := 'api.get_objects_with_deep_data(text[],text[],text,jsonb)';
  routine_oid constant oid := 'api.get_objects_with_deep_data(text[],text[],text,jsonb)'::regprocedure;
  predecessor constant text := 'daab05aad5133aeb102fc58b1220156055cdd61982c1e1221782349c134bf3f7';
  target constant text := '15f518c87225585d80e57d9e712cb9fa8edd6ed73253a585757a26ef0e3cf6b8';
  old_clause constant text := $old$      'organizations', COALESCE(orgs.data, '[]'::jsonb)
$old$;
  new_clause constant text := $new$      'organizations', COALESCE(orgs.data, '[]'::jsonb),
      'open_now', CASE WHEN o.status = 'published' THEN o.cached_is_open_now END
$new$;
  original constant text := replace(pg_get_functiondef(routine_oid),chr(13),'');
  proposed text;
  proposed_sha256 text;
  saved_contract jsonb;
BEGIN
  IF (SELECT f.definition_sha256 FROM routine_guard.current_fingerprint(routine_identity) f)
     IS DISTINCT FROM predecessor
    OR length(original)-length(replace(original,replace(old_clause,chr(13),''),''))
       <> length(replace(old_clause,chr(13),'')) THEN
    RAISE EXCEPTION 'Unsupported predecessor for the record page open state' USING ERRCODE='55000';
  END IF;
  proposed := replace(original,replace(old_clause,chr(13),''),replace(new_clause,chr(13),''));
  proposed_sha256 := encode(sha256(convert_to(proposed,'UTF8')),'hex');
  IF proposed_sha256 <> target THEN
    RAISE EXCEPTION 'Reviewed record page target differs: expected %, got %',target,proposed_sha256
      USING ERRCODE='55000';
  END IF;
  SELECT to_jsonb(p)-'prosrc' INTO STRICT saved_contract FROM pg_proc p WHERE oid=routine_oid;
  PERFORM routine_guard.declare_change(routine_identity,predecessor,target,'replace');
  EXECUTE proposed;
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=routine_oid) IS DISTINCT FROM saved_contract THEN
    RAISE EXCEPTION 'The open state change touched unrelated routine metadata' USING ERRCODE='55000';
  END IF;
END
$open_now$;
COMMIT;
