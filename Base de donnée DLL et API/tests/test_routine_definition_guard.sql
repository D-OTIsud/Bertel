-- Real DDL on new fixture identities only. All objects and ledger rows roll back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL search_path = pg_catalog, public;

-- A deliberately invalid statement or a failed assertion must never count as a
-- guard rejection. Unrecognized errors escape from this helper.
CREATE FUNCTION pg_temp.expect_guard_rejection(command text, expected_state text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE state text;
BEGIN
  BEGIN
    EXECUTE command;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE;
    IF state = expected_state THEN RETURN; END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'Routine guard allowed unexpected DDL: %', command;
END
$$;

-- The guard keys identities by schema, name and argument types. A different
-- overload can be created while its namesake has a pending replacement.
DO $test$
DECLARE
  routine_name constant text := 'api.zz_definition_guard_fixture(integer)';
  create_v1 constant text := $ddl$CREATE OR REPLACE FUNCTION api.zz_definition_guard_fixture(integer)
    RETURNS integer LANGUAGE sql IMMUTABLE AS 'SELECT $1 + 1'$ddl$;
  create_v2 constant text := $ddl$CREATE OR REPLACE FUNCTION api.zz_definition_guard_fixture(integer)
    RETURNS integer LANGUAGE sql IMMUTABLE AS 'SELECT $1 + 2'$ddl$;
  drop_routine constant text := 'DROP FUNCTION api.zz_definition_guard_fixture(integer)';
  v1 text;
  v2 text;
BEGIN
  ASSERT to_regprocedure(routine_name) IS NULL, 'Fixture name already occupied';
  -- Model the build database that produces the candidate fingerprint. Roll back
  -- the candidate completely before creating the release's starting version.
  BEGIN
    EXECUTE create_v2;
    SELECT definition_sha256 INTO STRICT v2 FROM routine_guard.current_fingerprint(routine_name);
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  ASSERT v2 IS NOT NULL AND to_regprocedure(routine_name) IS NULL;

  EXECUTE create_v1;
  SELECT definition_sha256 INTO STRICT v1 FROM routine_guard.current_fingerprint(routine_name);
  ASSERT v1 IS NOT NULL AND v1 <> v2;
  PERFORM pg_temp.expect_guard_rejection(create_v2, '55000');
  ASSERT api.zz_definition_guard_fixture(7) = 8, 'Rejected replacement changed the live function';
  PERFORM pg_temp.expect_guard_rejection(drop_routine, '55000');
  PERFORM pg_temp.expect_guard_rejection(
    format('SELECT routine_guard.declare_change(%L,%L,%L,%L)',routine_name,v2,v1,'replace'), '55000');

  BEGIN
    -- A reviewed idempotent replacement is valid. Once its final target was
    -- checked, the same declaration cannot authorize further routine changes.
    PERFORM routine_guard.declare_change(routine_name,v1,v1,'replace');
    EXECUTE create_v1;
    SET CONSTRAINTS ALL IMMEDIATE;
    PERFORM pg_temp.expect_guard_rejection(create_v2,'55000');
    ASSERT api.zz_definition_guard_fixture(7) = 8;
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;

  -- A declared change that never executes must fail its commit-time check.
  BEGIN
    PERFORM routine_guard.declare_change(routine_name,v1,v2,'replace');
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'A declared change was allowed to finish without applying its target';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;

  BEGIN
    PERFORM routine_guard.declare_change(routine_name,v1,v2,'replace');
    EXECUTE replace(create_v2,'$1 + 2','$1 + 3');
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'A different routine body was accepted for the approved target';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  ASSERT api.zz_definition_guard_fixture(7) = 8;

  -- A successful drop must remove exactly this overload. Roll back this branch
  -- before continuing to exercise replacement of the same original routine.
  BEGIN
    PERFORM routine_guard.declare_change(routine_name,v1,NULL,'drop');
    EXECUTE drop_routine;
    SET CONSTRAINTS ALL IMMEDIATE;
    ASSERT to_regprocedure(routine_name) IS NULL;
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  ASSERT api.zz_definition_guard_fixture(7) = 8;

  -- Migrations sometimes drop and recreate instead of CREATE OR REPLACE. The
  -- completed transaction must still match the approved definition.
  BEGIN
    PERFORM routine_guard.declare_change(routine_name,v1,v2,'replace');
    EXECUTE drop_routine;
    EXECUTE create_v2;
    SET CONSTRAINTS ALL IMMEDIATE;
    ASSERT api.zz_definition_guard_fixture(7) = 9;
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;

  PERFORM routine_guard.declare_change(routine_name,v1,v2,'replace');
  EXECUTE $ddl$CREATE FUNCTION api.zz_definition_guard_fixture(text)
    RETURNS text LANGUAGE sql IMMUTABLE AS 'SELECT $1'$ddl$;
  EXECUTE create_v2;
  ASSERT api.zz_definition_guard_fixture(7) = 9 AND api.zz_definition_guard_fixture('overload'::text) = 'overload';
  ASSERT (SELECT definition_sha256 FROM routine_guard.current_fingerprint(routine_name)) = v2;
  SET CONSTRAINTS ALL IMMEDIATE;
END
$test$;

-- PostgreSQL records a column dependency for this parsed SQL function. Removing
-- that column would remove the function even though the migration names only a
-- table. Adding and dropping an unrelated column should succeed.
CREATE TABLE public.zz_definition_guard_dependency(facet integer, retained integer);
CREATE FUNCTION api.zz_definition_guard_dependency() RETURNS integer LANGUAGE sql
RETURN (SELECT facet FROM public.zz_definition_guard_dependency LIMIT 1);
ALTER TABLE public.zz_definition_guard_dependency ADD COLUMN unrelated integer;
ALTER TABLE public.zz_definition_guard_dependency DROP COLUMN unrelated;
SELECT pg_temp.expect_guard_rejection(
  'ALTER TABLE public.zz_definition_guard_dependency DROP COLUMN facet CASCADE','55000');
DO $dependency$
BEGIN
  ASSERT EXISTS (SELECT 1 FROM pg_depend
    WHERE classid='pg_proc'::regclass AND objid='api.zz_definition_guard_dependency()'::regprocedure
      AND refclassid='pg_class'::regclass AND refobjid='public.zz_definition_guard_dependency'::regclass
      AND refobjsubid=1), 'Column dependency did not survive the rejected DROP';
END
$dependency$;

CREATE PROCEDURE api.zz_definition_guard_procedure()
LANGUAGE plpgsql AS $$BEGIN NULL; END$$;
CREATE AGGREGATE api.zz_definition_guard_sum(integer) (
  SFUNC=pg_catalog.int4pl, STYPE=integer, INITCOND='0'
);
SELECT pg_temp.expect_guard_rejection('DROP PROCEDURE api.zz_definition_guard_procedure()','55000');
SELECT pg_temp.expect_guard_rejection('DROP AGGREGATE api.zz_definition_guard_sum(integer)','55000');
DO $aggregate$
BEGIN
  ASSERT (SELECT api.zz_definition_guard_sum(n) FROM generate_series(1,3) n)=6;
END
$aggregate$;

-- A SQL-standard RETURN body lives in pg_proc.prosqlbody. Changing volatility
-- changes its full fingerprint while leaving the older implementation intact.
DO $history$
DECLARE
  identity_name constant text := 'api.zz_definition_guard_standard(integer)';
  older constant text := $ddl$CREATE OR REPLACE FUNCTION api.zz_definition_guard_standard(i integer)
    RETURNS integer LANGUAGE sql IMMUTABLE RETURN i+1$ddl$;
  edited_attribute text := replace(older,'IMMUTABLE','STABLE');
  original_body text;
  target_body text;
  current_body text;
  target_hash text;
  current_hash text;
BEGIN
  BEGIN
    EXECUTE older;
    SELECT body_sha256 INTO STRICT original_body FROM routine_guard.current_fingerprint(identity_name);
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    EXECUTE edited_attribute;
    SELECT definition_sha256,body_sha256 INTO STRICT target_hash,target_body
      FROM routine_guard.current_fingerprint(identity_name);
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  EXECUTE replace(older,'RETURN i+1','RETURN i+2');
  SELECT definition_sha256,body_sha256 INTO STRICT current_hash,current_body
    FROM routine_guard.current_fingerprint(identity_name);
  ASSERT current_body <> original_body AND target_body = original_body,
    'Standard SQL body hashes must track code independently of volatility';
  INSERT INTO routine_guard.legacy_body_history(identity,body_sha256,provenance)
    VALUES (identity_name,original_body,'synthetic earlier release, rollback-only test');

  BEGIN
    PERFORM routine_guard.declare_change(identity_name,current_hash,target_hash,'replace');
    EXECUTE edited_attribute;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'A historical SQL body was accepted with a different volatility';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  ASSERT api.zz_definition_guard_standard(7) = 9;
  PERFORM routine_guard.declare_change(identity_name,current_hash,target_hash,'rollback',NULL,
    'Test requests restoration of version 1 for the synthetic SQL function');
  EXECUTE edited_attribute;
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT api.zz_definition_guard_standard(7) = 8;
END
$history$;

-- Only a deployment role may approve routine changes. Application roles must
-- retain their ordinary runtime access while the permission check is in place.
DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    ASSERT NOT (has_schema_privilege(role_name,'routine_guard','USAGE') AND
      has_function_privilege(role_name,
        'routine_guard.declare_change(text,text,text,text,text,text)','EXECUTE')),
      format('%s may authorize routine changes',role_name);
  END LOOP;
END
$roles$;

ROLLBACK;
