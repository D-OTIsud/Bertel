#!/usr/bin/env node
// Local rehearsal on a disposable PostgreSQL cluster: the dashboard curve `classified_count` counts
// every granted classification (business sub-types included), the « Classés / labellisés » counter
// only distinctions. Runs both queries verbatim from the migration, changes nothing else.
// The database carries a name unique to the run; only that database is dropped. Localhost only.
// Usage: PSQL="C:/Program Files/PostgreSQL/17/bin/psql.exe" node tools/sql/rehearse_classification_scope.cjs <port>
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const port = Number(process.argv[2]);
const psql = process.env.PSQL || 'psql';
if (!Number.isInteger(port) || port <= 0) throw new Error('usage: rehearse_classification_scope.cjs <local port>');

const source = fs.readFileSync(path.resolve(__dirname, '../../supabase/migrations/20261210143749_essential_completion_v4.sql'), 'utf8')
  .replace(/\r/g, '');
const series = source.match(/SELECT 'global', '', 'classified_count'[\s\S]*?WHERE oc\.status = 'granted'/);
const counter = source.match(/distinctions AS \([\s\S]*?SELECT id FROM scoped\)\n {2}\)/);
if (!series || !counter) throw new Error('queries not found in the migration');

const sql = `
CREATE TABLE public.object (id text PRIMARY KEY);
CREATE TABLE public.ref_classification_scheme (id int PRIMARY KEY, is_distinction boolean NOT NULL DEFAULT false);
CREATE TABLE public.object_classification (object_id text, scheme_id int, status text);
INSERT INTO public.object VALUES ('SUBTYPE_ONLY'), ('DISTINCTION');
INSERT INTO public.ref_classification_scheme VALUES (1, false), (2, true);
INSERT INTO public.object_classification VALUES ('SUBTYPE_ONLY', 1, 'granted'), ('DISTINCTION', 2, 'granted');
WITH objects AS (SELECT id FROM public.object)
SELECT 'series=' || r.value FROM (${series[0]}) AS r(scope, scope_key, metric_key, value, denominator);
WITH scoped AS (SELECT id FROM public.object), ${counter[0]}
SELECT 'counter=' || cnt FROM distinctions;
`;

const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key)));
const run = (database, input) => spawnSync(psql, ['-X', '-w', '-h', 'localhost', '-p', String(port), '-U', 'postgres',
  '-d', database, '-v', 'ON_ERROR_STOP=1', '-q', '-At'], { env, encoding: 'utf8', input });
const database = `classification_scope_${Date.now()}_${randomBytes(4).toString('hex')}`;
const created = run('postgres', `CREATE DATABASE ${database};`);
if (created.status !== 0) throw new Error(created.stderr);
try {
  const result = run(database, sql);
  if (result.status !== 0) throw new Error(result.stderr);
  const output = result.stdout.trim().split(/\s+/);
  if (output.join(' ') !== 'series=2 counter=1') throw new Error(`unexpected result: ${output.join(' ')}`);
  console.log('OK: a granted business sub-type is counted by the curve, not by the distinction counter.');
} finally {
  run('postgres', `DROP DATABASE ${database};`);
}
