-- Dedicated blank CI database only. Supabase system roles come from the owned
-- test cluster, while the actual Vault extension holds one synthetic secret.
\set ON_ERROR_STOP on
DO $test_database$
BEGIN
  IF current_database() <> 'bertel_ai_forward_test'
    OR to_regnamespace('routine_guard') IS NOT NULL
    OR to_regclass('public.app_ai_provider_config') IS NOT NULL THEN
    RAISE EXCEPTION 'AI predecessor fixtures require exactly the blank disposable bertel_ai_forward_test database';
  END IF;
END
$test_database$;

CREATE SCHEMA api;
CREATE SCHEMA internal;
CREATE SCHEMA private;
CREATE SCHEMA auth;
CREATE SCHEMA extensions;
CREATE SCHEMA vault;
CREATE EXTENSION supabase_vault WITH SCHEMA vault;
CREATE SCHEMA supabase_migrations;
CREATE TABLE supabase_migrations.schema_migrations (
  version text PRIMARY KEY,
  name text
);
GRANT USAGE ON SCHEMA api, auth TO anon, authenticated, service_role;

CREATE FUNCTION auth.jwt() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $fn$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$fn$;
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $fn$
  SELECT nullif(auth.jwt()->>'sub', '')::uuid
$fn$;
CREATE FUNCTION api.is_platform_superuser() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $fn$
  SELECT coalesce(auth.uid() = '00000000-0000-4000-8000-00000000af01'::uuid, false)
$fn$;
CREATE TABLE private.privileged_mfa_policy (
  singleton boolean PRIMARY KEY CHECK (singleton),
  enforced boolean NOT NULL
);
INSERT INTO private.privileged_mfa_policy VALUES (true, false);

-- Only this new synthetic database may run the old schema bootstrap. The
-- reviewed production definitions are then set as the pre-guard fixture state.
\ir ../../migration_ai_provider_config.sql

CREATE SCHEMA ai_forward_fixture;
INSERT INTO public.app_ai_provider_config (
  id, label, api_kind, base_url, model, key_secret_id, is_active, extra
) VALUES (
  '00000000-0000-4000-8000-00000000af02',
  'Synthetic existing provider', 'openai_compatible', 'https://api.openai.com/v1', 'synthetic-model',
  vault.create_secret('synthetic-fixture-key-never-used', 'ai-forward-fixture', 'disposable CI only', NULL),
  true, '{"fixture":true}'::jsonb
);
CREATE TABLE ai_forward_fixture.provider_before AS
SELECT to_jsonb(provider) AS row_image FROM public.app_ai_provider_config AS provider;
