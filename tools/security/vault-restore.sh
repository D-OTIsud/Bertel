#!/usr/bin/env bash
# Real logical Vault restore on one disposable instance/root key, never production.
set -euo pipefail
set +x
[[ "$VAULT_RESTORE_DISPOSABLE" == true && "$DB_URL" == 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' ]] || exit 1
umask 077
backup_dir=$(mktemp -d /tmp/bertel-vault-restore.XXXXXXXX)
fixture_created=false
sql() { psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }
operator_sql() {
  docker exec -i supabase_db_bertel sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -w -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1 "$@"' sh "$@"
}
# Prove the restoration authority before creating or removing any fixture.
[[ "$(operator_sql -tAc "SELECT has_table_privilege(current_user,'vault.secrets','INSERT')")" == t ]] || { echo 'Local Vault operator unavailable' >&2; exit 1; }
cleanup() {
  if [[ "$fixture_created" == true ]]; then
    sql >/dev/null 2>&1 <<'SQL' || true
DELETE FROM public.app_ai_provider_config WHERE label='bertel-vault-restore-fixture';
DELETE FROM vault.secrets WHERE name='bertel-vault-restore-fixture';
DELETE FROM public.ai_approved_destination WHERE base_url='https://vault-restore.invalid/v1';
DROP TABLE IF EXISTS internal.vault_restore_probe;
SQL
  fi
  rm -rf -- "$backup_dir"
}
trap cleanup EXIT

sql <<'SQL'
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname='supabase_vault') THEN
   RAISE EXCEPTION 'Real Supabase Vault required';
 END IF;
 IF EXISTS(SELECT 1 FROM public.app_ai_provider_config)
 OR EXISTS(SELECT 1 FROM vault.secrets WHERE name='bertel-vault-restore-fixture')
 OR EXISTS(SELECT 1 FROM public.ai_approved_destination WHERE base_url='https://vault-restore.invalid/v1')
 OR to_regclass('internal.vault_restore_probe') IS NOT NULL THEN
   RAISE EXCEPTION 'Unused disposable provider fixture required';
 END IF;
 IF EXISTS(SELECT 1 FROM internal.ai_budget_config WHERE enabled)
 OR EXISTS(SELECT 1 FROM private.privileged_mfa_policy WHERE enforced) THEN
   RAISE EXCEPTION 'Closed initial budget/MFA policy required';
 END IF;
END $$;
CREATE TABLE internal.vault_restore_probe(
 secret_id uuid, provider_id uuid, expected_hash text, mfa_before jsonb, budget_before jsonb);
REVOKE ALL ON internal.vault_restore_probe FROM PUBLIC,anon,authenticated;
GRANT SELECT ON internal.vault_restore_probe TO service_role;
DO $$
DECLARE clear_value text := 'synthetic-' || gen_random_uuid()::text; sid uuid; pid uuid;
BEGIN
 sid := vault.create_secret(clear_value,'bertel-vault-restore-fixture');
 INSERT INTO public.app_ai_provider_config(label,api_kind,base_url,model,key_secret_id,
   key_base_url,key_api_kind,max_output_tokens,is_active,extra)
 VALUES('bertel-vault-restore-fixture','openai_compatible','https://api.openai.com/v1','fixture',sid,
   'https://api.openai.com/v1','openai_compatible',256,true,'{}') RETURNING id INTO pid;
 INSERT INTO internal.vault_restore_probe
 SELECT sid,pid,md5(clear_value),
   (SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]') FROM private.privileged_mfa_policy p),
   (SELECT coalesce(jsonb_agg(to_jsonb(b)),'[]') FROM internal.ai_budget_config b);
 IF NOT EXISTS(SELECT 1 FROM vault.secrets v WHERE v.id=sid AND v.secret IS DISTINCT FROM clear_value) THEN
   RAISE EXCEPTION 'Vault fixture was not encrypted';
 END IF;
END $$;
COMMIT;
SQL
fixture_created=true
# Binary files contain encrypted material and binding metadata only, never plaintext.
sql -c 'COPY (SELECT v.* FROM vault.secrets v JOIN internal.vault_restore_probe s ON s.secret_id=v.id) TO STDOUT WITH (FORMAT binary)' > "$backup_dir/vault.bin"
sql -c 'COPY (SELECT c.* FROM public.app_ai_provider_config c JOIN internal.vault_restore_probe s ON s.provider_id=c.id) TO STDOUT WITH (FORMAT binary)' > "$backup_dir/provider.bin"
sql <<'SQL'
BEGIN;
DELETE FROM public.app_ai_provider_config WHERE id=(SELECT provider_id FROM internal.vault_restore_probe);
DELETE FROM vault.secrets WHERE id=(SELECT secret_id FROM internal.vault_restore_probe);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM vault.decrypted_secrets WHERE id=(SELECT secret_id FROM internal.vault_restore_probe))
 OR EXISTS(SELECT 1 FROM public.app_ai_provider_config WHERE id=(SELECT provider_id FROM internal.vault_restore_probe)) THEN
   RAISE EXCEPTION 'Original rows survived removal';
 END IF;
