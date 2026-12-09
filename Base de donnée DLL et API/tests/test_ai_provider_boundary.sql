-- Isolated local fixture only. Transaction leaves no configuration or Vault material.
BEGIN;
DO $$
BEGIN
 IF has_function_privilege('authenticated','api.get_budgeted_ai_provider_secret()','EXECUTE')
    OR has_function_privilege('anon','api.get_budgeted_ai_provider_secret()','EXECUTE')
    OR NOT has_function_privilege('service_role','api.get_budgeted_ai_provider_secret()','EXECUTE')
    OR has_function_privilege('authenticated','api.get_active_ai_provider_secret()','EXECUTE')
    OR has_table_privilege('authenticated','public.ai_approved_destination','INSERT') THEN
   RAISE EXCEPTION 'AI secret or destination approval is browser-accessible';
 END IF;
 IF NOT api.ai_destination_approved('https://api.openai.com/v1')
    OR api.ai_destination_approved('http://api.openai.com/v1')
    OR api.ai_destination_approved('https://api.openai.com/v2') THEN
   RAISE EXCEPTION 'Exact OpenAI approval failed';
 END IF;
END $$;
-- Approved compatibility remains possible through explicit deployment approval.
INSERT INTO public.ai_approved_destination(base_url) VALUES ('https://fixture-provider.invalid/v1') ON CONFLICT DO NOTHING;
DO $$
DECLARE v_id uuid; v_secret uuid := gen_random_uuid(); v_count integer;
BEGIN
 INSERT INTO public.app_ai_provider_config(label,api_kind,base_url,model,key_secret_id,key_base_url,key_api_kind,is_active,extra)
 VALUES ('boundary-fixture','openai_compatible','https://fixture-provider.invalid/v1','fixture',v_secret,
   'https://fixture-provider.invalid/v1','openai_compatible',false,'{"headers":{"Authorization":"fixture"}}') RETURNING id INTO v_id;
 IF EXISTS(SELECT 1 FROM public.app_ai_provider_config WHERE id=v_id AND extra ? 'headers') THEN
   RAISE EXCEPTION 'Free headers persisted';
 END IF;
 UPDATE public.app_ai_provider_config SET base_url='https://api.openai.com/v1' WHERE id=v_id;
 IF EXISTS(SELECT 1 FROM public.app_ai_provider_config WHERE id=v_id AND (key_secret_id IS NOT NULL OR key_base_url IS NOT NULL)) THEN
   RAISE EXCEPTION 'Destination change retained credential association';
 END IF;
 BEGIN
   UPDATE public.app_ai_provider_config SET base_url='https://unapproved.invalid/v1' WHERE id=v_id;
   RAISE EXCEPTION 'Unapproved destination accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;
 END;
 -- A stale binding never reaches the service reader, even if a legacy row remains active.
 UPDATE public.app_ai_provider_config SET key_secret_id=v_secret,key_base_url=NULL,key_api_kind=NULL WHERE id=v_id;
 IF EXISTS(SELECT 1 FROM public.app_ai_provider_config WHERE id=v_id AND key_secret_id IS NOT NULL) THEN
   RAISE EXCEPTION 'Stale binding accepted';
 END IF;
END $$;


-- Real RPC matrix under the actual client role, with a synthetic Vault key.
-- All identities, encrypted material and provider changes disappear on ROLLBACK.
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO auth.users(id,email) VALUES
 ('00000000-0000-4000-8000-000000000021','ai-matrix-user@example.invalid'),
 ('00000000-0000-4000-8000-000000000022','ai-matrix-admin@example.invalid');
INSERT INTO public.app_user_profile(id,role) VALUES
 ('00000000-0000-4000-8000-000000000021','tourism_agent'),
 ('00000000-0000-4000-8000-000000000022','super_admin')
ON CONFLICT(id) DO UPDATE SET role=EXCLUDED.role;
CREATE TEMP TABLE ai_matrix_state(id uuid,before_hash text) ON COMMIT DROP;
-- Setup the legitimate target through the same privileged RPC.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000022","role":"authenticated","aal":"aal2"}', true);
INSERT INTO ai_matrix_state(id) SELECT api.upsert_ai_provider(NULL,'matrix-existing','openai_compatible',
 'https://api.openai.com/v1','fixture',256,false,'{}',NULL);
