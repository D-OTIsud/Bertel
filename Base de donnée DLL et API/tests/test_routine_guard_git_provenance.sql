-- Unreleased source evidence must narrow, never replace, declaration checks.
-- All routines and evidence below are synthetic and disappear on ROLLBACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL search_path = pg_catalog, public;

CREATE FUNCTION pg_temp.provenance_fixture(p_name text, p_value integer, p_volatility text DEFAULT 'IMMUTABLE')
RETURNS text LANGUAGE sql AS $fn$
  SELECT format(
    'CREATE OR REPLACE FUNCTION api.%I() RETURNS integer LANGUAGE sql %s AS %L',
    p_name, p_volatility, 'SELECT ' || p_value::text
  )
$fn$;

CREATE FUNCTION pg_temp.candidate_fingerprint(p_identity text, p_ddl text)
RETURNS TABLE (definition_hash text, body_hash text, definition_text text)
LANGUAGE plpgsql AS $fn$
BEGIN
  ASSERT to_regprocedure(p_identity) IS NULL, 'Candidate compiler requires a vacant synthetic identity';
  BEGIN
    EXECUTE p_ddl;
    SELECT definition_sha256, body_sha256, definition INTO STRICT definition_hash, body_hash, definition_text
      FROM routine_guard.fingerprint_oid(to_regprocedure(p_identity)::oid);
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  ASSERT to_regprocedure(p_identity) IS NULL, 'Compilation must leave neither a routine nor observed history';
  ASSERT NOT EXISTS (SELECT 1 FROM routine_guard.history WHERE identity = p_identity);
  RETURN NEXT;
END
$fn$;