END $$;
COMMIT;
SQL
echo 'Vault restore: original rows removed'
# Vault direct insertion belongs to the local database operator, not the exposed
# postgres role. Restore ciphertext as that operator without changing client ACLs.
operator_sql -c 'COPY vault.secrets FROM STDIN WITH (FORMAT binary)' < "$backup_dir/vault.bin"
sql -c 'COPY public.app_ai_provider_config FROM STDIN WITH (FORMAT binary)' < "$backup_dir/provider.bin"
sql <<'SQL'
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM internal.vault_restore_probe s
 JOIN vault.decrypted_secrets v ON v.id=s.secret_id
 JOIN public.app_ai_provider_config c ON c.id=s.provider_id AND c.key_secret_id=v.id
 WHERE md5(v.decrypted_secret)=s.expected_hash AND c.key_base_url=c.base_url
 AND c.key_api_kind=c.api_kind AND c.base_url='https://api.openai.com/v1' AND c.is_active) THEN
   RAISE EXCEPTION 'Restored value or provider binding mismatch';
 END IF;
 IF has_function_privilege('anon','api.get_budgeted_ai_provider_secret()','EXECUTE')
 OR has_function_privilege('authenticated','api.get_budgeted_ai_provider_secret()','EXECUTE')
 OR has_function_privilege('anon','api.get_active_ai_provider_secret()','EXECUTE')
 OR has_function_privilege('authenticated','api.get_active_ai_provider_secret()','EXECUTE')
 OR (has_schema_privilege('authenticated','vault','USAGE') AND has_table_privilege('authenticated','vault.decrypted_secrets','SELECT'))
 OR (has_schema_privilege('anon','vault','USAGE') AND has_table_privilege('anon','vault.decrypted_secrets','SELECT')) THEN
   RAISE EXCEPTION 'Restored secret is client-accessible';
 END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM api.get_budgeted_ai_provider_secret() r
 JOIN internal.vault_restore_probe s ON r.id=s.provider_id WHERE md5(r.api_key)=s.expected_hash) THEN
   RAISE EXCEPTION 'Service reader lost restored bound fixture';
 END IF;
 IF EXISTS(SELECT 1 FROM api.get_active_ai_provider_secret())
 OR api.ai_service_ready(ARRAY['https://api.openai.com/v1']) IS DISTINCT FROM false THEN
   RAISE EXCEPTION 'Legacy reader or AI readiness opened';
 END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM api.get_budgeted_ai_provider_secret(); RAISE EXCEPTION 'Authenticated reader executed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ BEGIN
 BEGIN PERFORM api.get_budgeted_ai_provider_secret(); RAISE EXCEPTION 'Anonymous reader executed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO public.ai_approved_destination(base_url) VALUES('https://vault-restore.invalid/v1');
UPDATE public.app_ai_provider_config SET base_url='https://vault-restore.invalid/v1',is_active=false
 WHERE id=(SELECT provider_id FROM internal.vault_restore_probe);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.app_ai_provider_config WHERE id=(SELECT provider_id FROM internal.vault_restore_probe)
 AND (key_secret_id IS NOT NULL OR key_base_url IS NOT NULL OR key_api_kind IS NOT NULL)) THEN
   RAISE EXCEPTION 'Destination change retained restored credential binding';
 END IF;
 IF (SELECT mfa_before FROM internal.vault_restore_probe) IS DISTINCT FROM
   (SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]') FROM private.privileged_mfa_policy p)
 OR (SELECT budget_before FROM internal.vault_restore_probe) IS DISTINCT FROM
   (SELECT coalesce(jsonb_agg(to_jsonb(b)),'[]') FROM internal.ai_budget_config b) THEN
   RAISE EXCEPTION 'Closed budget/MFA policy changed';
 END IF;
END $$;
ROLLBACK;
SQL
echo 'Vault restore PASS: restored ciphertext, value equality, binding, ACLs, legacy reader closed and budget/MFA unchanged'
