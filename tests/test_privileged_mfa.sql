-- Run only against the disposable fixture, after 20261209020100_privileged_mfa.sql.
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
SELECT api.activate_privileged_mfa();
DO $$ BEGIN
 IF NOT api.privileged_mfa_allowed(false) OR NOT api.privileged_mfa_allowed(true) THEN
   RAISE EXCEPTION 'AAL2 rejected';
 END IF;
 IF has_table_privilege('authenticated', 'private.privileged_mfa_policy', 'UPDATE')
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
   UPDATE public.app_user_profile SET role='super_admin' WHERE id=auth.uid();
   RAISE EXCEPTION 'direct/RPC table role write bypassed MFA';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","aal":"aal2","role":"authenticated"}', true);
UPDATE public.app_user_profile SET role='super_admin' WHERE id=auth.uid();
ROLLBACK;
