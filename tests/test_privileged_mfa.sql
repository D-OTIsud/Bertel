-- Run only against the disposable fixture, after 20261209194228_privileged_mfa.sql.
-- Uses no real user, factor or key. Rolls all scenario changes back.
BEGIN;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
-- The full baseline has an auth.users FK and an automatic profile trigger.
-- The minimal fixture deliberately omits Auth tables; both paths stay synthetic.
DO $$ BEGIN
 IF to_regclass('auth.users') IS NOT NULL THEN
   INSERT INTO auth.users(id, email) VALUES
     ('00000000-0000-4000-8000-000000000001', 'mfa-fixture-owner@example.invalid'),
     ('00000000-0000-4000-8000-000000000002', 'mfa-fixture-other@example.invalid'),
     ('00000000-0000-4000-8000-000000000003', 'mfa-fixture-invitee@example.invalid'),
     ('00000000-0000-4000-8000-000000000004', 'mfa-fixture-ordinary@example.invalid');
 END IF;
END $$;
INSERT INTO public.app_user_profile(id, role)
 VALUES ('00000000-0000-4000-8000-000000000001', 'owner')
 ON CONFLICT (id) DO UPDATE SET role=EXCLUDED.role;
INSERT INTO public.app_user_profile(id,role)
 VALUES ('00000000-0000-4000-8000-000000000002','tourism_agent') ON CONFLICT(id) DO NOTHING;
SELECT set_config('request.jwt.claims', '{}', true);
DO $$ BEGIN
 IF api.privileged_mfa_allowed(false) OR api.privileged_mfa_allowed(true) THEN
   RAISE EXCEPTION 'anonymous admitted';
 END IF;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","aal":"aal1","role":"authenticated"}', true);
-- Accepting an invite/bootstrap of an ordinary account does not promote a role.
INSERT INTO public.app_user_profile(id, role)
 VALUES ('00000000-0000-4000-8000-000000000003', 'tourism_agent') ON CONFLICT (id) DO NOTHING;
UPDATE public.app_user_profile SET role='tourism_agent'
 WHERE id='00000000-0000-4000-8000-000000000003';
DO $$ BEGIN
 IF NOT api.privileged_mfa_allowed(false) OR api.privileged_mfa_allowed(true) THEN
   RAISE EXCEPTION 'enrollment phase or strict AI guard broken';
 END IF;
 BEGIN
   PERFORM api.activate_privileged_mfa();
   RAISE EXCEPTION 'AAL1 owner activated enforcement';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000002","aal":"aal2","role":"authenticated"}', true);
DO $$ BEGIN
 BEGIN
   PERFORM api.activate_privileged_mfa();
   RAISE EXCEPTION 'non-owner activated enforcement';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","aal":"aal2","role":"authenticated"}', true);
DO $$ BEGIN
 BEGIN
   PERFORM api.activate_privileged_mfa();
   RAISE EXCEPTION 'unprepared recovery activated enforcement';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
UPDATE private.privileged_mfa_policy SET recovery_ready = true WHERE singleton;
INSERT INTO auth.mfa_factors(id, user_id, factor_type, status, created_at, updated_at)
 VALUES ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000001', 'totp', 'verified', now(), now());
SELECT api.activate_privileged_mfa();
DO $$ BEGIN
 IF NOT api.privileged_mfa_allowed(false) OR NOT api.privileged_mfa_allowed(true) THEN
   RAISE EXCEPTION 'AAL2 rejected';
 END IF;
 IF has_table_privilege('authenticated', 'private.privileged_mfa_policy', 'UPDATE')
 OR has_table_privilege('service_role', 'private.privileged_mfa_policy', 'UPDATE')
 OR has_function_privilege('anon', 'api.privileged_mfa_allowed(boolean)', 'EXECUTE') THEN
   RAISE EXCEPTION 'policy/bypass privileges leaked';
 END IF;
END $$;
-- Existing authorization is tested separately; this scenario isolates the MFA guard.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","aal":"aal1","role":"authenticated"}', true);
-- Ordinary invitee profile creation remains possible after enforcement at AAL1.
INSERT INTO public.app_user_profile(id, role)
 VALUES ('00000000-0000-4000-8000-000000000004', 'tourism_agent') ON CONFLICT (id) DO NOTHING;
UPDATE public.app_user_profile SET role='tourism_agent'
 WHERE id='00000000-0000-4000-8000-000000000004';
