-- Assert the effects of the actual guarded overlay on the isolated upgrade
-- witness. No provider request, configured cost, or real credential is used.
\set ON_ERROR_STOP on
\if :{?ai_expect_initial_approval}
\else
  \set ai_expect_initial_approval true
\endif
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
\if :ai_expect_initial_approval
DO $initial_approval$
BEGIN
  ASSERT (SELECT count(*) FROM public.ai_approved_destination) = 1;
  ASSERT api.ai_destination_approved('https://api.openai.com/v1');
END
$initial_approval$;
\else
DO $revoked_approval$
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.ai_approved_destination),
    'replaying the overlay must preserve an operator revocation';
END
$revoked_approval$;
\endif
DO $test$
DECLARE
  client_role text;
  signature text;
BEGIN
  ASSERT current_database() = 'bertel_ai_forward_test';
  ASSERT (SELECT count(*) FROM pg_event_trigger
    WHERE evtname IN ('bertel_routine_guard_start','bertel_routine_guard_end','bertel_routine_guard_drop')
      AND evtenabled IN ('O','A')) = 3;
  ASSERT NOT EXISTS (SELECT 1 FROM routine_guard.change_plan WHERE NOT completed),
    'all reviewed routine targets must have reached their commit checks';
  ASSERT (SELECT count(*) FROM public.app_ai_provider_config) = 1;
  ASSERT (SELECT (to_jsonb(provider) - 'key_base_url' - 'key_api_kind')
      FROM public.app_ai_provider_config AS provider)
    = (SELECT row_image FROM ai_forward_fixture.provider_before),
    'adding destination binding must not rewrite an old provider or its credential pointer';
  ASSERT EXISTS (
    SELECT 1 FROM public.app_ai_provider_config AS provider JOIN vault.secrets AS secret ON secret.id = provider.key_secret_id
    WHERE secret.name = 'ai-forward-fixture'
      AND provider.key_base_url IS NULL AND provider.key_api_kind IS NULL
  ), 'legacy credential must remain in Vault without being automatically bound';
  ASSERT NOT EXISTS (SELECT 1 FROM internal.ai_budget_config);
  ASSERT NOT EXISTS (SELECT 1 FROM internal.ai_budget_model);
  ASSERT NOT EXISTS (SELECT 1 FROM internal.ai_budget_day);
  ASSERT NOT EXISTS (SELECT 1 FROM internal.ai_budget_reservation);
  FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    FOREACH signature IN ARRAY ARRAY[
      'api.get_active_ai_provider_secret()', 'api.get_budgeted_ai_provider_secret()',
      'api.reserve_ai_budget(uuid,text,text,integer,integer,integer)', 'api.reconcile_ai_budget(uuid,bigint,bigint)'
    ] LOOP
      ASSERT NOT has_function_privilege(client_role, signature, 'EXECUTE');
    END LOOP;
    ASSERT NOT has_table_privilege(client_role, 'public.ai_approved_destination', 'INSERT,UPDATE,DELETE');
  END LOOP;
END
$test$;

SET LOCAL ROLE service_role;
DO $service$
BEGIN
  ASSERT (SELECT count(*) FROM api.get_active_ai_provider_secret()) = 0;
  ASSERT (SELECT count(*) FROM api.get_budgeted_ai_provider_secret()) = 0;
  ASSERT (api.reserve_ai_budget(
    '00000000-0000-4000-8000-00000000af03', 'https://api.openai.com/v1', 'synthetic-model', 100, 0, 256
  )->>'reason') = 'unavailable';
END
$service$;
RESET ROLE;

-- The guarded forward replacement must retain strict MFA even when ordinary
-- privileged operations are still in the enrollment window.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000af01","role":"authenticated","aal":"aal1"}', true);
DO $aal$
BEGIN
  ASSERT api.is_platform_superuser() AND api.privileged_mfa_allowed(false);
  BEGIN
    PERFORM api.delete_ai_provider('00000000-0000-4000-8000-00000000af02');
    RAISE EXCEPTION 'AI mutation accepted a privileged session without MFA';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$aal$;
RESET ROLE;
DO $state$
BEGIN
  ASSERT (SELECT count(*) FROM public.app_ai_provider_config) = 1;
END
$state$;
ROLLBACK;
