-- Preserve imported fingerprints and distinguish exact pending releases with
-- deployment evidence. Observed versions remain rollback-only.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=pg_catalog;

CREATE TABLE routine_guard.unreleased_source (
  identity text NOT NULL,
  body_sha256 text NOT NULL,
  git_provenance text NOT NULL CHECK (git_provenance ~ '^git-blob:[0-9a-f]{40}$'),
  expected_sha256 text CHECK (expected_sha256 ~ '^[0-9a-f]{64}$'),
  target_sha256 text NOT NULL CHECK (target_sha256 ~ '^[0-9a-f]{64}$'),
  deployment_evidence text NOT NULL CHECK (btrim(deployment_evidence) <> ''),
  PRIMARY KEY (identity, body_sha256),
  FOREIGN KEY (identity, body_sha256)
    REFERENCES routine_guard.legacy_body_history (identity, body_sha256)
);
ALTER TABLE routine_guard.unreleased_source ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE routine_guard.unreleased_source FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE routine_guard.unreleased_source IS
 'Reviewed target-specific evidence of an exact Git-source version that was pending deployment. An observed version still requires a genuine authorized rollback.';

SELECT routine_guard.declare_change(
 'routine_guard.assert_plan(bigint,text,text,text,text,text)',
 'ad25fa5902d577bb3b6c531ae57f1d706ab5b11a0b93b6b1d0cf66d760ee3b95',
 '764213e6dde093c3e08c29c33b4096c695a501f48693c8f2baa6426166ae4c37',
 'replace');

CREATE OR REPLACE FUNCTION routine_guard.assert_plan(p_plan bigint, p_previous_sha256 text, p_current_identity text, p_current_definition text, p_current_body text, p_previous_body text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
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
          AND h.body_sha256 IS DISTINCT FROM coalesce(p_previous_body,v_plan.original_body_sha256)
          AND NOT EXISTS (
            SELECT 1 FROM routine_guard.unreleased_source s
            WHERE s.identity=h.identity AND s.body_sha256=h.body_sha256
              AND s.git_provenance=h.provenance
              AND s.identity=v_plan.identity AND s.identity=v_plan.target_identity
              AND s.identity=p_current_identity
              AND s.expected_sha256 IS NOT DISTINCT FROM v_plan.expected_sha256
              AND s.target_sha256=v_plan.target_sha256
              AND s.target_sha256=p_current_definition
              AND v_plan.operation='replace' AND NOT v_plan.touched
              AND (s.expected_sha256 IS NOT NULL OR NOT EXISTS (
                SELECT 1 FROM routine_guard.registry r WHERE r.identity=s.identity
              ))
          ))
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
$function$;

DO $check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    WHERE p.oid='routine_guard.assert_plan(bigint,text,text,text,text,text)'::regprocedure
      AND p.proowner='postgres'::regrole AND NOT p.prosecdef
      AND p.proacl::text='{postgres=X/postgres}'
      AND p.proconfig=ARRAY['search_path=pg_catalog']
  ) OR (SELECT count(*) FROM pg_catalog.pg_event_trigger
    WHERE evtname IN ('bertel_routine_guard_start','bertel_routine_guard_end','bertel_routine_guard_drop')
      AND evtenabled IN ('O','A'))<>3 THEN
    RAISE EXCEPTION 'Routine guard metadata drift' USING ERRCODE='55000';
  END IF;
END
$check$;
COMMIT;
