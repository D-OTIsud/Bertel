-- Install LAST, after the application's bootstrap and its historical migrations.
-- Existing targets: install as a separate reviewed release, then seed reviewed
-- pre-install history before permitting deployments. No application data changes.
-- Supabase postgres may create event triggers through Supautils. Plain PostgreSQL
-- requires a superuser. Platform/extension-owned routines are not enrolled.
--
-- Contract (all in ONE transaction):
--   SELECT * FROM routine_guard.current_fingerprint('api.example(text)');
--   SELECT routine_guard.declare_change(identity, live_definition_sha256,
--     reviewed_target_definition_sha256, 'replace');
--   <reviewed DDL>; COMMIT;
-- Rename/signature/schema changes supply p_target_identity. DROP uses operation
-- 'drop' and NULL target. DROP/recreate uses one 'replace' plan and a final target.
-- One plan per source/target identity per transaction; no undeclared intermediate
-- commits. Previously observed versions require operation 'rollback', exact target
-- and a nonempty reference to the user's specific historical-version request.
-- The database records this reference; it cannot authenticate chat-level consent.
--
-- SHA256 canon: UTF8 bytes, remove CR characters, retain all other whitespace.
-- definition = pg_get_functiondef(oid), body = pg_proc.prosrc. Helpers run with
-- search_path=pg_catalog, so identity is schema-qualified oid::regprocedure::text
-- (type-only arguments, including overloads). ACL/owner are intentionally separate:
-- routine grants remain ordinary DDL and cannot look like historical body replay.
-- Aggregates use an explicit portable pg_aggregate document, not pg_get_functiondef.
-- Their body digest covers that aggregate document alone. SQL-standard parsed
-- bodies (prosqlbody, whose prosrc is empty) use the rendered BEGIN ATOMIC/RETURN
-- tail as their body text. Legacy AS-body seed canon remains normalized prosrc.
-- History is observational, not semantic: unseen pre-install bodies need the
-- legacy_body_history seed and deployments still require review/rebase on live.
--
-- Administrative removal, only as a separately reviewed guard rollback:
--   DROP EVENT TRIGGER bertel_routine_guard_start;
--   DROP EVENT TRIGGER bertel_routine_guard_end;
--   DROP EVENT TRIGGER bertel_routine_guard_drop;
--   DROP SCHEMA routine_guard CASCADE;
-- Export registry/history first. Do not remove the guard to deploy application
-- rollback code: use a precise 'rollback' declaration. No bypass GUC exists.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE SCHEMA routine_guard AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA routine_guard FROM PUBLIC;

CREATE TABLE routine_guard.managed_schemas (name text PRIMARY KEY);
INSERT INTO routine_guard.managed_schemas(name) VALUES
  ('api'),('internal'),('public'),('private'),('staging'),('thesaurus'),
  ('audit'),('crm'),('ref'),('storage_reservation_api'),('storage_reservation_private');

CREATE FUNCTION routine_guard.managed_namespace(p_namespace oid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $fn$
  SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.oid=p_namespace
    AND (EXISTS (SELECT 1 FROM routine_guard.managed_schemas s WHERE s.name=n.nspname)
      OR (pg_catalog.pg_get_userbyid(n.nspowner)='postgres'
        AND n.nspname !~ '^(pg_|supabase_|graphql)'
        AND n.nspname NOT IN ('information_schema','auth','storage','realtime',
          'extensions','net','vault','cron','pgsodium','pgsodium_masks','pgtle','pgbouncer')
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
          WHERE d.classid='pg_catalog.pg_namespace'::regclass
            AND d.objid=n.oid AND d.deptype='e'))))
$fn$;

CREATE TABLE routine_guard.registry (
  lineage bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  routine_oid oid UNIQUE,
  identity text NOT NULL,
  definition_sha256 text NOT NULL,
  body_sha256 text NOT NULL,
  definition text NOT NULL,
  last_plan bigint
);
CREATE UNIQUE INDEX registry_active_identity ON routine_guard.registry(identity)
  WHERE routine_oid IS NOT NULL;
CREATE INDEX registry_identity_history ON routine_guard.registry(identity, lineage DESC);

