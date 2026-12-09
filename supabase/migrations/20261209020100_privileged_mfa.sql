-- Phase 1 installs enrollment and guards without locking the existing owner out.
-- AI always passes p_strict=true and cannot use the enrollment grace period.
BEGIN;
CREATE SCHEMA IF NOT EXISTS private;
CREATE TABLE private.privileged_mfa_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enforced boolean NOT NULL DEFAULT false,
  recovery_ready boolean NOT NULL DEFAULT false,
  activated_at timestamptz,
  activated_by text,
  activation_method text CHECK (activation_method IN ('owner_aal2', 'database_operator'))
);
INSERT INTO private.privileged_mfa_policy(singleton) VALUES (true);
REVOKE ALL ON private.privileged_mfa_policy FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.privileged_mfa_policy ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION api.privileged_mfa_allowed(p_strict boolean DEFAULT true)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
 SELECT auth.uid() IS NOT NULL AND (
   COALESCE(auth.jwt()->>'aal', '') = 'aal2'
   OR (p_strict IS FALSE AND EXISTS (
     SELECT 1 FROM private.privileged_mfa_policy WHERE singleton AND NOT enforced
   ))
 );
$$;
REVOKE ALL ON FUNCTION api.privileged_mfa_allowed(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION api.privileged_mfa_allowed(boolean) TO authenticated;

-- Activation is monotonic for application users. Recovery readiness is attested
-- out-of-band by the database operator after a second owner/factor recovery drill.
CREATE OR REPLACE FUNCTION private.assert_privileged_mfa_ready()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_count bigint; v_missing bigint;
BEGIN
 -- Serialize activation/attestation changes and reject a missing policy row.
 PERFORM 1 FROM private.privileged_mfa_policy WHERE singleton AND recovery_ready FOR UPDATE;
 IF NOT FOUND THEN
   RAISE EXCEPTION 'RECOVERY_NOT_READY' USING ERRCODE = '42501';
 END IF;
 WITH privileged_users AS (
   SELECT p.id AS user_id FROM public.app_user_profile p WHERE p.role::text IN ('owner', 'super_admin')
   UNION
   SELECT m.user_id FROM public.user_org_membership m
   JOIN public.user_org_admin_role a ON a.membership_id = m.id AND a.is_active
   JOIN public.ref_org_admin_role r ON r.id = a.role_id
   WHERE m.is_active AND r.rank >= 20
 )
 SELECT count(*), count(*) FILTER (WHERE NOT EXISTS (
   SELECT 1 FROM auth.mfa_factors f
   WHERE f.user_id = p.user_id AND f.factor_type::text = 'totp' AND f.status::text = 'verified'
 )) INTO v_count, v_missing FROM privileged_users p;
 IF v_count = 0 THEN
   RAISE EXCEPTION 'NO_PRIVILEGED_ACCOUNTS' USING ERRCODE = '42501';
 END IF;
 IF v_missing > 0 THEN
   RAISE EXCEPTION 'PRIVILEGED_TOTP_NOT_READY' USING ERRCODE = '42501';
 END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.assert_privileged_mfa_ready() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION api.activate_privileged_mfa()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
 IF auth.uid() IS NULL OR api.is_platform_owner() IS NOT TRUE OR api.privileged_mfa_allowed(true) IS NOT TRUE THEN
   RAISE EXCEPTION 'OWNER_AAL2_REQUIRED' USING ERRCODE = '42501';
 END IF;
 PERFORM private.assert_privileged_mfa_ready();
 UPDATE private.privileged_mfa_policy SET enforced = true,
   activated_at = COALESCE(activated_at, pg_catalog.clock_timestamp()),
   activated_by = COALESCE(activated_by, auth.uid()::text),
   activation_method = COALESCE(activation_method, 'owner_aal2') WHERE singleton;
END;
$$;
REVOKE ALL ON FUNCTION api.activate_privileged_mfa() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION api.activate_privileged_mfa() TO authenticated;

-- No new application authority: only the existing DB function owner can execute
-- this private INVOKER function. No grant to service_role or an application user.
-- Supports an installation with super_admin accounts and no platform owner.
CREATE OR REPLACE FUNCTION private.activate_privileged_mfa_by_operator()
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
 PERFORM private.assert_privileged_mfa_ready();
 UPDATE private.privileged_mfa_policy SET enforced = true,
   activated_at = COALESCE(activated_at, pg_catalog.clock_timestamp()),
   activated_by = COALESCE(activated_by, CURRENT_USER::text),
   activation_method = COALESCE(activation_method, 'database_operator') WHERE singleton;
END;
$$;
REVOKE ALL ON FUNCTION private.activate_privileged_mfa_by_operator() FROM PUBLIC, anon, authenticated, service_role;

-- Trigger guards reach direct writes AND SECURITY DEFINER user RPCs. Existing
-- rank, scope and anti-self guards remain responsible for authorization.
CREATE OR REPLACE FUNCTION private.guard_privileged_mfa_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
 -- Offline migrations/service operations have no end-user JWT. Application
 -- service-role mutations must be gated before calling Auth Admin or bypassing RLS.
 IF auth.uid() IS NOT NULL AND NOT api.privileged_mfa_allowed(false) THEN
   RAISE EXCEPTION 'MFA_REQUIRED' USING ERRCODE = '42501';
 END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_privileged_mfa_write() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER privileged_mfa_admin_role BEFORE INSERT OR UPDATE OR DELETE
 ON public.user_org_admin_role FOR EACH ROW EXECUTE FUNCTION private.guard_privileged_mfa_write();
CREATE TRIGGER privileged_mfa_membership BEFORE INSERT OR UPDATE OR DELETE
 ON public.user_org_membership FOR EACH ROW EXECUTE FUNCTION private.guard_privileged_mfa_write();
CREATE TRIGGER privileged_mfa_platform_role BEFORE UPDATE OF role
 ON public.app_user_profile FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role)
 EXECUTE FUNCTION private.guard_privileged_mfa_write();
CREATE TRIGGER privileged_mfa_platform_insert BEFORE INSERT
 ON public.app_user_profile FOR EACH ROW WHEN (NEW.role::text IN ('owner', 'super_admin'))
 EXECUTE FUNCTION private.guard_privileged_mfa_write();
COMMIT;
