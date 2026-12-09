-- Phase 1 installs enrollment and guards without locking the existing owner out.
-- AI always passes p_strict=true and cannot use the enrollment grace period.
BEGIN;
CREATE SCHEMA IF NOT EXISTS private;
CREATE TABLE private.privileged_mfa_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enforced boolean NOT NULL DEFAULT false,
  recovery_ready boolean NOT NULL DEFAULT false
);
INSERT INTO private.privileged_mfa_policy(singleton) VALUES (true);
REVOKE ALL ON private.privileged_mfa_policy FROM PUBLIC, anon, authenticated;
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
CREATE OR REPLACE FUNCTION api.activate_privileged_mfa()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
 IF auth.uid() IS NULL OR api.is_platform_owner() IS NOT TRUE OR api.privileged_mfa_allowed(true) IS NOT TRUE THEN
   RAISE EXCEPTION 'OWNER_AAL2_REQUIRED' USING ERRCODE = '42501';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM private.privileged_mfa_policy WHERE singleton AND recovery_ready) THEN
   RAISE EXCEPTION 'RECOVERY_NOT_READY' USING ERRCODE = '42501';
 END IF;
 UPDATE private.privileged_mfa_policy SET enforced = true WHERE singleton;
END;
$$;
REVOKE ALL ON FUNCTION api.activate_privileged_mfa() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION api.activate_privileged_mfa() TO authenticated;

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
