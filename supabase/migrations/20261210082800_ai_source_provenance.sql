-- These seven Git bodies belong to the still-pending provider and budget
-- migrations on the upgrade target. The four existing routines are rebased
-- independently with new bodies and do not need a source classification.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=pg_catalog;

DO $evidence$
DECLARE
  v_inserted integer;
BEGIN
  IF EXISTS (
    SELECT 1 FROM supabase_migrations.schema_migrations
    WHERE version IN ('20261209090200','20261209190000')
       OR name IN ('ai_provider_boundary','global_ai_budget')
  ) OR to_regclass('public.ai_approved_destination') IS NOT NULL
    OR to_regclass('internal.ai_budget_config') IS NOT NULL THEN
    RAISE EXCEPTION 'AI source evidence requires both original migrations to be pending'
      USING ERRCODE='55000';
  END IF;

  -- Match the archived source, the absent signatures and all observed history.
  -- Every row must qualify; an ambiguous source remains protected.
  WITH candidate(identity,body_sha256,git_provenance,target_sha256) AS (
    VALUES
      ('api.ai_destination_approved(text)',
       'cbc39f4398692a685df31e259999691d81e768802da382c4ec0c1b8b2daf7bfd',
       'git-blob:311034ec420d8f289af83718697866fc7aff6669',
       '109c286418550f97d5174c445c3250737bb1423ac18d4c628001477b4c2236e7'),
      ('api.ai_service_ready(text[])',
       'd19990cb2d088a5537168540b4064eaa497fac7ad9f1654c65c2027e54bb0b11',
       'git-blob:311034ec420d8f289af83718697866fc7aff6669',
       '8963227a736e9e8ba3be4562ce385c8da2b879cd6adfa5be6bed1fdcc9229652'),
      ('api.get_budgeted_ai_provider_secret()',
       '32f2149a3bb476fc11172b691cc35cf598ada02b95969eccfc296c50bc21ca65',
       'git-blob:311034ec420d8f289af83718697866fc7aff6669',
       '55b349b05d7967ed840300f6734cc60621648cc6409fc2fc7d198691ae1d505f'),
      ('api.reconcile_ai_budget(uuid,bigint,bigint)',
       'e33f768e1f35cac2e31ac61e7305dfc972dfcb9faf559a6e42c758ad75eeab1a',
       'git-blob:6b69f9d7826c16fb98a037297fd244a0554145ec',
       '3ff1546ddba5b01da28a90c01a47f1dd00007fc11469b02077bdf7eabf395cbc'),
      ('api.reserve_ai_budget(uuid,text,text,integer,integer,integer)',
       '1ed6facd503b19e76866c52f14f7bc77b7470b71566fe73ab83d593f5c6e4c85',
       'git-blob:6b69f9d7826c16fb98a037297fd244a0554145ec',
       'c347f3558e5600cbd341044e83651aa10513d47eee65d201dd6922771a7784a7'),
      ('internal.guard_ai_budget_timezone()',
       '3ef09478928c221783fab410433453f69a0ac759949833cbbf8e92524180d708',
       'git-blob:6b69f9d7826c16fb98a037297fd244a0554145ec',
       'a7e40c3b3599088bb43c996b84e79a426422656b36977a306a76bfb35d2f6437'),
      ('public.enforce_ai_provider_binding()',
       '2d22b387aeff304be88e8ec6738f25a10eeab3912a7c6722f843a23cbd57ee5e',
       'git-blob:311034ec420d8f289af83718697866fc7aff6669',
       '97ae81ed99d4246c56ffa6cc3a6eb8e20626c442fa51f8c16dfce32220beca92')
  )
  INSERT INTO routine_guard.unreleased_source (
    identity,body_sha256,git_provenance,expected_sha256,target_sha256,deployment_evidence
  )
  SELECT c.identity,c.body_sha256,c.git_provenance,NULL,c.target_sha256,
    '2026-12-10: reviewed Git blob and production catalog, guard history, and migration receipt check for pending AI migrations'
  FROM candidate c
  JOIN routine_guard.legacy_body_history h ON h.identity=c.identity AND h.body_sha256=c.body_sha256
    AND h.provenance=c.git_provenance
  WHERE to_regprocedure(c.identity) IS NULL
    AND NOT EXISTS (SELECT 1 FROM routine_guard.registry r WHERE r.identity=c.identity)
    AND NOT EXISTS (SELECT 1 FROM routine_guard.history h WHERE h.identity=c.identity);
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  IF v_inserted <> 7 THEN
    RAISE EXCEPTION 'Unexpected AI source evidence (% of 7 qualified)', v_inserted
      USING ERRCODE='55000';
  END IF;
END
$evidence$;
COMMIT;