CREATE TABLE routine_guard.history (
  lineage bigint NOT NULL REFERENCES routine_guard.registry(lineage),
  identity text NOT NULL,
  definition_sha256 text NOT NULL,
  body_sha256 text NOT NULL,
  definition text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(lineage, identity, definition_sha256)
);
CREATE INDEX history_identity_definition ON routine_guard.history(identity, definition_sha256);
CREATE INDEX history_identity_body ON routine_guard.history(identity, body_sha256);

-- Seed only from reviewed, provenance-labelled, exact historical prosrc captures.
CREATE TABLE routine_guard.legacy_body_history (
  identity text NOT NULL,
  body_sha256 text NOT NULL CHECK (body_sha256 ~ '^[0-9a-f]{64}$'),
  provenance text NOT NULL CHECK (btrim(provenance) <> ''),
  PRIMARY KEY(identity, body_sha256)
);

CREATE TABLE routine_guard.change_plan (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id xid8 NOT NULL,
  identity text NOT NULL,
  original_oid oid,
  original_body_sha256 text,
  expected_sha256 text,
  target_sha256 text,
  target_identity text,
  operation text NOT NULL CHECK (operation IN ('replace','drop','rollback')),
  rollback_request text,
  touched boolean NOT NULL DEFAULT false,
  completed boolean NOT NULL DEFAULT false,
  declared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(transaction_id,identity),
  UNIQUE(transaction_id,target_identity),
  CHECK (expected_sha256 IS NULL OR expected_sha256 ~ '^[0-9a-f]{64}$'),
  CHECK (target_sha256 IS NULL OR target_sha256 ~ '^[0-9a-f]{64}$'),
  CHECK ((operation = 'drop') = (target_sha256 IS NULL)),
  CHECK (operation <> 'rollback' OR nullif(btrim(rollback_request),'') IS NOT NULL)
);

