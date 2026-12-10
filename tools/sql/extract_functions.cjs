#!/usr/bin/env node
/* Read historical function sources for comparison; never generate deployment SQL.
 *
 * Usage: node tools/sql/extract_functions.cjs <source.sql> <[schema.]fn> [fn ...] > reference.json
 * Unqualified names use schema api. Output is a JSON reference artifact, including
 * source and excerpt hashes, even for bootstrap files. It cannot be fed to psql.
 *
 * An existing database must be changed from its installed definition, through a
 * reviewed migration with exact predecessor/target guards. An explicit historical
 * restore follows that same guarded deployment path; this tool has no SQL mode.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const file = process.argv[2];
const names = process.argv.slice(3);
function fail(message) {
  console.error(message);
  process.exit(1);
}
if (!file || names.length === 0 || process.argv.includes('--help')) {
  console.error('usage: extract_functions.cjs <source.sql> <[schema.]fn> [fn ...] > reference.json');
  console.error('Comparison only. No executable SQL or deployment recipe is emitted.');
  process.exit(process.argv.includes('--help') ? 0 : 2);
}

const source = fs.readFileSync(file, 'utf8');
const hash = (value) => createHash('sha256').update(value, 'utf8').digest('hex');
const escapeRx = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const functions = [];

for (const name of names) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?$/.test(name)) {
    fail('Invalid function name: use an unquoted [schema.]identifier.');
  }
  const [schema, functionName] = name.includes('.') ? name.split('.') : ['api', name];
  const startRx = new RegExp(
    '^CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+' + escapeRx(schema) + '\\.' + escapeRx(functionName) + '\\s*\\(',
    'gim',
  );
  const definitions = [];
  for (const match of source.matchAll(startRx)) {
    const start = match.index;
    const rest = source.slice(start);
    const asClause = /\bAS\s+/i.exec(rest);
    const opening = asClause && /^(\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$)/.exec(rest.slice(asClause.index + asClause[0].length));
    if (!opening) fail('Dollar-quoted body not found for ' + name);
    const bodyStart = start + asClause.index + asClause[0].length + opening[1].length;
    const closing = source.indexOf(opening[1], bodyStart);
    if (closing < 0) fail('Body terminator not found for ' + name);
    const terminator = /^\s*;/.exec(source.slice(closing + opening[1].length));
    if (!terminator) fail('Statement terminator not found for ' + name);
    const end = closing + opening[1].length + terminator[0].length;
    // Definition only: adjacent ACL/comments are separate statements. Capture
    // installed permissions and metadata from the actual deployment target.
    const sql = source.slice(start, end);
    definitions.push({ sourceLine: source.slice(0, start).split('\n').length, sha256: hash(sql), sql });
  }
  if (definitions.length === 0) fail('Function not found: ' + schema + '.' + functionName);
  functions.push({ schema, name: functionName, definitions });
}

process.stdout.write(JSON.stringify({
  format: 'bertel.sql-function-reference.v1',
  purpose: 'comparison-only',
  deploymentAllowed: false,
  warning: 'Historical source is not the installed version. Build and verify a guarded change from the current target definition; restore an older version only on a specific user request.',
  source: { path: path.resolve(file), sha256: hash(source) },
  functions,
}, null, 2) + '\n');
