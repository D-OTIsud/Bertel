-- Fresh-install bootstrap only; never apply this file to an existing deployment.
-- Restores the historical generic SMTP table and its real ORG guard, absent from
-- the older canonical manifest. Metadata only: no configuration rows, defaults,
-- credentials, destination values, sender RPCs or additional application access.
BEGIN;
CREATE TABLE public.org_smtp_settings (
 org_object_id text NOT NULL PRIMARY KEY REFERENCES public.object(id) ON DELETE CASCADE,
 host text NOT NULL,
 port integer NOT NULL,
 secure boolean NOT NULL,
 from_email text NOT NULL,
 from_name text,
 username text,
 password_secret_id uuid,
 is_enabled boolean NOT NULL,
 last_test_at timestamptz,
 last_test_ok boolean,
 last_test_error text,
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
ALTER TABLE public.org_smtp_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.org_smtp_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.org_smtp_settings TO service_role;
CREATE OR REPLACE FUNCTION api.check_org_smtp_org_type()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'api', 'auth'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM object WHERE id = NEW.org_object_id AND object_type = 'ORG') THEN
    RAISE EXCEPTION 'org_smtp_settings.org_object_id doit pointer vers un objet ORG (reçu : %)', NEW.org_object_id;
  END IF;
  RETURN NEW;
END; $function$;
REVOKE ALL ON FUNCTION api.check_org_smtp_org_type() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.check_org_smtp_org_type() TO service_role;
CREATE TRIGGER trg_check_org_smtp_org_type BEFORE INSERT OR UPDATE ON public.org_smtp_settings
 FOR EACH ROW EXECUTE FUNCTION api.check_org_smtp_org_type();
COMMIT;
