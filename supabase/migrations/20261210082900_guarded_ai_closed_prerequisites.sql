-- Forward AI prerequisites: four changes rebased on complete production preimages,
-- seven first installs admitted only by reviewed pending-source provenance.
-- Known fresh-install definitions are preserved, including their newer metadata.
-- No provider, real key, financial configuration, model ceiling or activation is seeded.
-- Receipts for the two original source files are managed separately by the release.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=pg_catalog;

DO $requires_provenance$
BEGIN
 IF to_regclass('routine_guard.unreleased_source') IS NULL THEN
  RAISE EXCEPTION 'Install reviewed routine provenance support before AI prerequisites' USING ERRCODE='55000';
 END IF;
 IF to_regprocedure('api.privileged_mfa_allowed(boolean)') IS NULL THEN
  RAISE EXCEPTION 'Privileged MFA prerequisite is missing' USING ERRCODE='55000';
 END IF;
END $requires_provenance$;

CREATE TEMP TABLE ai_forward_protected_preimage ON COMMIT DROP AS
SELECT 'mfa'::text AS kind, to_jsonb(p) AS value FROM pg_proc p
 WHERE p.oid='api.privileged_mfa_allowed(boolean)'::regprocedure
UNION ALL
SELECT 'destination_existed',to_jsonb(to_regclass('public.ai_approved_destination') IS NOT NULL)
UNION ALL
SELECT 'providers',COALESCE(jsonb_agg(
 to_jsonb(c)||jsonb_build_object('key_base_url',COALESCE(to_jsonb(c)->'key_base_url','null'::jsonb),
 'key_api_kind',COALESCE(to_jsonb(c)->'key_api_kind','null'::jsonb))
 ORDER BY c.id),'[]'::jsonb)
FROM public.app_ai_provider_config c;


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
INSERT INTO public.ai_approved_destination(base_url)
SELECT 'https://api.openai.com/v1'
WHERE (SELECT value FROM ai_forward_protected_preimage WHERE kind='destination_existed')='false'::jsonb
ON CONFLICT DO NOTHING;
COMMENT ON TABLE public.ai_approved_destination IS 'Deployment approval only; no browser RPC may add destinations. Server allowlist is independently required.';

ALTER TABLE public.app_ai_provider_config ADD COLUMN IF NOT EXISTS key_base_url text;
ALTER TABLE public.app_ai_provider_config ADD COLUMN IF NOT EXISTS key_api_kind text;
-- Existing credentials intentionally have no binding: a human must replace/re-enter the key.


