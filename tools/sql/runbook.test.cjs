// Static checks for the documented safeguards. These checks cannot verify an installed guard.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const uiRequire = require('node:module').createRequire(path.resolve(__dirname, '../../bertel-tourism-ui/package.json'));
const { parse: parseYaml } = uiRequire('yaml');
const read = file => fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8').replace(/\r\n/g, '\n');
const book = read('docs/SQL_ROLLOUT_RUNBOOK.md');
const workflow = read('.github/workflows/sql-fresh-apply.yml');
const heading = '## Incremental Update Order';

// Check the simple ATX headings and inline links used by this runbook. Count
// targets across the whole file, including other chapters, but ignore examples.
function checkAnchors(text) {
  const prose = text.replace(/^ {0,3}(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const targets = [...prose.matchAll(/^ {0,3}#{1,6}[ \t]+(.+)$/gm)].map(([, title]) =>
    title.replace(/\s+#+\s*$/, '').trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M} _-]/gu, '').replaceAll(' ', '-'));
  const visible = prose.replace(/\x60[^\x60\n]*\x60/g, '');
  const links = [...visible.matchAll(/\[[^\]\n]+\]\(#([^) \n]+)\)/g)].map(([, id]) => id);
  for (const id of ['capture', 'rehearsal', 'drift', 'postcheck', 'restore',
    'incremental-update-order', 'empreintes-et-déclaration-exactes-du-garde']) {
    assert.ok(links.includes(id), 'missing anchor link ' + id);
  }
  for (const id of new Set(links)) {
    assert.equal(targets.filter(target => id === target).length, 1, 'missing or ambiguous anchor ' + id);
  }
}

function incremental(text) {
  const chapters = text.split(/^## Incremental Update Order[ \t]*$/m);
  assert.equal(chapters.length, 2, 'missing or duplicate incremental section');
  const body = chapters[1].split(/^## /m)[0];
  checkAnchors(text);
  const scope = title => body.split('### ' + title + '\n')[1]?.split(/^### /m)[0] ?? '';
  assert.match(scope('Restore'), /A complete older routine requires a separate explicit user request, its actual reference, the exact signature and historical target hash/, 'restore rule');
  assert.match(scope('Rehearsal'), /Never disable a guard or expose its helpers to applications\./, 'guard rule');
  assert.ok(body.includes('](#empreintes-et-déclaration-exactes-du-garde)'), 'missing guard anchor');
  const plain = body.replace(/[*_~\x60]/g, '').replace(/\s+/g, ' ');
  assert.doesNotMatch(plain, /apply (?:every|changed)|always re-run|après (?:toute )?ré-application|re-run [^.!?]*migration|refresh materialized view concurrently|replay (?:all|each|every) migration|re-?apply (?:the )?manifest|apply [^.!?]+ migrations in timestamp order/i);
  assert.ok(body.includes('literal values in the same transaction as the DDL'), 'missing literal values');
  for (const section of ['capture', 'rehearsal', 'drift', 'postcheck', 'restore']) {
    assert.ok(body.includes('](#' + section + ')'), 'missing link ' + section);
    const title = '### ' + section[0].toUpperCase() + section.slice(1);
    assert.equal(body.split('\n').filter(line => line === title).length, 1, title);
  }
  for (const term of [
    'pg_get_functiondef', 'preimage', 'explicit user request', 'historical target', 'effective grants',
    'blank disposable', 'Invoke-BertelFixture', 'same connection', 'stale predecessor', 'wrong target',
    'undeclared historical target', 'test_write_policy_percommand.sql', 'test_rls_initplan_broad_sweep.sql',
    'app_user_profile.actor_id', 'workspace_opening_period_write', 'migration_write_policy_percommand.sql',
    'read_opening_period', 'canonical_ins_opening_period', 'canonical_upd_opening_period',
    'canonical_del_opening_period', 'USING', 'WITH CHECK', 'no FOR ALL',
  ]) assert.ok(body.includes(term), term);
}

function checkInstructions(text) {
  assert.doesNotMatch(text, /^(?!\s*\|).*(?:apply\.cjs.*--dry-run|re-deploy previous SQL revisions|re-jouer 16x derrière|rejouer \*{2}8j|doit réappliquer ensuite|fresh apply diverges)/im);
  assert.doesNotMatch(text, /Pour une cible Supabase déjà liée, appliquer la migration ciblée/);
  assert.match(text, /^node --test tools\/sql\/apply\.test\.cjs$/m);
  assert.match(text, /Historique uniquement[^\n]*\n(?:[^\n]*\n){0,12}\| .*DRY-RUN OK/);
  for (const term of ['routine_guard.declare_change(', 'routine_guard.current_fingerprint(',
    'p_rollback_request', '2026-12-10-visitor-completion-preimage.json',
    '2026-12-10-visitor-completion-verification.json', 'ci_defer_routine_guard_install=true']) {
    assert.ok(text.includes(term), term);
  }
}

test('incremental workflow is grounded in the installed target', () => incremental(book));
test('missing sections, replay recipes and missing guard evidence are rejected', () => {
  assert.throws(() => incremental('## Verification'), /missing or duplicate/);
  assert.throws(() => incremental(book + '\n' + heading), /missing or duplicate/);
  for (const recipe of ['Apply every changed DDL file.', 'Replay each migration.', 'Re-apply the manifest.',
    'Apply changed API, RLS, and RPC files in dependency order.', 'ALWAYS re-run migration_actor_links_editor.sql.',
    'Apply the location and completion migrations in timestamp order.', 'REFRESH MATERIALIZED VIEW CONCURRENTLY x;']) {
    assert.throws(() => incremental(book.replace(heading, heading + '\n' + recipe)), /not match/);
  }
  for (const term of ['literal values in the same transaction as the DDL', '### Drift', '](#restore)', 'canonical_upd_opening_period']) {
    assert.throws(() => incremental(book.replaceAll(term, 'missing')), assert.AssertionError);
  }
});
test('historical examples cannot direct an upgrade or a dry run', () => {
  checkInstructions(book);
  for (const recipe of ['node tools/sql/apply.cjs table.sql --dry-run', 'Re-deploy previous SQL revisions.']) {
    assert.throws(() => checkInstructions(book + '\n' + recipe), /not match/);
  }
});

function fresh(source) {
  assert.doesNotMatch(source, /no PROD-only DDL|fresh apply diverges/i);
  assert.match(source, /blank disposable database/i);
  assert.match(source, /cannot detect live-only drift/i);
  // Parse the actual job, never the label or an example in a comment.
  const steps = parseYaml(source).jobs?.['fresh-apply']?.steps;
  assert.ok(Array.isArray(steps), 'missing fresh-apply steps');
  const required = [
    ['ownership', run => run === 'node tools/list-email/init-disposable.mjs --verify-start'],
    ['manifest', run => run === 'psql "$DB_URL" -X -v ON_ERROR_STOP=1 -v ci_defer_routine_guard_install=true -f "Base de donnée DLL et API/ci_fresh_apply.sql"'],
    ['RLS', run => run === 'psql "$DB_URL" -v ON_ERROR_STOP=1 -f "Base de donnée DLL et API/tests/test_rls_initplan_broad_sweep.sql"'],
    ['RGPD', run => /^set -euo pipefail\n/.test(run)
      && /^A=\$\(extract "Base de donnée DLL et API\/schema_unified\.sql" \| md5sum /m.test(run)
      && /^B=\$\(extract "Base de donnée DLL et API\/migration_actor_portal\.sql" \| md5sum /m.test(run)
      && /^if \[ "\$A" != "\$B" \]; then\n +echo [^\n]+\n +exit 1\nfi$/m.test(run)
      && /^if grep -qE .*migration_gdpr_erasure\\\.sql' "Base de donnée DLL et API\/ci_fresh_apply\.sql"; then\n +echo [^\n]+\n +exit 1\nfi$/m.test(run)],
    ['guard', run => run === 'psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f "Base de donnée DLL et API/install_routine_definition_guard.sql"'],
  ];
  let previous = -1;
  for (const [label, matches] of required) {
    const indices = steps.flatMap((step, index) => typeof step?.run === 'string'
      && !Object.hasOwn(step, 'if') && !step['continue-on-error'] && matches(step.run.trim()) ? [index] : []);
    assert.equal(indices.length, 1, 'missing or duplicate required CI step ' + label);
    assert.ok(indices[0] > previous, 'misordered required CI step ' + label);
    previous = indices[0];
  }
}

test('fresh CI covers the checked-in manifest on a blank disposable database only', () => fresh(workflow));

test('incremental links have one real heading in the entire runbook', () => {
  for (const fragment of ['capture', 'rehearsal', 'drift', 'postcheck', 'restore',
    'incremental-update-order', 'empreintes-et-déclaration-exactes-du-garde']) {
    const duplicate = '## ' + fragment.replaceAll('-', ' ').toUpperCase() + '\n';
    assert.throws(() => incremental(duplicate + book), /anchor/);
  }
  assert.throws(() => incremental('## **Capture**\n' + book), /anchor/);
  assert.throws(() => incremental(book.replace('](#rehearsal)', '](#rehearsal-invalid)')), /anchor/);
  assert.throws(() => incremental(book.replace('](#empreintes-et-déclaration-exactes-du-garde)', '](#unknown)')), /anchor/);
  const title = '### Empreintes et déclaration exactes du garde';
  for (const hidden of ['<!--\n' + title + '\n-->', '~~~md\n' + title + '\n~~~']) {
    assert.throws(() => incremental(book.replace(title, hidden)), /anchor/);
    incremental(book + '\n' + hidden);
  }
  assert.throws(() => incremental(book.replace('requires a separate explicit user request',
    'does not require a separate explicit user request')), /restore rule/);
  assert.throws(() => incremental(book.replace('Never disable a guard', 'Disable a guard')), /guard rule/);
});

test('step names, comments and disabled commands cannot satisfy the fresh CI checks', () => {
  for (const marker of ['--verify-start', 'ci_defer_routine_guard_install=true',
    'test_rls_initplan_broad_sweep.sql', 'install_routine_definition_guard.sql']) {
    const run = workflow.split('\n').find(line => line.startsWith('        run: ') && line.includes(marker));
    assert.ok(run, marker);
    for (const replacement of [
      '        # ' + run.trim(),
      '      - name: ' + JSON.stringify(run.trim()) + '\n        run: echo skipped',
      '        if: false\n' + run,
      '        continue-on-error: true\n' + run,
    ]) assert.throws(() => fresh(workflow.replace(run, replacement)), /required CI step/);
  }
  for (const line of ['if [ "$A" != "$B" ]; then', 'if grep -qE ']) {
    assert.throws(() => fresh(workflow.replace(line, '# ' + line)), /required CI step/);
  }
  const runs = workflow.split('\n').filter(line => line.startsWith('        run: psql '));
  const guard = runs.find(line => line.includes('install_routine_definition_guard.sql'));
  const rls = runs.find(line => line.includes('test_rls_initplan_broad_sweep.sql'));
  const swapped = workflow.replace(guard, 'MOVE_GUARD').replace(rls, guard).replace('MOVE_GUARD', rls);
  assert.throws(() => fresh(swapped), /misordered required CI step/);
  assert.throws(() => fresh(workflow.replace('  fresh-apply:', '  other-job:')), /fresh-apply/);
});
