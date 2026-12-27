#!/usr/bin/env node
// Local rehearsal of 20261226090000_public_list_publisher.sql on a disposable PostgreSQL 17 cluster.
// Builds a minimal schema from repository files (the current function and the real anonymous read
// policies), prints both definition fingerprints, runs the test before (must fail) and after (must
// pass), then checks that drifts are refused and leave the definition unchanged. Localhost only.
// Databases carry a name unique to the run; only those this run created are dropped. The roles
// anon, authenticated and service_role are created if missing and left on the disposable cluster.
// Usage: PSQL="C:/Program Files/PostgreSQL/17/bin/psql.exe" node tools/sql/rehearse_public_list_publisher.cjs <port>
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const port = Number(process.argv[2]);
const psql = process.env.PSQL || 'psql';
if (!Number.isInteger(port) || port <= 0) throw new Error('usage: rehearse_public_list_publisher.cjs <local port>');

const base = 'Base de donnée DLL et API';
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r/g, '');
// The statement that starts with `head`, up to the `;` that follows `tail`.
function extract(file, head, tail = head) {
  const source = read(file);
  const start = source.indexOf(head);
  if (start < 0) throw new Error(`${head} not in ${file}`);
  return source.slice(start, source.indexOf(';', source.indexOf(tail, start) + tail.length) + 1);
}

const migrationFile = 'supabase/migrations/20261226090000_public_list_publisher.sql';
const testFile = `${base}/tests/test_public_list_publisher.sql`;
const listFile = `${base}/migration_object_list.sql`;
const identity = 'api.get_public_list_by_token(text)';
const migration = read(migrationFile);
const [, pinnedBefore, pinnedAfter] = migration.match(/declare_change\('[^']+',\s*'([^']*)',\s*'([^']*)'/);

const current = extract(listFile, 'CREATE OR REPLACE FUNCTION api.get_public_list_by_token(', 'END; $$');
const candidate = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION'), migration.indexOf('COMMIT;'));
// The sandbox migration appends the realm test to every anonymous read of published records.
const contactPolicy = extract(`${base}/rls_policies.sql`, 'CREATE POLICY "read_contact_channel"')
  .replace("o.status = 'published'", "o.status = 'published' AND o.is_test = (SELECT api.current_user_test_realm())");

const schema = `
CREATE SCHEMA api; CREATE SCHEMA extensions;
DO $roles$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP;
END $roles$;
CREATE TYPE public.object_status AS ENUM ('draft','published','archived','hidden');
CREATE TABLE public.object (id text PRIMARY KEY, object_type text NOT NULL, name text NOT NULL,
  status public.object_status NOT NULL DEFAULT 'draft', is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.org_config (org_object_id text PRIMARY KEY, is_test_org boolean NOT NULL DEFAULT false);
CREATE TABLE public.ref_code_contact_kind (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text);
INSERT INTO public.ref_code_contact_kind (code) VALUES ('phone'), ('website');
CREATE TABLE public.contact_channel (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), object_id text, kind_id uuid,
  value text, is_public boolean NOT NULL DEFAULT true, is_primary boolean DEFAULT false, position int DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now());
${extract(listFile, 'CREATE TABLE IF NOT EXISTS object_list (', 'chk_object_list_dynamic_has_filters')}
CREATE FUNCTION api.current_user_test_realm() RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';
CREATE FUNCTION api.current_user_extended_object_ids() RETURNS SETOF text LANGUAGE sql STABLE
  AS 'SELECT NULL::text WHERE false';
CREATE FUNCTION api.list_effective_object_ids(uuid, boolean)
  RETURNS TABLE(object_id text, pos int, note_fr text, note_en text) LANGUAGE sql STABLE
  AS 'SELECT NULL::text, 0, NULL::text, NULL::text WHERE false';
CREATE FUNCTION api.get_object_cards_batch(text[], text[]) RETURNS json LANGUAGE sql STABLE AS $x$ SELECT '[]'::json $x$;
CREATE FUNCTION api.list_item_contacts(text[]) RETURNS TABLE(object_id text, contacts jsonb) LANGUAGE sql STABLE
  AS 'SELECT NULL::text, NULL::jsonb WHERE false';
ALTER TABLE public.object ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_channel ENABLE ROW LEVEL SECURITY;
${extract(`${base}/migration_test_org_isolation.sql`, 'CREATE POLICY public_objects_published ON object')}
${contactPolicy}
GRANT USAGE ON SCHEMA api, public TO anon, authenticated, service_role;
GRANT SELECT ON public.object, public.contact_channel, public.ref_code_contact_kind TO anon;
`;
const grants = `REVOKE ALL ON FUNCTION ${identity} FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ${identity} TO anon, authenticated, service_role;`;
const guard = ['\\i supabase/migrations/20261210071932_routine_definition_guard.sql',
  '\\i supabase/migrations/20261210071947_routine_definition_history_seed.sql'];

const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key)));
env.PGCLIENTENCODING = 'UTF8';
function run(database, args, input) {
  return spawnSync(psql, ['-X', '-w', '-h', 'localhost', '-p', String(port), '-U', 'postgres', '-d', database,
    '-v', 'ON_ERROR_STOP=1', '-q', '-At', ...args], { cwd: root, env, encoding: 'utf8', input });
}
function must(result, label) {
  if (result.status !== 0) throw new Error(`${label}: ${result.stderr || result.error}`);
  return result.stdout.trim();
}
let failures = 0;
const report = (ok, label) => { failures += ok ? 0 : 1; console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); };