CREATE FUNCTION routine_guard.definition_text(p_oid oid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
DECLARE v_kind "char"; v_aggregate jsonb;
BEGIN
  SELECT prokind INTO v_kind FROM pg_catalog.pg_proc WHERE oid=p_oid;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_kind <> 'a' THEN RETURN pg_catalog.pg_get_functiondef(p_oid); END IF;
  -- pg_get_functiondef rejects aggregates. Resolve catalog OIDs into stable names.
  SELECT (to_jsonb(a)-ARRAY['aggfnoid','aggtransfn','aggfinalfn','aggcombinefn',
    'aggserialfn','aggdeserialfn','aggmtransfn','aggminvtransfn','aggmfinalfn',
    'aggtranstype','aggmtranstype','aggsortop']) || jsonb_build_object(
      'aggtransfn',a.aggtransfn::oid::regprocedure::text,
      'aggfinalfn',a.aggfinalfn::oid::regprocedure::text,
      'aggcombinefn',a.aggcombinefn::oid::regprocedure::text,
      'aggserialfn',a.aggserialfn::oid::regprocedure::text,
      'aggdeserialfn',a.aggdeserialfn::oid::regprocedure::text,
      'aggmtransfn',a.aggmtransfn::oid::regprocedure::text,
      'aggminvtransfn',a.aggminvtransfn::oid::regprocedure::text,
      'aggmfinalfn',a.aggmfinalfn::oid::regprocedure::text,
      'aggtranstype',pg_catalog.format_type(a.aggtranstype,NULL),
      'aggmtranstype',pg_catalog.format_type(a.aggmtranstype,NULL),
      'aggsortop',a.aggsortop::regoperator::text)
  INTO v_aggregate FROM pg_catalog.pg_aggregate a WHERE a.aggfnoid=p_oid;
  RETURN jsonb_build_object('identity',p_oid::regprocedure::text,
    'arguments',pg_catalog.pg_get_function_arguments(p_oid),
    'result',pg_catalog.pg_get_function_result(p_oid),
    'parallel',(SELECT proparallel FROM pg_catalog.pg_proc WHERE oid=p_oid),
    'aggregate',v_aggregate)::text;
END
$fn$;

CREATE FUNCTION routine_guard.body_text(p_oid oid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $fn$
DECLARE v_proc pg_catalog.pg_proc%ROWTYPE; v_body text;
BEGIN
  SELECT * INTO v_proc FROM pg_catalog.pg_proc WHERE oid=p_oid;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_proc.prokind='a' THEN
    RETURN (routine_guard.definition_text(p_oid)::jsonb->'aggregate')::text;
  ELSIF v_proc.prosqlbody IS NULL THEN
    RETURN v_proc.prosrc;
  END IF;
  -- Deparse stored parse trees; their serialized node/OID representation is not
  -- portable to a rehearsal database, and prosrc alone would hash every one as ''.
  v_body:=substring(pg_catalog.pg_get_functiondef(p_oid)
    FROM E'\\n((?:BEGIN ATOMIC|RETURN )[\\s\\S]*)$');
  IF v_body IS NULL THEN
    RAISE EXCEPTION 'routine_guard_unsupported_parsed_body: %',p_oid::regprocedure USING ERRCODE='55000';
  END IF;
  RETURN v_body;
END
$fn$;

CREATE FUNCTION routine_guard.fingerprint_oid(p_oid oid)
RETURNS TABLE(routine_oid oid, identity text, definition_sha256 text,
  body_sha256 text, definition text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $fn$
  SELECT p.oid,p.oid::regprocedure::text,
    encode(sha256(convert_to(replace(d.definition,chr(13),''),'UTF8')),'hex'),
    encode(sha256(convert_to(replace(routine_guard.body_text(p.oid),chr(13),''),'UTF8')),'hex'),
    replace(d.definition,chr(13),'')
  FROM pg_catalog.pg_proc p
  CROSS JOIN LATERAL (SELECT routine_guard.definition_text(p.oid) AS definition) d
  WHERE p.oid=p_oid
$fn$;

CREATE FUNCTION routine_guard.current_fingerprint(p_identity text)
RETURNS TABLE(identity text, definition_sha256 text, body_sha256 text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $fn$
  SELECT f.identity,f.definition_sha256,f.body_sha256
  FROM routine_guard.fingerprint_oid(pg_catalog.to_regprocedure(p_identity)::oid) f
$fn$;

CREATE FUNCTION routine_guard.current_state()
RETURNS TABLE(routine_oid oid, identity text, definition_sha256 text,
  body_sha256 text, definition text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $fn$
  SELECT f.* FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  CROSS JOIN LATERAL routine_guard.fingerprint_oid(p.oid) f
  WHERE EXISTS (SELECT 1 FROM routine_guard.registry r WHERE r.routine_oid=p.oid)
     OR (routine_guard.managed_namespace(n.oid)
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
         WHERE d.classid='pg_catalog.pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e'))
$fn$;

CREATE FUNCTION routine_guard.declare_change(
  p_identity text, p_expected_sha256 text, p_target_sha256 text,
  p_operation text DEFAULT 'replace', p_target_identity text DEFAULT NULL,
  p_rollback_request text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $fn$
DECLARE v_live record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(1869898098,1684366951);
  SET CONSTRAINTS routine_guard.routine_guard_final_target DEFERRED;
  SELECT * INTO v_live FROM routine_guard.fingerprint_oid(to_regprocedure(p_identity)::oid);
  IF v_live.definition_sha256 IS DISTINCT FROM p_expected_sha256 THEN
    RAISE EXCEPTION 'routine_guard_stale_predecessor: %',p_identity USING ERRCODE='55000';
  END IF;
  IF v_live.identity IS NOT NULL AND v_live.identity<>p_identity THEN
    RAISE EXCEPTION 'routine_guard_identity_must_be_canonical: use %',v_live.identity USING ERRCODE='55000';
  END IF;
  IF p_operation NOT IN ('replace','drop','rollback')
    OR (p_operation='drop') IS DISTINCT FROM (p_target_sha256 IS NULL)
    OR (p_operation='rollback' AND nullif(btrim(p_rollback_request),'') IS NULL) THEN
    RAISE EXCEPTION 'routine_guard_invalid_declaration: %',p_identity USING ERRCODE='55000';
  END IF;
  INSERT INTO routine_guard.change_plan(transaction_id,identity,original_oid,
    original_body_sha256,expected_sha256,target_sha256,target_identity,operation,rollback_request)
  VALUES(pg_current_xact_id(),p_identity,v_live.routine_oid,v_live.body_sha256,
    p_expected_sha256,p_target_sha256,
    CASE WHEN p_operation='drop' THEN NULL ELSE coalesce(p_target_identity,p_identity) END,
    p_operation,p_rollback_request);
END
$fn$;

CREATE FUNCTION routine_guard.assert_plan(p_plan bigint, p_previous_sha256 text,
  p_current_identity text, p_current_definition text, p_current_body text,
  p_previous_body text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $fn$
DECLARE v_plan routine_guard.change_plan%ROWTYPE; v_historical boolean;
BEGIN
  SELECT * INTO STRICT v_plan FROM routine_guard.change_plan
    WHERE id=p_plan AND transaction_id=pg_current_xact_id();
  IF v_plan.completed THEN
    RAISE EXCEPTION 'routine_guard_plan_already_closed: %',v_plan.identity USING ERRCODE='55000';
  END IF;
  IF NOT v_plan.touched AND v_plan.expected_sha256 IS DISTINCT FROM p_previous_sha256 THEN
    RAISE EXCEPTION 'routine_guard_stale_predecessor: %',v_plan.identity USING ERRCODE='55000';
  END IF;
  IF p_current_identity IS NOT NULL THEN
    IF v_plan.operation='drop' THEN
      RAISE EXCEPTION 'routine_guard_drop_plan_cannot_recreate: %',v_plan.identity USING ERRCODE='55000';
    END IF;
    SELECT EXISTS (SELECT 1 FROM routine_guard.history h
      WHERE (h.identity IN (v_plan.identity,v_plan.target_identity,p_current_identity)
          OR h.lineage IN (SELECT r.lineage FROM routine_guard.registry r
            WHERE r.last_plan=v_plan.id OR r.routine_oid=v_plan.original_oid))
        AND ((h.definition_sha256=p_current_definition
              AND h.definition_sha256 IS DISTINCT FROM coalesce(p_previous_sha256,v_plan.expected_sha256))
          OR (h.body_sha256=p_current_body
              AND h.body_sha256 IS DISTINCT FROM coalesce(p_previous_body,v_plan.original_body_sha256))))
      OR EXISTS (SELECT 1 FROM routine_guard.legacy_body_history h
        WHERE (h.identity IN (v_plan.identity,v_plan.target_identity,p_current_identity)
          OR h.identity IN (SELECT history.identity FROM routine_guard.history
            JOIN routine_guard.registry r USING(lineage)
            WHERE r.last_plan=v_plan.id OR r.routine_oid=v_plan.original_oid))
          AND h.body_sha256=p_current_body
          AND h.body_sha256 IS DISTINCT FROM coalesce(p_previous_body,v_plan.original_body_sha256))
    INTO v_historical;
    IF v_historical AND (v_plan.operation<>'rollback'
      OR v_plan.target_sha256<>p_current_definition
      OR v_plan.target_identity<>p_current_identity) THEN
      RAISE EXCEPTION 'routine_guard_specific_rollback_required: % target %',
        p_current_identity,p_current_definition USING ERRCODE='55000';
    END IF;
  END IF;
  UPDATE routine_guard.change_plan SET touched=true WHERE id=v_plan.id;
END
$fn$;

CREATE FUNCTION routine_guard.assert_final_target()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $fn$
DECLARE v_plan routine_guard.change_plan%ROWTYPE; v_actual text;
BEGIN
  SELECT * INTO v_plan FROM routine_guard.change_plan WHERE id=NEW.id;
  IF v_plan.completed THEN RETURN NULL; END IF;
  IF v_plan.target_identity IS NOT NULL THEN
    SELECT f.definition_sha256 INTO v_actual
    FROM routine_guard.current_fingerprint(v_plan.target_identity) f;
  ELSIF v_plan.original_oid IS NOT NULL THEN
    SELECT f.definition_sha256 INTO v_actual
    FROM routine_guard.fingerprint_oid(v_plan.original_oid) f;
  END IF;
  IF NOT v_plan.touched OR v_actual IS DISTINCT FROM v_plan.target_sha256 THEN
    RAISE EXCEPTION 'routine_guard_target_not_reached: % expected % got %',
      v_plan.identity,v_plan.target_sha256,v_actual USING ERRCODE='55000';
  END IF;
  UPDATE routine_guard.change_plan SET completed=true WHERE id=v_plan.id;
  RETURN NULL;
END
$fn$;
CREATE CONSTRAINT TRIGGER routine_guard_final_target AFTER INSERT
ON routine_guard.change_plan DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION routine_guard.assert_final_target();

CREATE FUNCTION routine_guard.before_ddl()
RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $fn$
BEGIN
  -- Routine/namespace/type/dependency-removing DDL only. Unrelated CREATE/ALTER
  -- TABLE, indexes, policies and normal GRANT/REVOKE never take this lock.
  PERFORM pg_catalog.pg_advisory_xact_lock(1869898098,1684366951);
END
$fn$;

CREATE FUNCTION routine_guard.after_ddl()
RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $fn$
DECLARE v_old routine_guard.registry%ROWTYPE; v_now record; v_plan bigint;
  v_direct oid[]; v_affected oid[]; v_in_extension boolean;
  v_lineage bigint; v_known boolean;
BEGIN
  SELECT coalesce(array_agg(c.objid) FILTER (WHERE c.classid='pg_catalog.pg_proc'::regclass
    AND c.command_tag IN ('CREATE FUNCTION','CREATE PROCEDURE','CREATE AGGREGATE',
      'ALTER FUNCTION','ALTER PROCEDURE','ALTER ROUTINE','ALTER AGGREGATE')),'{}'::oid[]),
    coalesce(bool_or(c.in_extension),false)
  INTO v_direct,v_in_extension FROM pg_catalog.pg_event_trigger_ddl_commands() c;
  -- Follow only catalog dependency edges of this DDL. This catches schema/type/
  -- rowtype names and parsed SQL-standard bodies without hashing the whole app
  -- after unrelated DDL. UNION terminates cycles in the dependency graph.
  WITH RECURSIVE affected(classid,objid) AS (
    SELECT c.classid,c.objid FROM pg_catalog.pg_event_trigger_ddl_commands() c
    WHERE c.classid IN ('pg_catalog.pg_proc'::regclass,'pg_catalog.pg_type'::regclass,
      'pg_catalog.pg_namespace'::regclass,'pg_catalog.pg_class'::regclass)
    UNION
    SELECT d.classid,d.objid FROM pg_catalog.pg_depend d JOIN affected a
      ON a.classid=d.refclassid AND a.objid=d.refobjid
  )
  SELECT coalesce(array_agg(p.oid),'{}'::oid[]) INTO v_affected
  FROM affected a JOIN pg_catalog.pg_proc p ON a.classid='pg_catalog.pg_proc'::regclass AND a.objid=p.oid
  JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE EXISTS (SELECT 1 FROM routine_guard.registry r WHERE r.routine_oid=p.oid)
    OR (NOT v_in_extension
      AND routine_guard.managed_namespace(n.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
        WHERE d.classid='pg_catalog.pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e'));
  IF cardinality(v_affected)=0 THEN RETURN; END IF;

  FOR v_old IN SELECT * FROM routine_guard.registry WHERE routine_oid=ANY(v_affected) LOOP
    SELECT * INTO v_now FROM routine_guard.fingerprint_oid(v_old.routine_oid);
    IF v_now.definition_sha256 IS NOT DISTINCT FROM v_old.definition_sha256
      AND NOT (v_old.routine_oid=ANY(v_direct)) THEN CONTINUE; END IF;
    SELECT p.id INTO v_plan FROM routine_guard.change_plan p
    WHERE p.transaction_id=pg_current_xact_id()
      AND (p.original_oid=v_old.routine_oid OR p.identity=v_old.identity
        OR p.id=v_old.last_plan)
    ORDER BY (p.id=v_old.last_plan) DESC NULLS LAST,p.id DESC LIMIT 1;
    IF v_plan IS NULL THEN
      RAISE EXCEPTION 'routine_guard_declaration_required: %',v_old.identity USING ERRCODE='55000';
    END IF;
    PERFORM routine_guard.assert_plan(v_plan,v_old.definition_sha256,
      v_now.identity,v_now.definition_sha256,v_now.body_sha256,v_old.body_sha256);
    IF v_now.routine_oid IS NULL THEN
      UPDATE routine_guard.registry SET routine_oid=NULL,last_plan=v_plan WHERE lineage=v_old.lineage;
    ELSE
      UPDATE routine_guard.registry SET identity=v_now.identity,
        definition_sha256=v_now.definition_sha256,body_sha256=v_now.body_sha256,
        definition=v_now.definition,last_plan=v_plan WHERE lineage=v_old.lineage;
      INSERT INTO routine_guard.history(lineage,identity,definition_sha256,body_sha256,definition)
      VALUES(v_old.lineage,v_now.identity,v_now.definition_sha256,v_now.body_sha256,v_now.definition)
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;

  FOR v_now IN SELECT s.* FROM unnest(v_affected) o(routine_oid)
    CROSS JOIN LATERAL routine_guard.fingerprint_oid(o.routine_oid) s
    WHERE NOT EXISTS (SELECT 1 FROM routine_guard.registry r WHERE r.routine_oid=s.routine_oid)
  LOOP
    SELECT * INTO v_old FROM routine_guard.registry r
      WHERE r.identity=v_now.identity AND r.routine_oid IS NULL ORDER BY lineage DESC LIMIT 1;
    SELECT EXISTS(SELECT 1 FROM routine_guard.history h WHERE h.identity=v_now.identity)
      OR EXISTS(SELECT 1 FROM routine_guard.legacy_body_history h
        WHERE h.identity=v_now.identity AND h.body_sha256=v_now.body_sha256)
    INTO v_known;
    -- Extension scripts create their members incrementally. Never enroll a new
    -- extension-owned routine before its pg_depend membership is installed.
    IF v_in_extension AND v_old.lineage IS NULL AND NOT v_known THEN CONTINUE; END IF;
    SELECT p.id INTO v_plan FROM routine_guard.change_plan p
      WHERE p.transaction_id=pg_current_xact_id()
        AND (p.target_identity=v_now.identity OR p.identity=v_now.identity)
      ORDER BY p.id DESC LIMIT 1;
    IF v_old.lineage IS NULL AND v_plan IS NOT NULL THEN
      -- A declared DROP/recreate may also change signature/schema. Carry its
      -- lineage across the new OID so previous identities remain rollback history.
      SELECT * INTO v_old FROM routine_guard.registry r
      WHERE r.last_plan=v_plan AND r.routine_oid IS NULL ORDER BY lineage DESC LIMIT 1;
    END IF;
    IF (v_known OR v_old.lineage IS NOT NULL) AND v_plan IS NULL THEN
      RAISE EXCEPTION 'routine_guard_recreation_declaration_required: %',v_now.identity USING ERRCODE='55000';
    END IF;
    IF v_plan IS NOT NULL THEN
      PERFORM routine_guard.assert_plan(v_plan,NULL,
        v_now.identity,v_now.definition_sha256,v_now.body_sha256);
    END IF;
    IF v_old.lineage IS NULL THEN
      INSERT INTO routine_guard.registry(routine_oid,identity,definition_sha256,body_sha256,definition,last_plan)
      VALUES(v_now.routine_oid,v_now.identity,v_now.definition_sha256,v_now.body_sha256,v_now.definition,v_plan)
      RETURNING lineage INTO v_lineage;
    ELSE
      v_lineage:=v_old.lineage;
      UPDATE routine_guard.registry SET routine_oid=v_now.routine_oid,identity=v_now.identity,
        definition_sha256=v_now.definition_sha256,body_sha256=v_now.body_sha256,
        definition=v_now.definition,last_plan=v_plan WHERE lineage=v_lineage;
    END IF;
    INSERT INTO routine_guard.history(lineage,identity,definition_sha256,body_sha256,definition)
    VALUES(v_lineage,v_now.identity,v_now.definition_sha256,v_now.body_sha256,v_now.definition)
    ON CONFLICT DO NOTHING;
  END LOOP;
END
$fn$;

CREATE FUNCTION routine_guard.on_drop()
RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $fn$
DECLARE v_old routine_guard.registry%ROWTYPE; v_plan bigint;
BEGIN
  -- Covers cascades from ANY supported DDL, including ALTER TABLE DROP COLUMN,
  -- without serializing unrelated table/index operations behind the routine lock.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_event_trigger_dropped_objects() d
    JOIN routine_guard.registry r ON r.routine_oid=d.objid
    WHERE d.classid='pg_catalog.pg_proc'::regclass) THEN RETURN; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(1869898098,1684366951);
  FOR v_old IN SELECT r.* FROM pg_catalog.pg_event_trigger_dropped_objects() d
    JOIN routine_guard.registry r ON r.routine_oid=d.objid
    WHERE d.classid='pg_catalog.pg_proc'::regclass
  LOOP
    SELECT p.id INTO v_plan FROM routine_guard.change_plan p
    WHERE p.transaction_id=pg_current_xact_id()
      AND (p.original_oid=v_old.routine_oid OR p.identity=v_old.identity OR p.id=v_old.last_plan)
    ORDER BY (p.id=v_old.last_plan) DESC NULLS LAST,p.id DESC LIMIT 1;
    IF v_plan IS NULL THEN
      RAISE EXCEPTION 'routine_guard_declaration_required: %',v_old.identity USING ERRCODE='55000';
    END IF;
    PERFORM routine_guard.assert_plan(v_plan,v_old.definition_sha256,NULL,NULL,NULL,v_old.body_sha256);
    UPDATE routine_guard.registry SET routine_oid=NULL,last_plan=v_plan WHERE lineage=v_old.lineage;
  END LOOP;
END
$fn$;

INSERT INTO routine_guard.registry(routine_oid,identity,definition_sha256,body_sha256,definition)
SELECT * FROM routine_guard.current_state();
INSERT INTO routine_guard.history(lineage,identity,definition_sha256,body_sha256,definition)
SELECT lineage,identity,definition_sha256,body_sha256,definition FROM routine_guard.registry;

REVOKE ALL ON ALL TABLES IN SCHEMA routine_guard FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA routine_guard FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA routine_guard FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA routine_guard REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER TABLE routine_guard.managed_schemas ENABLE ROW LEVEL SECURITY;
ALTER TABLE routine_guard.registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE routine_guard.history ENABLE ROW LEVEL SECURITY;
ALTER TABLE routine_guard.legacy_body_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE routine_guard.change_plan ENABLE ROW LEVEL SECURITY;

-- Event triggers do not cover direct catalog writes or event-trigger management.
-- Supabase/platform privileged maintenance retains its native exceptional powers.
-- No application role gets schema access or the ability to forge a declaration.
CREATE EVENT TRIGGER bertel_routine_guard_start ON ddl_command_start
WHEN TAG IN ('CREATE FUNCTION','CREATE PROCEDURE','CREATE AGGREGATE',
  'ALTER FUNCTION','ALTER PROCEDURE','ALTER ROUTINE','ALTER AGGREGATE','CREATE TYPE')
EXECUTE FUNCTION routine_guard.before_ddl();
CREATE EVENT TRIGGER bertel_routine_guard_end ON ddl_command_end
WHEN TAG IN ('CREATE FUNCTION','CREATE PROCEDURE','CREATE AGGREGATE',
  'ALTER FUNCTION','ALTER PROCEDURE','ALTER ROUTINE','ALTER AGGREGATE',
  'ALTER SCHEMA','ALTER TYPE','ALTER DOMAIN','CREATE TYPE','ALTER TABLE','ALTER FOREIGN TABLE',
  'ALTER VIEW','ALTER MATERIALIZED VIEW')
EXECUTE FUNCTION routine_guard.after_ddl();
CREATE EVENT TRIGGER bertel_routine_guard_drop ON sql_drop
EXECUTE FUNCTION routine_guard.on_drop();
COMMIT;