-- No seed: absence of approved financial configuration disables paid AI.
CREATE TABLE IF NOT EXISTS internal.ai_budget_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  daily_limit_microusd bigint NOT NULL CHECK (daily_limit_microusd > 0 AND daily_limit_microusd <= 9000000000000),
  timezone text NOT NULL,
  alert_fraction numeric NOT NULL CHECK (alert_fraction > 0 AND alert_fraction <= 1)
);
CREATE TABLE IF NOT EXISTS internal.ai_budget_model (
  provider text NOT NULL,
  model text NOT NULL,
  max_input_bytes integer NOT NULL CHECK (max_input_bytes > 0),
  max_images integer NOT NULL CHECK (max_images >= 0),
  max_output_tokens integer NOT NULL CHECK (max_output_tokens > 0),
  max_cost_microusd bigint NOT NULL CHECK (max_cost_microusd > 0 AND max_cost_microusd <= 9000000000000),
  -- An operator must certify this ceiling for the entire envelope, including images,
  -- output/reasoning, protocol overhead and every provider fee. Never infer it from chars.
  pricing_version text NOT NULL,
  valid_until timestamptz NOT NULL,
  -- Optional conservative STANDARD prices; cached input must never cost more.
  -- Certify usage.prompt_tokens includes ALL charged input including image tokens,
  -- completion_tokens includes ALL charged output/reasoning, and no extra fees.
  usage_complete boolean NOT NULL DEFAULT false,
  input_microusd_per_million numeric CHECK (input_microusd_per_million BETWEEN 0 AND 9000000000000),
  output_microusd_per_million numeric CHECK (output_microusd_per_million BETWEEN 0 AND 9000000000000),
  PRIMARY KEY(provider, model),
  CHECK (NOT usage_complete OR (input_microusd_per_million IS NOT NULL AND output_microusd_per_million IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS internal.ai_budget_day (
  day date NOT NULL,
  timezone text NOT NULL,
  charged_microusd bigint NOT NULL DEFAULT 0 CHECK (charged_microusd >= 0),
  PRIMARY KEY(day, timezone)
);
CREATE TABLE IF NOT EXISTS internal.ai_budget_reservation (
  id uuid PRIMARY KEY,
  day date NOT NULL,
  timezone text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  reserved_microusd bigint NOT NULL,
  charged_microusd bigint NOT NULL,
  input_price numeric,
  output_price numeric,
  usage_complete boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reconciled_at timestamptz,
  input_tokens bigint,
  output_tokens bigint,
  CHECK (reserved_microusd > 0 AND charged_microusd BETWEEN 0 AND reserved_microusd),
  FOREIGN KEY(day, timezone) REFERENCES internal.ai_budget_day(day, timezone)
);

-- Changing the accounting timezone must not open another daily bucket. Once paid
-- admission has begun it is frozen; any transition requires a reviewed migration.


DO $forward_routines$
DECLARE r record; actual text; saved_contract jsonb; routine_oid oid;
BEGIN
 FOR r IN SELECT * FROM (VALUES
('api.ai_destination_approved(text)',NULL,'109c286418550f97d5174c445c3250737bb1423ac18d4c628001477b4c2236e7','109c286418550f97d5174c445c3250737bb1423ac18d4c628001477b4c2236e7',$ai_ddl$CREATE OR REPLACE FUNCTION api.ai_destination_approved(p_url text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$ SELECT EXISTS (SELECT 1 FROM public.ai_approved_destination WHERE base_url = p_url) $$;$ai_ddl$),
('public.enforce_ai_provider_binding()',NULL,'97ae81ed99d4246c56ffa6cc3a6eb8e20626c442fa51f8c16dfce32220beca92','97ae81ed99d4246c56ffa6cc3a6eb8e20626c442fa51f8c16dfce32220beca92',$ai_ddl$CREATE OR REPLACE FUNCTION public.enforce_ai_provider_binding() RETURNS trigger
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
END $$;$ai_ddl$),
('api.upsert_ai_provider(uuid,text,text,text,text,integer,boolean,jsonb,text)','54f8d0fc6b7fca0ccb8f70b8eb188dff24d4edbbfdb6284e1123362e98d73457','f32988d094217b02c0a9752756a7c1fd3b49b4a26da0827fe8ccceb426d75605','5e23cf48b63d82dfd164f20a061c70aa034d0978b69f8a07468c49a29523365d',$ai_ddl$CREATE OR REPLACE FUNCTION api.upsert_ai_provider(p_id uuid, p_label text, p_api_kind text, p_base_url text, p_model text, p_max_output_tokens integer, p_is_active boolean, p_extra jsonb DEFAULT '{}'::jsonb, p_api_key text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'auth', 'vault', 'extensions'
AS $function$
DECLARE
  v_id        uuid := p_id;
  v_secret_id uuid;
  v_label     text := nullif(btrim(p_label), '');
  v_url       text := regexp_replace(btrim(p_base_url), '/+$', '');
  v_key       text := nullif(btrim(p_api_key), '');
  v_existing  public.app_ai_provider_config%ROWTYPE;
BEGIN
  IF NOT coalesce(api.is_platform_superuser(), false)
     OR NOT coalesce(api.privileged_mfa_allowed(true), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING errcode = '42501';
  END IF;
  IF v_label IS NULL THEN
    RAISE EXCEPTION 'label required' USING errcode = '22000';
  END IF;
  IF coalesce(p_api_kind, '') NOT IN ('openai_compatible', 'anthropic') THEN
    RAISE EXCEPTION 'invalid api_kind: %', p_api_kind USING errcode = '22000';
  END IF;
  IF coalesce(btrim(p_base_url), '') = '' OR coalesce(btrim(p_model), '') = '' THEN
    RAISE EXCEPTION 'base_url and model are required' USING errcode = '22000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ai_approved_destination WHERE base_url=v_url)
     OR coalesce(p_max_output_tokens,4096) NOT BETWEEN 256 AND 32768
     OR jsonb_typeof(coalesce(p_extra,'{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'Invalid AI configuration' USING errcode = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(94261001);
  IF v_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.app_ai_provider_config WHERE id=v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown provider' USING errcode='22023'; END IF;
    IF v_existing.base_url=v_url AND v_existing.api_kind=p_api_kind
       AND v_existing.key_base_url=v_url AND v_existing.key_api_kind=p_api_kind THEN
      v_secret_id := v_existing.key_secret_id;
    END IF;
  END IF;

  IF v_key IS NOT NULL THEN
    v_secret_id := vault.create_secret(
      v_key, 'ai_provider_' || gen_random_uuid()::text,
      'Destination-bound AI credential', NULL
    );
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.app_ai_provider_config(
      label, api_kind, base_url, model, key_secret_id, key_base_url, key_api_kind,
      max_output_tokens, is_active, extra)
    VALUES (v_label, p_api_kind, v_url, btrim(p_model), v_secret_id,
            CASE WHEN v_secret_id IS NOT NULL THEN v_url END,
            CASE WHEN v_secret_id IS NOT NULL THEN p_api_kind END,
            coalesce(p_max_output_tokens,4096), false, coalesce(p_extra,'{}'::jsonb)-'headers')
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.app_ai_provider_config
       SET label=v_label, api_kind=p_api_kind, base_url=v_url, model=btrim(p_model),
           key_secret_id=v_secret_id,
           key_base_url=CASE WHEN v_secret_id IS NOT NULL THEN v_url END,
           key_api_kind=CASE WHEN v_secret_id IS NOT NULL THEN p_api_kind END,
           max_output_tokens=coalesce(p_max_output_tokens,4096),
           is_active=false, extra=coalesce(p_extra,'{}'::jsonb)-'headers', updated_at=now()
     WHERE id=v_id;
  END IF;
  IF coalesce(p_is_active,false) THEN
    UPDATE public.app_ai_provider_config SET is_active=false, updated_at=now()
     WHERE is_active AND id<>v_id;
    UPDATE public.app_ai_provider_config SET is_active=true, updated_at=now()
     WHERE id=v_id AND NOT is_active;
  END IF;
  IF v_existing.key_secret_id IS NOT NULL AND v_existing.key_secret_id IS DISTINCT FROM v_secret_id THEN
    DELETE FROM vault.secrets WHERE id=v_existing.key_secret_id;
  END IF;
  RETURN v_id;
END$function$;
$ai_ddl$),
('api.set_active_ai_provider(uuid)','5764c537e867d35ec04fe3fbc956d444530fed886ae938eed0eeb6e8de1c574c','1827a7bb70523c6940cbd456dd255f283fa259e0370c977dd70993b4c11e604e','5c64731fab3ac9fa5527700af8b6af4bc89593b22e8c4bd7183fd2dca189c266',$ai_ddl$CREATE OR REPLACE FUNCTION api.set_active_ai_provider(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'auth'
AS $function$
BEGIN
  IF NOT coalesce(api.is_platform_superuser(),false)
     OR NOT coalesce(api.privileged_mfa_allowed(true),false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING errcode = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(94261001);
  IF NOT EXISTS (SELECT 1 FROM public.app_ai_provider_config WHERE id=p_id) THEN
    RAISE EXCEPTION 'unknown provider' USING errcode = '22000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.app_ai_provider_config c
    JOIN public.ai_approved_destination d USING(base_url)
    WHERE c.id=p_id AND (
      (c.key_secret_id IS NULL AND c.base_url<>'https://api.openai.com/v1')
      OR (c.key_secret_id IS NOT NULL AND c.key_base_url=c.base_url AND c.key_api_kind=c.api_kind)
    )
  ) THEN
    RAISE EXCEPTION 'Invalid provider' USING errcode='22023';
  END IF;
  UPDATE public.app_ai_provider_config SET is_active=false, updated_at=now()
   WHERE is_active AND id<>p_id;
  UPDATE public.app_ai_provider_config SET is_active=true, updated_at=now()
   WHERE id=p_id AND NOT is_active;
END$function$;
$ai_ddl$),
('api.delete_ai_provider(uuid)','9ae857c936c00a1ed702448d9bdc2d279f0f4cfa1193189ecac1acf12812fef4','343a8eab2eef0321eff6b5e67613e2f25deea379960e9ade414f9b49f7753662','87a414dea7e1dcd8905648d8e011e8679465dbb0a3778eb12a38fb4e692cf8c0',$ai_ddl$CREATE OR REPLACE FUNCTION api.delete_ai_provider(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'auth', 'vault'
AS $function$
DECLARE v_secret_id uuid;
BEGIN
  IF NOT coalesce(api.is_platform_superuser(),false)
     OR NOT coalesce(api.privileged_mfa_allowed(true),false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING errcode = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(94261001);
  SELECT key_secret_id INTO v_secret_id FROM public.app_ai_provider_config WHERE id=p_id FOR UPDATE;
  DELETE FROM public.app_ai_provider_config WHERE id=p_id;
  IF v_secret_id IS NOT NULL THEN
    DELETE FROM vault.secrets WHERE id=v_secret_id;
  END IF;
END$function$;
$ai_ddl$),
('api.get_budgeted_ai_provider_secret()',NULL,'55b349b05d7967ed840300f6734cc60621648cc6409fc2fc7d198691ae1d505f','55b349b05d7967ed840300f6734cc60621648cc6409fc2fc7d198691ae1d505f',$ai_ddl$CREATE OR REPLACE FUNCTION api.get_budgeted_ai_provider_secret()
RETURNS TABLE(id uuid,label text,api_kind text,base_url text,model text,max_output_tokens integer,extra jsonb,api_key text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,api,vault AS $$
 SELECT c.id,c.label,c.api_kind,c.base_url,c.model,c.max_output_tokens,c.extra-'headers',ds.decrypted_secret
 FROM public.app_ai_provider_config c JOIN public.ai_approved_destination a USING(base_url)
 LEFT JOIN vault.decrypted_secrets ds ON ds.id=c.key_secret_id
 WHERE c.is_active AND c.api_kind='openai_compatible'
 AND ((c.key_secret_id IS NULL AND c.base_url<>'https://api.openai.com/v1') OR (c.key_secret_id IS NOT NULL AND c.key_base_url=c.base_url AND c.key_api_kind=c.api_kind AND ds.id IS NOT NULL))
 LIMIT 1
$$;$ai_ddl$),
('api.get_active_ai_provider_secret()','242534af6108b3f818110bc972e91191da4d48c13fb619d300c29640a16c3e00','4a4c03a4c965d7808fcb1f30602b19637ce3bde7451eb758bde17071ad1f850c','a64766aabff45d21417ee525b33d915de6e053f4779946494be699be27d102ad',$ai_ddl$CREATE OR REPLACE FUNCTION api.get_active_ai_provider_secret()
 RETURNS TABLE(id uuid, label text, api_kind text, base_url text, model text, max_output_tokens integer, extra jsonb, api_key text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'api', 'vault', 'extensions'
AS $function$
BEGIN
  -- Binaries that do not reserve the global budget receive no provider or credential.
  RETURN;
END$function$;
$ai_ddl$),
('api.ai_service_ready(text[])',NULL,'8963227a736e9e8ba3be4562ce385c8da2b879cd6adfa5be6bed1fdcc9229652','8963227a736e9e8ba3be4562ce385c8da2b879cd6adfa5be6bed1fdcc9229652',$ai_ddl$CREATE OR REPLACE FUNCTION api.ai_service_ready(p_approved_base_urls text[])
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
END $$;$ai_ddl$),
('internal.guard_ai_budget_timezone()',NULL,'a7e40c3b3599088bb43c996b84e79a426422656b36977a306a76bfb35d2f6437','a7e40c3b3599088bb43c996b84e79a426422656b36977a306a76bfb35d2f6437',$ai_ddl$CREATE FUNCTION internal.guard_ai_budget_timezone()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog,pg_temp AS $$
BEGIN
  -- Configuration writes are rare; validate the catalog here, never while each
  -- physical request holds the global reservation lock.
  IF NEW.timezone IS NULL OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name=NEW.timezone) THEN
    RAISE EXCEPTION 'Invalid AI budget timezone' USING ERRCODE='invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM internal.ai_budget_reservation WHERE timezone <> NEW.timezone) THEN
    RAISE EXCEPTION 'AI budget timezone is frozen after first reservation';
  END IF;
  RETURN NEW;
END $$;$ai_ddl$),
('api.reserve_ai_budget(uuid,text,text,integer,integer,integer)',NULL,'c347f3558e5600cbd341044e83651aa10513d47eee65d201dd6922771a7784a7','c347f3558e5600cbd341044e83651aa10513d47eee65d201dd6922771a7784a7',$ai_ddl$CREATE FUNCTION api.reserve_ai_budget(p_id uuid,p_provider text,p_model text,p_input_bytes integer,p_images integer,p_output_tokens integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE c internal.ai_budget_config%ROWTYPE; m internal.ai_budget_model%ROWTYPE; d date; used bigint;
BEGIN
  -- Global serialization also protects configuration changes and simultaneous day rollover.
  SELECT * INTO c FROM internal.ai_budget_config WHERE singleton FOR UPDATE;
  IF NOT FOUND OR NOT c.enabled THEN RETURN jsonb_build_object('allowed',false,'reason','unavailable'); END IF;
  SELECT * INTO m FROM internal.ai_budget_model WHERE provider=p_provider AND model=p_model FOR SHARE;
  IF NOT FOUND OR m.valid_until <= clock_timestamp() OR p_input_bytes IS NULL OR p_images IS NULL OR p_output_tokens IS NULL
    OR p_input_bytes <= 0 OR p_input_bytes > m.max_input_bytes OR p_images < 0 OR p_images > m.max_images
    OR p_output_tokens <= 0 OR p_output_tokens > m.max_output_tokens THEN
    RETURN jsonb_build_object('allowed',false,'reason','unbounded');
  END IF;
  -- A replayed reservation NEVER authorizes another physical provider request.
  IF p_id IS NULL OR EXISTS (SELECT 1 FROM internal.ai_budget_reservation WHERE id=p_id) THEN
    RETURN jsonb_build_object('allowed',false,'reason','unavailable');
  END IF;
  d := (clock_timestamp() AT TIME ZONE c.timezone)::date;
  INSERT INTO internal.ai_budget_day(day,timezone) VALUES(d,c.timezone) ON CONFLICT DO NOTHING;
  SELECT charged_microusd INTO used FROM internal.ai_budget_day WHERE day=d AND timezone=c.timezone FOR UPDATE;
  IF used > c.daily_limit_microusd - m.max_cost_microusd THEN
    RETURN jsonb_build_object('allowed',false,'reason','exhausted');
  END IF;
  UPDATE internal.ai_budget_day SET charged_microusd=charged_microusd+m.max_cost_microusd WHERE day=d AND timezone=c.timezone;
  INSERT INTO internal.ai_budget_reservation(id,day,timezone,provider,model,reserved_microusd,charged_microusd,input_price,output_price,usage_complete)
    VALUES(p_id,d,c.timezone,p_provider,p_model,m.max_cost_microusd,m.max_cost_microusd,m.input_microusd_per_million,m.output_microusd_per_million,m.usage_complete);
  RETURN jsonb_build_object('allowed',true,'alert',used+m.max_cost_microusd >= c.daily_limit_microusd*c.alert_fraction);
END $$;$ai_ddl$),
('api.reconcile_ai_budget(uuid,bigint,bigint)',NULL,'3ff1546ddba5b01da28a90c01a47f1dd00007fc11469b02077bdf7eabf395cbc','3ff1546ddba5b01da28a90c01a47f1dd00007fc11469b02077bdf7eabf395cbc',$ai_ddl$CREATE FUNCTION api.reconcile_ai_budget(p_id uuid,p_input_tokens bigint,p_output_tokens bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE r internal.ai_budget_reservation%ROWTYPE; actual bigint;
BEGIN
  -- Same order as admission: global lock, then ledger. Ambiguous requests never expire.
  PERFORM 1 FROM internal.ai_budget_config WHERE singleton FOR UPDATE;
  SELECT * INTO r FROM internal.ai_budget_reservation WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF r.reconciled_at IS NOT NULL THEN RETURN r.input_tokens=p_input_tokens AND r.output_tokens=p_output_tokens; END IF;
  IF NOT r.usage_complete OR p_input_tokens IS NULL OR p_output_tokens IS NULL OR p_input_tokens < 0 OR p_output_tokens < 0
     OR p_input_tokens > 1000000000 OR p_output_tokens > 1000000000 THEN RETURN false; END IF;
  actual := ceil((p_input_tokens*r.input_price+p_output_tokens*r.output_price)/1000000);
  IF actual > r.reserved_microusd THEN
    -- Bad certificate: retain the whole reservation and prevent any further paid call.
    UPDATE internal.ai_budget_config SET enabled=false WHERE singleton;
    RETURN false;
  END IF;
  UPDATE internal.ai_budget_day SET charged_microusd=charged_microusd-(r.reserved_microusd-actual) WHERE day=r.day AND timezone=r.timezone;
  UPDATE internal.ai_budget_reservation SET charged_microusd=actual,reconciled_at=clock_timestamp(),input_tokens=p_input_tokens,output_tokens=p_output_tokens WHERE id=p_id;
  RETURN true;
END $$;$ai_ddl$)
 ) candidates(identity,predecessor,target,fresh,definition)
 LOOP
  SELECT f.definition_sha256 INTO actual FROM routine_guard.current_fingerprint(r.identity) f;
  IF actual=r.target OR actual=r.fresh THEN CONTINUE; END IF;
  IF actual IS DISTINCT FROM r.predecessor THEN
   RAISE EXCEPTION 'Unreviewed AI predecessor: % (%)',r.identity,actual USING ERRCODE='55000';
  END IF;
  routine_oid:=to_regprocedure(r.identity);
  saved_contract:=NULL;
  IF routine_oid IS NOT NULL THEN
   SELECT to_jsonb(p)-'prosrc' INTO STRICT saved_contract FROM pg_proc p WHERE oid=routine_oid;
  END IF;
  -- r.predecessor and r.target are the literal reviewed pairs above, never values
  -- manufactured from the runtime target fingerprint.
  PERFORM routine_guard.declare_change(r.identity,r.predecessor,r.target,'replace');
  EXECUTE r.definition;
  IF saved_contract IS NOT NULL AND
    (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=routine_oid) IS DISTINCT FROM saved_contract THEN
   RAISE EXCEPTION 'AI routine metadata changed unexpectedly: %',r.identity USING ERRCODE='55000';
  END IF;
 END LOOP;
END $forward_routines$;

DO $triggers$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.app_ai_provider_config'::regclass
   AND tgname='ai_provider_binding' AND NOT tgisinternal) THEN
  CREATE TRIGGER ai_provider_binding BEFORE INSERT OR UPDATE ON public.app_ai_provider_config
   FOR EACH ROW EXECUTE FUNCTION public.enforce_ai_provider_binding();
 ELSIF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.app_ai_provider_config'::regclass
   AND tgname='ai_provider_binding' AND tgfoid='public.enforce_ai_provider_binding()'::regprocedure
   AND tgenabled='O' AND tgtype=23 AND tgqual IS NULL) THEN
  RAISE EXCEPTION 'Unreviewed AI provider binding trigger' USING ERRCODE='55000';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='internal.ai_budget_config'::regclass
   AND tgname='freeze_ai_budget_timezone' AND NOT tgisinternal) THEN
  CREATE TRIGGER freeze_ai_budget_timezone BEFORE INSERT OR UPDATE ON internal.ai_budget_config
   FOR EACH ROW EXECUTE FUNCTION internal.guard_ai_budget_timezone();
 ELSIF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='internal.ai_budget_config'::regclass
   AND tgname='freeze_ai_budget_timezone' AND tgfoid='internal.guard_ai_budget_timezone()'::regprocedure
   AND tgenabled='O' AND tgtype=23 AND tgqual IS NULL) THEN
  RAISE EXCEPTION 'Unreviewed AI budget timezone trigger' USING ERRCODE='55000';
 END IF;
END $triggers$;

REVOKE ALL ON TABLE public.ai_approved_destination FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_approved_destination TO service_role;
REVOKE ALL ON FUNCTION api.ai_destination_approved(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.ai_destination_approved(text) TO service_role;
REVOKE ALL ON FUNCTION api.upsert_ai_provider(uuid,text,text,text,text,integer,boolean,jsonb,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION api.upsert_ai_provider(uuid,text,text,text,text,integer,boolean,jsonb,text) TO authenticated;
REVOKE ALL ON FUNCTION api.set_active_ai_provider(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION api.set_active_ai_provider(uuid) TO authenticated;
REVOKE ALL ON FUNCTION api.delete_ai_provider(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION api.delete_ai_provider(uuid) TO authenticated;
REVOKE ALL ON FUNCTION api.get_budgeted_ai_provider_secret() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION api.get_budgeted_ai_provider_secret() TO service_role;
REVOKE ALL ON FUNCTION api.get_active_ai_provider_secret() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION api.get_active_ai_provider_secret() TO service_role;
REVOKE ALL ON FUNCTION api.ai_service_ready(text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION api.ai_service_ready(text[]) TO service_role;
REVOKE ALL ON FUNCTION internal.guard_ai_budget_timezone() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION internal.guard_ai_budget_timezone() TO service_role;
ALTER TABLE internal.ai_budget_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.ai_budget_model ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.ai_budget_day ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.ai_budget_reservation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.ai_budget_config,internal.ai_budget_model,internal.ai_budget_day,internal.ai_budget_reservation FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON internal.ai_budget_config,internal.ai_budget_model,internal.ai_budget_day,internal.ai_budget_reservation TO service_role;
GRANT USAGE ON SCHEMA internal TO service_role;
REVOKE ALL ON FUNCTION api.reserve_ai_budget(uuid,text,text,integer,integer,integer),api.reconcile_ai_budget(uuid,bigint,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION api.reserve_ai_budget(uuid,text,text,integer,integer,integer),api.reconcile_ai_budget(uuid,bigint,bigint) TO service_role;

DO $protected_postimage$
DECLARE provider_after jsonb;
BEGIN
 IF (SELECT value FROM ai_forward_protected_preimage WHERE kind='mfa')
   IS DISTINCT FROM (SELECT to_jsonb(p) FROM pg_proc p
    WHERE p.oid='api.privileged_mfa_allowed(boolean)'::regprocedure) THEN
  RAISE EXCEPTION 'AI prerequisites changed the existing MFA contract' USING ERRCODE='55000';
 END IF;
 SELECT COALESCE(jsonb_agg(
  to_jsonb(c)||jsonb_build_object('key_base_url',COALESCE(to_jsonb(c)->'key_base_url','null'::jsonb),
  'key_api_kind',COALESCE(to_jsonb(c)->'key_api_kind','null'::jsonb))
  ORDER BY c.id),'[]'::jsonb) INTO provider_after FROM public.app_ai_provider_config c;
 IF provider_after IS DISTINCT FROM (SELECT value FROM ai_forward_protected_preimage WHERE kind='providers') THEN
  RAISE EXCEPTION 'AI prerequisites changed pre-existing provider records' USING ERRCODE='55000';
 END IF;
END $protected_postimage$;

-- A trigger callback has no direct application caller.
REVOKE ALL ON FUNCTION public.enforce_ai_provider_binding() FROM PUBLIC,anon,authenticated,service_role;

DO $acl_contract$
DECLARE identity text; relation_name text; client_role text;
BEGIN
 FOREACH identity IN ARRAY ARRAY[
  'api.upsert_ai_provider(uuid,text,text,text,text,integer,boolean,jsonb,text)',
  'api.set_active_ai_provider(uuid)','api.delete_ai_provider(uuid)'
 ] LOOP
  IF NOT has_function_privilege('authenticated',identity,'EXECUTE')
   OR has_function_privilege('anon',identity,'EXECUTE')
   OR has_function_privilege('service_role',identity,'EXECUTE') THEN
   RAISE EXCEPTION 'AI management ACL differs: %',identity USING ERRCODE='55000';
  END IF;
 END LOOP;
 FOREACH identity IN ARRAY ARRAY[
  'api.ai_destination_approved(text)','api.ai_service_ready(text[])',
  'api.get_budgeted_ai_provider_secret()','api.get_active_ai_provider_secret()',
  'api.reserve_ai_budget(uuid,text,text,integer,integer,integer)',
  'api.reconcile_ai_budget(uuid,bigint,bigint)'
 ] LOOP
  IF NOT has_function_privilege('service_role',identity,'EXECUTE')
   OR has_function_privilege('authenticated',identity,'EXECUTE')
   OR has_function_privilege('anon',identity,'EXECUTE') THEN
   RAISE EXCEPTION 'AI server ACL differs: %',identity USING ERRCODE='55000';
  END IF;
 END LOOP;
 FOREACH relation_name IN ARRAY ARRAY['public.ai_approved_destination','internal.ai_budget_config',
  'internal.ai_budget_model','internal.ai_budget_day','internal.ai_budget_reservation'] LOOP
  FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
   IF has_table_privilege(client_role,relation_name,'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'AI protected table is client-accessible: %',relation_name USING ERRCODE='55000';
   END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass(relation_name)) THEN
   RAISE EXCEPTION 'AI protected table RLS is disabled: %',relation_name USING ERRCODE='55000';
  END IF;
 END LOOP;
END $acl_contract$;

NOTIFY pgrst,'reload schema';
COMMIT;