UPDATE ai_matrix_state SET before_hash=(SELECT md5(coalesce(string_agg(c::text,'|' ORDER BY c.id),'')) FROM public.app_ai_provider_config c);
GRANT SELECT,UPDATE ON ai_matrix_state TO authenticated;
CREATE FUNCTION pg_temp.assert_ai_matrix_refused() RETURNS void LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE target uuid;
BEGIN
 SELECT id INTO target FROM ai_matrix_state;
 BEGIN
  PERFORM api.upsert_ai_provider(target,'must-not-change','openai_compatible',
   'https://api.openai.com/v1','fixture',256,true,'{}','synthetic-matrix-secret-not-real');
  RAISE EXCEPTION 'upsert accepted an unauthorized role/AAL';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM api.set_active_ai_provider(target);
  RAISE EXCEPTION 'activation accepted an unauthorized role/AAL';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM api.delete_ai_provider(target);
  RAISE EXCEPTION 'deletion accepted an unauthorized role/AAL';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000021","role":"authenticated","aal":"aal2"}', true);
SELECT pg_temp.assert_ai_matrix_refused();
RESET ROLE;
DO $$ BEGIN
 IF (SELECT before_hash FROM ai_matrix_state) IS DISTINCT FROM
    (SELECT md5(coalesce(string_agg(c::text,'|' ORDER BY c.id),'')) FROM public.app_ai_provider_config c) THEN
  RAISE EXCEPTION 'ordinary AAL2 refusal mutated provider state';
 END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000022","role":"authenticated","aal":"aal1"}', true);
SELECT pg_temp.assert_ai_matrix_refused();
RESET ROLE;
DO $$ BEGIN
 IF (SELECT before_hash FROM ai_matrix_state) IS DISTINCT FROM
    (SELECT md5(coalesce(string_agg(c::text,'|' ORDER BY c.id),'')) FROM public.app_ai_provider_config c) THEN
  RAISE EXCEPTION 'superadmin AAL1 refusal mutated provider state';
 END IF;
 IF EXISTS(SELECT 1 FROM vault.decrypted_secrets WHERE decrypted_secret='synthetic-matrix-secret-not-real') THEN
  RAISE EXCEPTION 'refused RPC stored a synthetic secret';
 END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000022","role":"authenticated","aal":"aal2"}', true);
DO $$ DECLARE target uuid; BEGIN
 SELECT id INTO target FROM ai_matrix_state;
 PERFORM api.upsert_ai_provider(target,'matrix-authorized','openai_compatible',
  'https://api.openai.com/v1','fixture',256,false,'{}','synthetic-matrix-secret-not-real');
 PERFORM api.set_active_ai_provider(target);
 IF EXISTS(SELECT 1 FROM api.list_ai_providers() r WHERE r::text LIKE '%synthetic-matrix-secret-not-real%') THEN
  RAISE EXCEPTION 'management listing leaked key';
 END IF;
END $$;
RESET ROLE;
-- This is the real Supabase Vault roundtrip in CI, never an HTTP provider call.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.app_ai_provider_config c JOIN vault.decrypted_secrets v ON v.id=c.key_secret_id
  WHERE c.id=(SELECT id FROM ai_matrix_state) AND c.is_active
   AND c.key_base_url=c.base_url AND c.key_api_kind=c.api_kind
   AND v.decrypted_secret='synthetic-matrix-secret-not-real') THEN
  RAISE EXCEPTION 'authorized AAL2 did not bind and encrypt/decrypt the synthetic key';
 END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM api.get_active_ai_provider_secret()) THEN
  RAISE EXCEPTION 'legacy image secret reader is still open';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM api.get_budgeted_ai_provider_secret() WHERE api_key='synthetic-matrix-secret-not-real') THEN
  RAISE EXCEPTION 'new image service reader lost bound synthetic key';
 END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM api.delete_ai_provider((SELECT id FROM ai_matrix_state)); END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.app_ai_provider_config WHERE id=(SELECT id FROM ai_matrix_state))
 OR EXISTS(SELECT 1 FROM vault.decrypted_secrets WHERE decrypted_secret='synthetic-matrix-secret-not-real') THEN
  RAISE EXCEPTION 'authorized deletion retained provider or synthetic Vault material';
 END IF;
END $$;
ROLLBACK;