CREATE FUNCTION pg_temp.expect_provenance_rejection(
  p_identity text, p_expected text, p_target text, p_ddl text, p_reason text,
  p_declare boolean DEFAULT true, p_target_identity text DEFAULT NULL, p_drop_ddl text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  BEGIN
    IF p_declare THEN
      PERFORM routine_guard.declare_change(p_identity, p_expected, p_target, 'replace', p_target_identity);
    END IF;
    IF p_drop_ddl IS NOT NULL THEN EXECUTE p_drop_ddl; END IF;
    EXECUTE p_ddl;
    SET CONSTRAINTS ALL IMMEDIATE;
  EXCEPTION WHEN SQLSTATE '55000' THEN
    IF position(p_reason IN SQLERRM) = 0 THEN RAISE; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Routine guard accepted an invalid Git-source transition for %', p_identity;
END
$fn$;

DO $test$
DECLARE
  git_ref constant text := 'git-blob:0123456789abcdef0123456789abcdef01234567';
  witness constant text := 'synthetic review: canonical migration absent and candidate never installed';
  routine_name text;
  ddl text;
  pin record;
  prior text;
  current_hash text;
BEGIN
  routine_name := 'api.zz_guard_git_first()';
  ddl := pg_temp.provenance_fixture('zz_guard_git_first', 11);
  SELECT * INTO STRICT pin FROM pg_temp.candidate_fingerprint(routine_name, ddl);
  INSERT INTO routine_guard.legacy_body_history VALUES (routine_name, pin.body_hash, git_ref);

  -- Merely being in Git never qualifies a body. The existing declaration is
  -- still mandatory even once exact, independently captured evidence exists.
  PERFORM pg_temp.expect_provenance_rejection(routine_name, NULL, pin.definition_hash, ddl,
    'routine_guard_specific_rollback_required');
  INSERT INTO routine_guard.unreleased_source
    (identity, body_sha256, git_provenance, expected_sha256, target_sha256, deployment_evidence)
  VALUES (routine_name, pin.body_hash, git_ref, NULL, pin.definition_hash, witness);
  BEGIN
    INSERT INTO routine_guard.unreleased_source
      (identity, body_sha256, git_provenance, expected_sha256, target_sha256, deployment_evidence)
    VALUES (routine_name, pin.body_hash, git_ref, repeat('f',64), pin.definition_hash, 'conflicting synthetic claim');
    RAISE EXCEPTION 'One body accepted two contradictory release witnesses';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  PERFORM pg_temp.expect_provenance_rejection(routine_name, NULL, pin.definition_hash, ddl,
    'routine_guard_recreation_declaration_required', false);
  PERFORM pg_temp.expect_provenance_rejection(routine_name, repeat('f',64), pin.definition_hash, ddl,
    'routine_guard_stale_predecessor');
  PERFORM pg_temp.expect_provenance_rejection(routine_name, NULL, repeat('f',64), ddl,
    'routine_guard_specific_rollback_required');
  PERFORM pg_temp.expect_provenance_rejection(routine_name, NULL, pin.definition_hash,
    replace(ddl, 'IMMUTABLE', 'STABLE'), 'routine_guard_specific_rollback_required');

  PERFORM routine_guard.declare_change(routine_name, NULL, pin.definition_hash, 'replace');
  EXECUTE ddl;
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT api.zz_guard_git_first() = 11;
  ASSERT (SELECT definition_sha256 FROM routine_guard.current_fingerprint(routine_name)) = pin.definition_hash;

  routine_name := 'api.zz_guard_git_same_identity()';
  ddl := pg_temp.provenance_fixture('zz_guard_git_same_identity', 22);
  SELECT * INTO STRICT pin FROM pg_temp.candidate_fingerprint(routine_name, ddl);
  EXECUTE pg_temp.provenance_fixture('zz_guard_git_same_identity', 21);
  SELECT definition_sha256 INTO STRICT prior FROM routine_guard.current_fingerprint(routine_name);
  INSERT INTO routine_guard.legacy_body_history VALUES (routine_name, pin.body_hash, git_ref);
  INSERT INTO routine_guard.unreleased_source
    (identity, body_sha256, git_provenance, expected_sha256, target_sha256, deployment_evidence)
  VALUES (routine_name, pin.body_hash, git_ref, prior, pin.definition_hash, witness);
  PERFORM pg_temp.expect_provenance_rejection(routine_name, NULL, pin.definition_hash, ddl,
    'routine_guard_stale_predecessor');
  PERFORM pg_temp.expect_provenance_rejection(routine_name, prior, pin.definition_hash, ddl,
    'routine_guard_declaration_required', false);
  PERFORM routine_guard.declare_change(routine_name, prior, pin.definition_hash, 'replace');
  EXECUTE ddl;
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT api.zz_guard_git_same_identity() = 22;

  -- The primary legacy origin is a catalog observation. Even an operator adding
  -- contradictory Git metadata cannot make this exact observed catalog body new.
  routine_name := 'api.zz_guard_catalog_conflict()';
  ddl := pg_temp.provenance_fixture('zz_guard_catalog_conflict', 31);
  SELECT * INTO STRICT pin FROM pg_temp.candidate_fingerprint(routine_name, ddl);
  INSERT INTO routine_guard.legacy_body_history VALUES (routine_name, pin.body_hash, 'catalog:2026-01-01');
  BEGIN
    INSERT INTO routine_guard.unreleased_source
      (identity, body_sha256, git_provenance, expected_sha256, target_sha256, deployment_evidence)
    VALUES (routine_name, pin.body_hash, git_ref, NULL, pin.definition_hash, witness);
  EXCEPTION WHEN foreign_key_violation OR check_violation THEN NULL;
  END;
  PERFORM pg_temp.expect_provenance_rejection(routine_name, NULL, pin.definition_hash, ddl,
    'routine_guard_specific_rollback_required');

  -- The original rollback-only body must remain historical despite exact Git
  -- claims, even on a routine with a valid future-edit witness for that body.
  routine_name := 'api.zz_guard_observed_conflict()';
  ddl := pg_temp.provenance_fixture('zz_guard_observed_conflict', 41);
  SELECT * INTO STRICT pin FROM pg_temp.candidate_fingerprint(routine_name, ddl);
  EXECUTE pg_temp.provenance_fixture('zz_guard_observed_conflict', 42);
  SELECT definition_sha256 INTO STRICT current_hash FROM routine_guard.current_fingerprint(routine_name);
  -- Restore a synthetic prior observation into the current fixture lineage. A
  -- real earlier replacement would leave the same row, but also consume the
  -- transaction's unique change plan before this attempted replacement.
  INSERT INTO routine_guard.history (lineage, identity, definition_sha256, body_sha256, definition)
  SELECT lineage, routine_name, pin.definition_hash, pin.body_hash, pin.definition_text
  FROM routine_guard.registry WHERE identity = routine_name AND routine_oid IS NOT NULL;
  INSERT INTO routine_guard.legacy_body_history VALUES (routine_name, pin.body_hash, git_ref);
  INSERT INTO routine_guard.unreleased_source
    (identity, body_sha256, git_provenance, expected_sha256, target_sha256, deployment_evidence)
  VALUES (routine_name, pin.body_hash, git_ref, current_hash, pin.definition_hash, witness);
  PERFORM pg_temp.expect_provenance_rejection(routine_name, current_hash, pin.definition_hash, ddl,
    'routine_guard_specific_rollback_required');
  ASSERT api.zz_guard_observed_conflict() = 42;
END
$test$;

DO $test$
DECLARE
  git_ref constant text := 'git-blob:0123456789abcdef0123456789abcdef01234567';
  witness constant text := 'synthetic exact source evidence cannot erase a previous identity';
  routine_name constant text := 'api.zz_guard_drop_tombstone()';
  ddl constant text := pg_temp.provenance_fixture('zz_guard_drop_tombstone', 52);
  pin record;
  prior text;
BEGIN
  SELECT * INTO STRICT pin FROM pg_temp.candidate_fingerprint(routine_name, ddl);
  EXECUTE pg_temp.provenance_fixture('zz_guard_drop_tombstone', 51);
  SELECT definition_sha256 INTO STRICT prior FROM routine_guard.current_fingerprint(routine_name);
  -- The compound transaction models replacing a live identity by DROP/CREATE;
  -- a Git witness cannot turn that two-step lineage change into a new install.
  INSERT INTO routine_guard.legacy_body_history VALUES (routine_name, pin.body_hash, git_ref);
  INSERT INTO routine_guard.unreleased_source
    (identity, body_sha256, git_provenance, expected_sha256, target_sha256, deployment_evidence)
  VALUES (routine_name, pin.body_hash, git_ref, prior, pin.definition_hash, witness);
  PERFORM pg_temp.expect_provenance_rejection(routine_name, prior, pin.definition_hash, ddl,
    'routine_guard_specific_rollback_required', true, NULL, 'DROP FUNCTION api.zz_guard_drop_tombstone()');
  ASSERT api.zz_guard_drop_tombstone() = 51;
END
$test$;

DO $test$
DECLARE
  git_ref constant text := 'git-blob:0123456789abcdef0123456789abcdef01234567';
  routine_name constant text := 'api.zz_guard_preexisting_tombstone()';
  ddl constant text := pg_temp.provenance_fixture('zz_guard_preexisting_tombstone', 54);
  pin record;
  dropped record;
BEGIN
  SELECT * INTO STRICT pin FROM pg_temp.candidate_fingerprint(routine_name, ddl);
  SELECT * INTO STRICT dropped FROM pg_temp.candidate_fingerprint(
    routine_name, pg_temp.provenance_fixture('zz_guard_preexisting_tombstone', 53));
  -- Model a prior committed DROP; use a different body to ensure the tombstone
  -- alone prevents treating the presently vacant identity as a first install.
  INSERT INTO routine_guard.registry (identity, definition_sha256, body_sha256, definition)
  VALUES (routine_name, dropped.definition_hash, dropped.body_hash, dropped.definition_text);
  INSERT INTO routine_guard.legacy_body_history VALUES (routine_name, pin.body_hash, git_ref);
  INSERT INTO routine_guard.unreleased_source
    (identity, body_sha256, git_provenance, expected_sha256, target_sha256, deployment_evidence)
  VALUES (routine_name, pin.body_hash, git_ref, NULL, pin.definition_hash, 'synthetic vacant identity with historical tombstone');
  PERFORM pg_temp.expect_provenance_rejection(routine_name, NULL, pin.definition_hash, ddl,
    'routine_guard_specific_rollback_required');
  ASSERT to_regprocedure(routine_name) IS NULL;
END
$test$;

DO $test$
DECLARE
  git_ref constant text := 'git-blob:0123456789abcdef0123456789abcdef01234567';
  source_name constant text := 'api.zz_guard_moved_from()';
  target_name constant text := 'api.zz_guard_moved_to()';
  ddl constant text := pg_temp.provenance_fixture('zz_guard_moved_to', 62);
  pin record;
  prior text;
BEGIN
  SELECT * INTO STRICT pin FROM pg_temp.candidate_fingerprint(target_name, ddl);
  EXECUTE pg_temp.provenance_fixture('zz_guard_moved_from', 61);
  SELECT definition_sha256 INTO STRICT prior FROM routine_guard.current_fingerprint(source_name);
  INSERT INTO routine_guard.legacy_body_history VALUES (target_name, pin.body_hash, git_ref);
  INSERT INTO routine_guard.unreleased_source
    (identity, body_sha256, git_provenance, expected_sha256, target_sha256, deployment_evidence)
  VALUES (target_name, pin.body_hash, git_ref, prior, pin.definition_hash, 'synthetic wrong source identity');
  PERFORM pg_temp.expect_provenance_rejection(source_name, prior, pin.definition_hash, ddl,
    'routine_guard_specific_rollback_required', true, target_name, 'DROP FUNCTION api.zz_guard_moved_from()');
  ASSERT api.zz_guard_moved_from() = 61 AND to_regprocedure(target_name) IS NULL;
END
$test$;

DO $permissions$
DECLARE client_role text;
BEGIN
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'routine_guard.unreleased_source'::regclass);
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    ASSERT NOT has_table_privilege(client_role, 'routine_guard.unreleased_source', 'SELECT')
      AND NOT has_table_privilege(client_role, 'routine_guard.unreleased_source', 'INSERT')
      AND NOT has_table_privilege(client_role, 'routine_guard.unreleased_source', 'UPDATE')
      AND NOT has_table_privilege(client_role, 'routine_guard.unreleased_source', 'DELETE');
  END LOOP;
END
$permissions$;

ROLLBACK;
