-- Isolated local fixture only. Transaction leaves no configuration or Vault material.
BEGIN;
DO $$
BEGIN
 IF has_function_privilege('authenticated','api.get_active_ai_provider_secret()','EXECUTE')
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
ROLLBACK;
