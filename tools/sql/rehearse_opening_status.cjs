#!/usr/bin/env node
// Local rehearsal of the two 2026-12-25 opening migrations on a disposable PostgreSQL 17 cluster.
// Builds a minimal schema from repository files only, checks both predecessor variants, then the
// drifts the guard must refuse. It only ever connects to localhost.
// Databases carry a name unique to the run and are created without dropping anything first; only
// the databases this run created are dropped.
// Usage: PSQL="C:/Program Files/PostgreSQL/17/bin/psql.exe" node tools/sql/rehearse_opening_status.cjs <port>
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const port = Number(process.argv[2]);
const psql = process.env.PSQL || 'psql';
if (!Number.isInteger(port) || port <= 0) throw new Error('usage: rehearse_opening_status.cjs <local port>');

const base = 'Base de donnée DLL et API';
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r/g, '');
function extract(file, name) {
  const source = read(file);
  const start = source.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  if (start < 0) throw new Error(`${name} not in ${file}`);
  const open = /AS\s+(\$[a-z_]*\$)/i.exec(source.slice(start));
  const close = source.indexOf(open[1], start + open.index + open[0].length);
  return source.slice(start, source.indexOf(';', close + open[1].length) + 1);
}

const recurrence = `${base}/migration_opening_period_recurrence.sql`;
const unified = `${base}/schema_unified.sql`;
const events = `${base}/migration_filters_open_at_event_dates.sql`;
const views = `${base}/api_views_functions.sql`;
const october = 'supabase/migrations/20261026104513_open_status_priority.sql';
const statusMigration = 'supabase/migrations/20261225120000_opening_unknown_without_days.sql';
const closedDaysMigration = 'supabase/migrations/20261225121000_opening_closed_days.sql';
const tests = [`${base}/tests/test_opening_unknown_without_days.sql`, `${base}/tests/test_opening_closed_days.sql`];
const routines = ['internal.compute_open_status(timestamp with time zone)', 'api.is_object_open_now(text)',
  'api.build_opening_period_json(uuid,text,date,date,integer)'];

const schema = `
CREATE SCHEMA api; CREATE SCHEMA internal; CREATE SCHEMA extensions;
CREATE TABLE public.object (id text PRIMARY KEY, object_type text, name text, status text,
  business_timezone text NOT NULL DEFAULT 'Indian/Reunion', cached_is_open_now boolean);
CREATE TABLE public.opening_period (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), object_id text, name text,
  date_start date, date_end date, all_years boolean NOT NULL DEFAULT false, is_closure boolean NOT NULL DEFAULT false,
  period_type_id uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.opening_schedule (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), period_id uuid, schedule_type_id uuid);
CREATE TABLE public.opening_time_period (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), schedule_id uuid,
  closed boolean NOT NULL DEFAULT false, note text);
CREATE TABLE public.opening_time_period_weekday (time_period_id uuid, weekday_id uuid);
CREATE TABLE public.opening_time_frame (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), time_period_id uuid,
  start_time time, end_time time, recurrence interval,
  CONSTRAINT chk_time_frame_range CHECK (start_time IS NULL OR end_time IS NULL OR end_time > start_time));
CREATE TABLE public.ref_code_weekday (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text, dow_number int, position int);
INSERT INTO public.ref_code_weekday (code, dow_number, position)
  SELECT c, n::int, n::int FROM unnest(ARRAY['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])
  WITH ORDINALITY AS d(c, n);
CREATE TABLE public.ref_code_opening_schedule_type (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text);
INSERT INTO public.ref_code_opening_schedule_type (code) VALUES ('regular');
CREATE TABLE public.ref_code_opening_period_type (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text);
`;
const common = [
  extract(recurrence, 'api.opening_period_rank'), extract(recurrence, 'api.opening_period_width'),
  extract(unified, 'api.is_opening_period_active_on_date'), extract(events, 'api.get_local_time_for_timezone'),
  extract(events, 'api.get_local_now_for_timezone'), extract(unified, 'api.get_object_local_now'),
  extract(views, 'api.get_opening_slots_by_day'),
  extract(events, 'api.refresh_open_status'),
];
const period = extract(recurrence, 'api.build_opening_period_json');
const variants = {
  fresh: [extract(events, 'internal.compute_open_status'), extract(views, 'api.is_object_open_now'), period],
  // The installed period body omits both blank lines. The migration pins its exact hash.
  october: [extract(october, 'internal.compute_open_status'), extract(october, 'api.is_object_open_now'),
    period.replaceAll('\n\n', '\n')],
};

const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key)));
env.PGCLIENTENCODING = 'UTF8';
if (process.env.PGPASSFILE) env.PGPASSFILE = process.env.PGPASSFILE;
function run(database, args, input) {
  return spawnSync(psql, ['-X', '-w', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', database,
    '-v', 'ON_ERROR_STOP=1', '-q', '-At', ...args], { cwd: root, env, encoding: 'utf8', input });
}
function must(result, label) {
  if (result.status !== 0) throw new Error(`${label}: ${result.stderr || result.error}`);
  return result.stdout.trim();
}
let failures = 0;
const report = (ok, label) => { failures += ok ? 0 : 1; console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); };