DO $$ BEGIN
 IF api.privileged_mfa_allowed(false) OR api.privileged_mfa_allowed(true) THEN
   RAISE EXCEPTION 'AAL1 accepted after activation';
 END IF;
 BEGIN
   UPDATE public.app_user_profile SET role='super_admin'
    WHERE id='00000000-0000-4000-8000-000000000002';
   RAISE EXCEPTION 'direct/RPC table role write bypassed MFA';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","aal":"aal2","role":"authenticated"}', true);
-- The historical role guard permits an owner to manage another account, never
-- its own profile. This positive AAL2 path keeps that independent guard intact.
UPDATE public.app_user_profile SET role='super_admin'
 WHERE id='00000000-0000-4000-8000-000000000002';
-- Prepare the ownerless scenario as an operator, without claiming that an
-- authenticated owner may change its own role through the profile table.
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.app_user_profile SET role='super_admin'
 WHERE id='00000000-0000-4000-8000-000000000001';
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","aal":"aal2","role":"authenticated"}', true);

-- No owner exists now. The existing super_admin cannot use the owner-only API.
DO $$ BEGIN
 BEGIN
   PERFORM api.activate_privileged_mfa();
   RAISE EXCEPTION 'super_admin was promoted implicitly to owner';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 IF has_function_privilege('authenticated', 'private.activate_privileged_mfa_by_operator()', 'EXECUTE')
 OR has_function_privilege('service_role', 'private.activate_privileged_mfa_by_operator()', 'EXECUTE')
 OR has_function_privilege('anon', 'private.activate_privileged_mfa_by_operator()', 'EXECUTE')
 OR has_function_privilege('authenticated', 'private.assert_privileged_mfa_ready()', 'EXECUTE') THEN
   RAISE EXCEPTION 'operator authority leaked to application role';
 END IF;
END $$;

-- Reset only this rolled-back fixture; activation functions never disable MFA.
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE private.privileged_mfa_policy SET enforced=false, recovery_ready=false,
 activated_at=null, activated_by=null, activation_method=null WHERE singleton;
DO $$ BEGIN
 BEGIN
   PERFORM private.activate_privileged_mfa_by_operator();
   RAISE EXCEPTION 'operator bypassed recovery attestation';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
UPDATE private.privileged_mfa_policy SET recovery_ready=true WHERE singleton;
UPDATE auth.mfa_factors SET status='unverified'
 WHERE id='00000000-0000-4000-8000-000000000101';
DO $$ BEGIN
 BEGIN
   PERFORM private.activate_privileged_mfa_by_operator();
   RAISE EXCEPTION 'unverified TOTP admitted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 IF EXISTS (SELECT 1 FROM private.privileged_mfa_policy WHERE enforced OR activated_at IS NOT NULL) THEN
   RAISE EXCEPTION 'failed activation modified policy';
 END IF;
END $$;
UPDATE auth.mfa_factors SET status='verified'
 WHERE id='00000000-0000-4000-8000-000000000101';
-- Every privileged account must be prepared; ordinary accounts need no factor.
INSERT INTO public.app_user_profile(id, role)
 VALUES ('00000000-0000-4000-8000-000000000002', 'super_admin')
 ON CONFLICT (id) DO UPDATE SET role=EXCLUDED.role;
DO $$ BEGIN
 BEGIN
   PERFORM private.activate_privileged_mfa_by_operator();
   RAISE EXCEPTION 'a second unprepared privileged account was ignored';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
INSERT INTO auth.mfa_factors(id, user_id, factor_type, status, created_at, updated_at)
 VALUES ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000002', 'totp', 'verified', now(), now());
SELECT private.activate_privileged_mfa_by_operator();
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM private.privileged_mfa_policy
   WHERE enforced AND recovery_ready AND activated_at IS NOT NULL
     AND activated_by = CURRENT_USER::text AND activation_method = 'database_operator') THEN
   RAISE EXCEPTION 'operator activation/audit missing';
 END IF;
 IF EXISTS (SELECT 1 FROM public.app_user_profile WHERE role::text='owner') THEN
   RAISE EXCEPTION 'operator activation changed application governance';
 END IF;
END $$;
CREATE TEMP TABLE mfa_activation_snapshot ON COMMIT DROP AS
 SELECT activated_at, activated_by, activation_method FROM private.privileged_mfa_policy;
SELECT private.activate_privileged_mfa_by_operator();
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM private.privileged_mfa_policy p, mfa_activation_snapshot s
   WHERE (p.activated_at, p.activated_by, p.activation_method)
     IS DISTINCT FROM (s.activated_at, s.activated_by, s.activation_method)) THEN
   RAISE EXCEPTION 'repeated activation rewrote activation audit';
 END IF;
END $$;
ROLLBACK;