const runId = `${process.pid}_${randomBytes(4).toString('hex')}`;
const created = [];
function build(label, definition, drift = '') {
  const database = `list_publisher_rehearsal_${label}_${runId}`;
  // No DROP first: a name already taken fails here and that database is left as it is.
  must(run('postgres', ['-c', `CREATE DATABASE ${database}`]), `create ${database}`);
  created.push(database);
  must(run(database, ['-f', '-'], [schema, definition, grants, drift, ...guard].join('\n\n')), `build ${database}`);
  return database;
}
const fingerprint = (database) => must(run(database, ['-c',
  `SELECT definition_sha256 FROM routine_guard.current_fingerprint('${identity}')`]), 'fingerprint');

try {
  const database = build('apply', current);
  const predecessor = fingerprint(database);
  const target = fingerprint(build('candidate', candidate));
  console.log(`predecessor ${predecessor}\ntarget      ${target}`);
  report(predecessor === pinnedBefore && target === pinnedAfter, 'the migration pins these two fingerprints');

  report(run(database, ['-f', testFile]).status !== 0, 'the test fails before');
  const applied = run(database, ['-f', migrationFile]);
  report(applied.status === 0, `the migration applies ${applied.status ? applied.stderr : ''}`);
  report(fingerprint(database) === pinnedAfter, 'the installed definition is the pinned target');
  const after = run(database, ['-f', testFile]);
  report(after.status === 0, `the test passes after ${after.status ? after.stderr : ''}`);

  const drifts = [
    ['applied a second time', 'target', candidate, migration, 'routine_guard_stale_predecessor'],
    ['only search_path changed', 'search', current, migration, 'routine_guard_stale_predecessor',
      `ALTER FUNCTION ${identity} SET search_path = pg_catalog, public;`],
    ['unknown body', 'body', current.replace('length(p_token) < 16', 'length(p_token) < 8'), migration,
      'routine_guard_stale_predecessor'],
    ['DDL differs from the reviewed one', 'ddl', current,
      migration.replace('LIMIT 1))', 'LIMIT 1), \'extra\', true)'), 'routine_guard_target_not_reached'],
  ];
  for (const [label, key, definition, sql, expected, drift] of drifts) {
    const drifted = build(key, definition, drift);
    const before = fingerprint(drifted);
    const result = run(drifted, ['-f', '-'], sql);
    report(result.status !== 0 && result.stderr.includes(expected) && fingerprint(drifted) === before,
      `refused, unchanged: ${label}`);
  }
} finally {
  for (const database of created.splice(0)) {
    const dropped = run('postgres', ['-c', `DROP DATABASE ${database}`]);
    if (dropped.status !== 0) report(false, `drop ${database}: ${dropped.stderr}`);
  }
}
console.log(failures ? `${failures} failure(s)` : 'all rehearsal checks passed');
process.exitCode = failures ? 1 : 0;
