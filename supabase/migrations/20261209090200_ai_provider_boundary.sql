-- Independent destination approval and destination-bound Vault credentials. No network calls.
BEGIN;
CREATE TABLE IF NOT EXISTS public.ai_approved_destination (
  base_url text PRIMARY KEY,
  approved_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_destination_https CHECK (
    base_url ~ '^https://[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?(/[A-Za-z0-9._~-]+)*$'
    AND (base_url !~ '^https://api[.]openai[.]com([:/]|$)' OR base_url = 'https://api.openai.com/v1'))
);
ALTER TABLE public.ai_approved_destination ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_approved_destination FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_approved_destination TO service_role;
INSERT INTO public.ai_approved_destination(base_url) VALUES ('https://api.openai.com/v1') ON CONFLICT DO NOTHING;
COMMENT ON TABLE public.ai_approved_destination IS 'Deployment approval only; no browser RPC may add destinations. Server allowlist is independently required.';

ALTER TABLE public.app_ai_provider_config ADD COLUMN IF NOT EXISTS key_base_url text;
ALTER TABLE public.app_ai_provider_config ADD COLUMN IF NOT EXISTS key_api_kind text;
-- Existing credentials intentionally have no binding: a human must replace/re-enter the key.
CREATE OR REPLACE FUNCTION api.ai_destination_approved(p_url text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$ SELECT EXISTS (SELECT 1 FROM public.ai_approved_destination WHERE base_url = p_url) $$;
REVOKE ALL ON FUNCTION api.ai_destination_approved(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.ai_destination_approved(text) TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_ai_provider_binding() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (TG_OP = 'INSERT' OR NEW.is_active OR NEW.base_url IS DISTINCT FROM OLD.base_url)
     AND NOT EXISTS (SELECT 1 FROM public.ai_approved_destination WHERE base_url = NEW.base_url) THEN
    RAISE EXCEPTION 'AI destination not approved' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.base_url IS DISTINCT FROM NEW.base_url OR OLD.api_kind IS DISTINCT FROM NEW.api_kind)
     AND OLD.key_secret_id IS NOT DISTINCT FROM NEW.key_secret_id THEN
    NEW.key_secret_id := NULL; NEW.key_base_url := NULL; NEW.key_api_kind := NULL;
  END IF;
  IF NEW.key_secret_id IS NOT NULL AND
     (NEW.key_base_url IS DISTINCT FROM NEW.base_url OR NEW.key_api_kind IS DISTINCT FROM NEW.api_kind) THEN
    NEW.key_secret_id := NULL; NEW.key_base_url := NULL; NEW.key_api_kind := NULL;
  END IF;
  NEW.extra := coalesce(NEW.extra, '{}'::jsonb) - 'headers';
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ai_provider_binding ON public.app_ai_provider_config;
CREATE TRIGGER ai_provider_binding BEFORE INSERT OR UPDATE ON public.app_ai_provider_config
FOR EACH ROW EXECUTE FUNCTION public.enforce_ai_provider_binding();

CREATE OR REPLACE FUNCTION api.upsert_ai_provider(
 p_id uuid, p_label text, p_api_kind text, p_base_url text, p_model text,
 p_max_output_tokens integer, p_is_active boolean, p_extra jsonb DEFAULT '{}'::jsonb, p_api_key text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, api, auth, vault, extensions
AS $$
DECLARE
 v_id uuid := p_id; v_old public.app_ai_provider_config%ROWTYPE;
 v_secret uuid; v_url text := regexp_replace(btrim(p_base_url), '/+$', '');
 v_key text := nullif(btrim(p_api_key), '');
BEGIN
 IF NOT coalesce(api.is_platform_superuser(), false) OR NOT coalesce(api.privileged_mfa_allowed(true), false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF nullif(btrim(p_label),'') IS NULL OR nullif(btrim(p_model),'') IS NULL
    OR coalesce(p_api_kind,'') NOT IN ('openai_compatible','anthropic')
    OR NOT EXISTS (SELECT 1 FROM public.ai_approved_destination WHERE base_url = v_url)
    OR coalesce(p_max_output_tokens,4096) NOT BETWEEN 256 AND 32768
    OR jsonb_typeof(coalesce(p_extra,'{}'::jsonb)) <> 'object' THEN
   RAISE EXCEPTION 'Invalid AI configuration' USING ERRCODE='22023';
 END IF;
 -- Serialize configuration changes, including the single-active invariant.
 PERFORM pg_advisory_xact_lock(94261001);
 IF v_id IS NOT NULL THEN
   SELECT * INTO v_old FROM public.app_ai_provider_config WHERE id=v_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unknown provider' USING ERRCODE='22023'; END IF;
 END IF;
 IF v_old.base_url = v_url AND v_old.api_kind = p_api_kind
    AND v_old.key_base_url = v_url AND v_old.key_api_kind = p_api_kind THEN
   v_secret := v_old.key_secret_id;
 END IF;
 IF v_key IS NOT NULL THEN
   -- Never silently move a Vault credential to another destination, even during rotation.
   v_secret := vault.create_secret(v_key, 'ai_provider_' || gen_random_uuid()::text, 'Destination-bound AI credential', NULL);
 END IF;
 IF v_id IS NULL THEN
   INSERT INTO public.app_ai_provider_config(label,api_kind,base_url,model,key_secret_id,key_base_url,key_api_kind,max_output_tokens,is_active,extra)
   VALUES(btrim(p_label),p_api_kind,v_url,btrim(p_model),v_secret,
     CASE WHEN v_secret IS NOT NULL THEN v_url END, CASE WHEN v_secret IS NOT NULL THEN p_api_kind END,
     coalesce(p_max_output_tokens,4096),false,coalesce(p_extra,'{}'::jsonb)-'headers') RETURNING id INTO v_id;
 ELSE
   UPDATE public.app_ai_provider_config SET label=btrim(p_label),api_kind=p_api_kind,base_url=v_url,model=btrim(p_model),
     key_secret_id=v_secret,key_base_url=CASE WHEN v_secret IS NOT NULL THEN v_url END,
     key_api_kind=CASE WHEN v_secret IS NOT NULL THEN p_api_kind END,
     max_output_tokens=coalesce(p_max_output_tokens,4096),extra=coalesce(p_extra,'{}'::jsonb)-'headers',
     is_active=false,updated_at=now() WHERE id=v_id;
 END IF;
 IF coalesce(p_is_active,false) THEN
   UPDATE public.app_ai_provider_config SET is_active=false,updated_at=now() WHERE is_active AND id<>v_id;
   UPDATE public.app_ai_provider_config SET is_active=true,updated_at=now() WHERE id=v_id;
 END IF;
 -- Orphaned old secrets are removed locally; provider-side revocation remains a human action.
 IF v_old.key_secret_id IS NOT NULL AND v_old.key_secret_id IS DISTINCT FROM v_secret THEN
   DELETE FROM vault.secrets WHERE id=v_old.key_secret_id;
 END IF;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION api.upsert_ai_provider(uuid,text,text,text,text,integer,boolean,jsonb,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION api.upsert_ai_provider(uuid,text,text,text,text,integer,boolean,jsonb,text) TO authenticated;

CREATE OR REPLACE FUNCTION api.set_active_ai_provider(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,api,auth AS $$
BEGIN
 IF NOT coalesce(api.is_platform_superuser(),false) OR NOT coalesce(api.privileged_mfa_allowed(true),false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(94261001);
 IF NOT EXISTS (SELECT 1 FROM public.app_ai_provider_config c JOIN public.ai_approved_destination d USING(base_url)
   WHERE c.id=p_id AND ((c.key_secret_id IS NULL AND c.base_url<>'https://api.openai.com/v1') OR (c.key_secret_id IS NOT NULL AND c.key_base_url=c.base_url AND c.key_api_kind=c.api_kind))) THEN
   RAISE EXCEPTION 'Invalid provider' USING ERRCODE='22023';
 END IF;
 UPDATE public.app_ai_provider_config SET is_active=false,updated_at=now() WHERE is_active AND id<>p_id;
 UPDATE public.app_ai_provider_config SET is_active=true,updated_at=now() WHERE id=p_id;
END $$;
REVOKE ALL ON FUNCTION api.set_active_ai_provider(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION api.set_active_ai_provider(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION api.delete_ai_provider(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,api,auth,vault AS $$
DECLARE v_secret uuid;
BEGIN
 IF NOT coalesce(api.is_platform_superuser(),false) OR NOT coalesce(api.privileged_mfa_allowed(true),false) THEN
   RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
 END IF;
 PERFORM pg_advisory_xact_lock(94261001);
 SELECT key_secret_id INTO v_secret FROM public.app_ai_provider_config WHERE id=p_id FOR UPDATE;
 DELETE FROM public.app_ai_provider_config WHERE id=p_id;
 IF v_secret IS NOT NULL THEN DELETE FROM vault.secrets WHERE id=v_secret; END IF;
END $$;
REVOKE ALL ON FUNCTION api.delete_ai_provider(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION api.delete_ai_provider(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION api.get_budgeted_ai_provider_secret()
RETURNS TABLE(id uuid,label text,api_kind text,base_url text,model text,max_output_tokens integer,extra jsonb,api_key text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,api,vault AS $$
 SELECT c.id,c.label,c.api_kind,c.base_url,c.model,c.max_output_tokens,c.extra-'headers',ds.decrypted_secret
 FROM public.app_ai_provider_config c JOIN public.ai_approved_destination a USING(base_url)
 LEFT JOIN vault.decrypted_secrets ds ON ds.id=c.key_secret_id
 WHERE c.is_active AND c.api_kind='openai_compatible'
 AND ((c.key_secret_id IS NULL AND c.base_url<>'https://api.openai.com/v1') OR (c.key_secret_id IS NOT NULL AND c.key_base_url=c.base_url AND c.key_api_kind=c.api_kind AND ds.id IS NOT NULL))
 LIMIT 1
$$;
REVOKE ALL ON FUNCTION api.get_budgeted_ai_provider_secret() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION api.get_budgeted_ai_provider_secret() TO service_role;
-- Legacy binaries do not know budget admission: never give them credentials/config.
CREATE OR REPLACE FUNCTION api.get_active_ai_provider_secret()
RETURNS TABLE(id uuid,label text,api_kind text,base_url text,model text,max_output_tokens integer,extra jsonb,api_key text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT NULL::uuid,NULL::text,NULL::text,NULL::text,NULL::text,NULL::integer,NULL::jsonb,NULL::text WHERE false
$$;
REVOKE ALL ON FUNCTION api.get_active_ai_provider_secret() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION api.get_active_ai_provider_secret() TO service_role;
-- Readiness is an advisory metadata boolean, never a secret read or reservation.
-- The budget tables arrive in the later budget migration; absent tables fail closed.
CREATE OR REPLACE FUNCTION api.ai_service_ready(p_approved_base_urls text[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 RETURN EXISTS (
   SELECT 1 FROM internal.ai_budget_config b
   JOIN public.app_ai_provider_config c ON c.is_active AND c.api_kind='openai_compatible'
   JOIN public.ai_approved_destination a ON a.base_url=c.base_url
   JOIN internal.ai_budget_model m ON m.provider=c.base_url AND m.model=c.model
   LEFT JOIN internal.ai_budget_day d ON d.timezone=b.timezone
     AND d.day=(clock_timestamp() AT TIME ZONE b.timezone)::date
   WHERE b.singleton AND b.enabled AND c.base_url=ANY(p_approved_base_urls)
     AND m.valid_until>clock_timestamp() AND m.max_output_tokens>=c.max_output_tokens
     AND ((c.key_secret_id IS NULL AND c.base_url<>'https://api.openai.com/v1') OR (c.key_secret_id IS NOT NULL AND c.key_base_url=c.base_url AND c.key_api_kind=c.api_kind
       AND EXISTS(SELECT 1 FROM vault.secrets v WHERE v.id=c.key_secret_id)))
     AND coalesce(d.charged_microusd,0)+m.max_cost_microusd<=b.daily_limit_microusd
 );
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION api.ai_service_ready(text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION api.ai_service_ready(text[]) TO service_role;

COMMIT;