const runId = `${process.pid}_${randomBytes(4).toString('hex')}`;
const databaseName = (label) => `opening_rehearsal_${label}_${runId}`;
const databases = () => must(run('postgres', ['-c', 'SELECT datname FROM pg_database']), 'list databases').split(/\r?\n/);
const created = [];
function createDatabase(database) {
  // No DROP first: a name already taken fails here and that database is left as it is.
  must(run('postgres', ['-c', `CREATE DATABASE ${database}`]), `create ${database}`);
  created.push(database);
}
function dropCreated() {
  for (const database of created.splice(0)) {
    const dropped = run('postgres', ['-c', `DROP DATABASE ${database}`]);
    if (dropped.status !== 0) report(false, `drop ${database}: ${dropped.stderr}`);
  }
}
// A guarded database holding one predecessor variant; `drift` runs before the guard enrolls it.
function build(label, variant, drift = '') {
  const database = databaseName(label);
  createDatabase(database);
  must(run(database, ['-f', '-'], [schema, ...common, ...variants[variant], drift,
    '\\i supabase/migrations/20261210071932_routine_definition_guard.sql',
    '\\i supabase/migrations/20261210071947_routine_definition_history_seed.sql'].join('\n\n')), `build ${database}`);
  return database;
}
const fingerprints = (database) => must(run(database, ['-c', `SELECT string_agg(f.definition_sha256, ',' ORDER BY i)
  FROM unnest(ARRAY[${routines.map((r) => `'${r}'`)}]) i CROSS JOIN LATERAL routine_guard.current_fingerprint(i) f`]), 'fingerprints');

const existing = databases();
try {
  for (const variant of Object.keys(variants)) {
    const database = build(variant, variant);
    for (const test of tests) report(run(database, ['-f', test]).status !== 0, `${variant}: ${path.basename(test)} fails before`);
    for (const migration of [statusMigration, closedDaysMigration]) {
      const applied = run(database, ['-f', migration]);
      report(applied.status === 0, `${variant}: ${path.basename(migration)} applies ${applied.status ? applied.stderr : ''}`);
    }
    for (const test of tests) {
      const after = run(database, ['-f', test]);
      report(after.status === 0, `${variant}: ${path.basename(test)} passes after ${after.status ? after.stderr : ''}`);
    }
  }

  // Drifts the guard must refuse, leaving every definition as it was.
  const wrongTarget = read(statusMigration).replace('WHEN state.is_closed THEN FALSE', 'WHEN state.is_closed THEN NULL');
  const drifts = [
    ['only search_path changed', 'ALTER FUNCTION api.is_object_open_now(text) SET search_path = pg_catalog, public;',
      read(statusMigration), 'Unsupported predecessor for api.is_object_open_now'],
    ['only volatility changed', 'ALTER FUNCTION internal.compute_open_status(timestamptz) VOLATILE;',
      read(statusMigration), 'Unsupported predecessor for internal.compute_open_status'],
    ['unknown closed-days body', "CREATE OR REPLACE FUNCTION api.build_opening_period_json(p_period_id uuid, p_object_id text, p_date_start date, p_date_end date, p_order integer DEFAULT 1) RETURNS json LANGUAGE sql STABLE AS $x$ SELECT '{}'::json $x$;",
      read(closedDaysMigration), 'Unsupported predecessor for api.build_opening_period_json'],
    ['target differs from the reviewed one', '', wrongTarget, 'routine_guard_target_not_reached'],
  ];
  drifts.forEach(([label, drift, migration, expected], index) => {
    const database = build(`drift${index}`, 'october', drift);
    const before = fingerprints(database);
    const result = run(database, ['-f', '-'], migration);
    report(result.status !== 0 && result.stderr.includes(expected) && fingerprints(database) === before,
      `refused, unchanged: ${label}`);
  });

  // A name already taken stops the creation, and the cleanup leaves that database alone.
  const taken = databaseName('taken');
  must(run('postgres', ['-c', `CREATE DATABASE ${taken}`]), 'create the database to collide with'); // not tracked
  try {
    must(run(taken, ['-c', 'CREATE TABLE marker AS SELECT 42 AS value']), 'mark it');
    let refused = false;
    try { createDatabase(taken); } catch { refused = true; }
    dropCreated();
    report(refused && run(taken, ['-c', 'SELECT value FROM marker']).stdout.trim() === '42',
      'refused, unchanged: a database name already taken');
  } finally {
    must(run('postgres', ['-c', `DROP DATABASE ${taken}`]), 'drop the database created for the collision');
  }
} finally {
  dropCreated();
}
const left = databases();
report(existing.every((name) => left.includes(name)) && !left.some((name) => name.endsWith(runId)),
  'databases present before the run are still there, none from the run is left');
console.log(failures ? `${failures} failure(s)` : 'all rehearsal checks passed');
process.exitCode = failures ? 1 : 0;
