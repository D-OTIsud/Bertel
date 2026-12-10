-- The scorer can be staged before its Explorer dependency, but cannot activate.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $stage$
DECLARE reviewed text;
BEGIN
 ASSERT api.get_visitor_completion_model()->>'model_version'='visitor-completion-v3';
 ASSERT NOT EXISTS(SELECT 1 FROM internal.visitor_completion_activation_v4);
 ASSERT to_regprocedure('api.get_filtered_object_ids_v4(jsonb,public.object_type[],public.object_status[],text)') IS NULL,
   'Run the stage witness before the additive Explorer migration';
 reviewed:=internal.visitor_completion_archive_sha256_v4();
 BEGIN
   PERFORM internal.activate_visitor_completion_v4(reviewed,'synthetic-incomplete-v4-stage');
   RAISE EXCEPTION 'A partial v4 installation unexpectedly activated';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN
   ASSERT SQLERRM='Completion v4 activation requires the complete reviewed Explorer facade migration';
 END;
 ASSERT NOT EXISTS(SELECT 1 FROM internal.visitor_completion_activation_v4);
 ASSERT internal.visitor_completion_archive_sha256_v4()=reviewed;
END $stage$;
ROLLBACK;
