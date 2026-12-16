import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { requiredCases } from './image-cases.mjs';
import { caseCounts, combineCases, demoAddress, specs, verifyContainer, verifyRuntime } from './image-runtime.mjs';

const ui = new URL('../../bertel-tourism-ui/', import.meta.url);
const read = path => readFileSync(new URL(path, ui), 'utf8');
const { parse } = createRequire(new URL('package.json', ui))('yaml');
const workflow = parse(read('../.github/workflows/image-runtime.yml'));
const runner = read('../tools/release-artifact/image-runtime.mjs');
const fixture = 'synthetic-image-' + 'a'.repeat(32);
const required = ['demo-smoke', 'create-object-location', 'object-editor', 'local-draft-export',
  'filter-convergence', 'type-routing', 'mobile-shell', 'explorer-map-preview', 'pdf-runtime', 'map-runtime'];

function check(doc, source, paths) {
  assert.deepEqual(doc.on.schedule, [{ cron: '43 5 * * 1' }]);
  assert.ok(Object.hasOwn(doc.on, 'workflow_dispatch'));
  assert.deepEqual(doc.permissions, { contents: 'read' });
  for (const event of ['push', 'pull_request']) {
    assert.deepEqual(doc.on[event].paths.toSorted(), [
      '.github/workflows/image-runtime.yml', 'bertel-tourism-ui/**', 'tools/release-artifact/image-*.mjs',
      'tools/release-artifact/photo-browser.*', 'tools/security/**',
    ]);
  }
  const steps = doc.jobs['node22-alpine'].steps;
  for (const step of steps.filter(step => step.uses)) {
    assert.match(step.uses, /^actions\/[a-z-]+@[0-9a-f]{40}$/);
  }
  assert.equal(steps.find(step => step.uses?.startsWith('actions/checkout@')).with['persist-credentials'], false);
  const commands = steps.map(step => step.run).join('\n');
  for (const token of ['test:maplibre-backport', 'test:tooling-dependencies', 'test:supabase-cli',
    'process-image.test.ts', 'process-image.decoding.test.ts', 'process-document.test.ts',
    'check-native-image-runtime.cjs', 'check-tooling-runtime.cjs', 'image-coverage.test.mjs',
    'bash ../tools/security/scan-image.sh "bertel-image-runtime"', 'bash ../tools/release-artifact/photo-browser.sh bertel-image-runtime',
    'docker network create --internal', 'trap cleanup EXIT', 'docker network rm', 'docker rm -f',
    'docker image inspect', 'docker inspect', 'docker run --pull never', 'test -z "$(docker port', 'NEXT_PUBLIC_ENABLE_DEMO_MODE=true',
    'NEXT_PUBLIC_SUPABASE_URL=https://creation-reference.supabase.co']) {
    assert.ok(commands.includes(token), token);
  }
  assert.match(commands, /image-runtime\.mjs missing[\s\S]+start -e NEXT_PUBLIC_SUPABASE_ANON_KEY=[\s\S]+image-runtime\.mjs browser/);
  assert.match(commands, /start -e NEXT_PUBLIC_SUPABASE_URL= -e NEXT_PUBLIC_SUPABASE_ANON_KEY=\s+node .*image-runtime\.mjs offline[\s\S]+docker rm -f[\s\S]+image-runtime\.mjs browser/);
  assert.doesNotMatch(commands + source, /run-e2e\.mjs|next dev|npm run dev|docker logs|secrets\.|-p 3000:3000/);
  for (const token of ["PLAYWRIGHT_SKIP_WEBSERVER: '1'", 'PLAYWRIGHT_BASE_URL: loopback',
    "BERTEL_IMAGE_TEST: '1'", 'scripts/run-playwright.mjs', '--project=chromium', '--workers=1',
    '--retries=0', '--reporter=json', '/api/health', '/api/ready', '/runtime-config.js', "server.listen(3000, '127.0.0.1')"]) {
    assert.ok(source.includes(token), token);
  }
  const uploads = steps.filter(step => step.uses?.startsWith('actions/upload-artifact'));
  assert.deepEqual(uploads.map(step => step.with.path), [
    '${{ runner.temp }}/bertel-image-vulnerabilities.json',
    '${{ runner.temp }}/image-runtime-summary.json',
  ]);
  assert.equal(uploads[0].if, 'always()');
  assert.match(uploads[0].with.name, /^image-vulnerabilities-/);
  assert.equal(uploads[1].with['if-no-files-found'], 'error');
  assert.ok(commands.includes('if [[ ! -f "$RUNNER_TEMP/image-runtime-summary.json" ]]'));
  assert.match(source, /command === 'browser' \|\| !summary\.passed/);
  assert.deepEqual(paths.toSorted(), required.map(name => name + '.spec.ts').sort());
  assert.equal(JSON.parse(read('package.json')).scripts.playwright, 'node scripts/run-playwright.mjs');
  const config = read('playwright.config.ts');
  assert.match(config, /serviceWorkers: 'block'/);
  assert.ok(config.includes("proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' }"));
  assert.match(read('scripts/check-native-image-runtime.cjs'), /getuid\(\), 1000/);
}

test('both triggers cover the app, launcher and image controls, retaining Alpine proofs', () => {
  check(workflow, runner, specs);
  for (const event of ['push', 'pull_request']) {
    const old = structuredClone(workflow);
    old.on[event].paths = ['bertel-tourism-ui/package*.json', 'bertel-tourism-ui/Dockerfile'];
    assert.throws(() => check(old, runner, specs));
  }
  for (const token of ['scan-image.sh', 'photo-browser.sh', 'check-tooling-runtime.cjs', 'docker network create --internal']) {
    const partial = structuredClone(workflow);
    const job = partial.jobs['node22-alpine'];
    job.steps = job.steps.filter(step => !step.run?.includes(token));
    assert.throws(() => check(partial, runner, specs));
  }
  const unpinned = structuredClone(workflow);
  unpinned.jobs['node22-alpine'].steps[0].uses = 'actions/checkout@v4';
  assert.throws(() => check(unpinned, runner, specs));
  const excessive = structuredClone(workflow);
  excessive.jobs['node22-alpine'].steps.at(-1).with.path = 'bertel-tourism-ui/test-results';
  assert.throws(() => check(excessive, runner, specs));
  assert.throws(() => check(workflow, runner.replace('run-playwright.mjs', 'run-e2e.mjs'), specs));
  for (const missing of specs) assert.throws(() => check(workflow, runner, specs.filter(name => name !== missing)));
});

test('runtime identity rejects an unrelated or restarted demo, even if healthy', () => {
  const id = 'a'.repeat(64);
  const image = 'sha256:' + 'b'.repeat(64);
  verifyContainer(id + ' ' + image + ' true 0\n', id, image);
  for (const bad of [id + ' ' + image + ' false 0', id + ' ' + image + ' true 1',
    'c'.repeat(64) + ' ' + image + ' true 0', id + ' sha256:' + 'd'.repeat(64) + ' true 0']) {
    assert.throws(() => verifyContainer(bad, id, image));
  }
  assert.equal((runner.match(/await inspectContainer\(\)/g) ?? []).length, 2);
});

test('relay refuses public, metadata, loopback and malformed addresses without opening a socket', () => {
  const network = { Name: 'bertel-image-smoke', Internal: true, Driver: 'bridge',
    Containers: { a: { IPv4Address: '172.18.0.2/16' } } };
  assert.equal(demoAddress(network, 'a'), '172.18.0.2');
  assert.throws(() => demoAddress(network, 'b'));
  assert.throws(() => demoAddress({ ...network, Internal: false }, 'a'));
  assert.throws(() => demoAddress({ ...network, Containers: { ...network.Containers, b: {} } }, 'a'));
  for (const address of ['127.0.0.1', '0.0.0.0', '169.254.169.254', '8.8.8.8', '172.32.0.1', '10.example.invalid']) {
    network.Containers.a.IPv4Address = address + '/16';
    assert.throws(() => demoAddress(network, 'a'));
  }
});

test('demo runtime rejects the missing fixture, stale server, wrong mode and injected script', () => {
  const values = {
    NEXT_PUBLIC_SUPABASE_URL: 'https://creation-reference.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: fixture, NEXT_PUBLIC_ENABLE_DEMO_MODE: 'true',
    NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS: 'false',
    NEXT_PUBLIC_MAP_STYLE_CLASSIC: 'https://demotiles.maplibre.org/style.json',
    NEXT_PUBLIC_MAP_STYLE_SATELLITE: 'https://tiles.openfreemap.org/styles/liberty',
    NEXT_PUBLIC_MAP_STYLE_TOPO: 'https://tiles.openfreemap.org/styles/bright',
  };
  const script = read('public/runtime-config.template.js').replace(/\$\{(\w+)\}/g, (_, key) => values[key]);
  const demo = { health: { ok: true, service: 'bertel-tourism-ui' }, ready: { ready: true, mode: 'demo' }, script };
  verifyRuntime(demo, fixture);
  const missing = { ...demo, script: script.replace(fixture, '') };
  const offline = { ...demo, script: missing.script.replace(values.NEXT_PUBLIC_SUPABASE_URL, '') };
  verifyRuntime(offline, fixture, 'offline');
  for (const other of [demo, missing]) assert.throws(() => verifyRuntime(other, fixture, 'offline'));
  assert.throws(() => verifyRuntime(offline, fixture, 'missing'));
  assert.throws(() => verifyRuntime(offline, fixture));
  verifyRuntime(missing, fixture, 'missing');
  assert.throws(() => verifyRuntime(demo, fixture, 'missing'));
  for (const invalid of [missing, { ...demo, health: { ok: false } },
    { ...demo, ready: { ready: true, mode: 'live' } },
    { ...demo, script: script.replace(fixture, 'synthetic-image-' + 'b'.repeat(32)) },
    { ...demo, script: script.replace('NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS: "false"',
      'NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS: "true"') },
    { ...demo, script: script + 'alert(1)' }]) {
    assert.throws(() => verifyRuntime(invalid, fixture), /^Error: Missing demo image evidence$/);
  }
});

test('the Chromium report needs all journey groups and every distinct type even when all reported cases pass', () => {
  const counts = [1, 8, 7, 3, 7, 19, 12, 3, 1, 2];
  assert.deepEqual(required.map(name => requiredCases[name + '.spec.ts'].length), counts);
  const report = { errors: [], suites: required.map((name, i) => ({
    specs: Array.from({ length: counts[i] }, (_, n) => ({
      file: name + '.spec.ts', ok: true, title: requiredCases[name + '.spec.ts'][n],
      tests: [{ projectName: 'chromium', expectedStatus: 'passed', results: [{ status: 'passed' }] }],
    })),
  })) };
  assert.deepEqual(caseCounts(report), Object.fromEntries(required.map((name, i) => [name + '.spec.ts', counts[i]])));
  const needsReference = suite => ['type-routing.spec.ts', 'create-object-location.spec.ts'].includes(suite.specs[0].file);
  const browser = { ...report, suites: report.suites.filter(needsReference) };
  const offline = { ...report, suites: report.suites.filter(suite => !needsReference(suite)) };
  assert.deepEqual({ ...caseCounts(offline, 'offline'), ...caseCounts(browser, 'browser') }, caseCounts(report));
  const prior = { image: 'test-image', cases: caseCounts(offline, 'offline') };
  const creation = caseCounts(browser, 'browser');
  assert.deepEqual(combineCases(prior.image, prior, creation), caseCounts(report));
  assert.throws(() => combineCases('other-image', prior, creation));
  for (const bad of [0, 1, '3', 3.5]) {
    const cases = { ...prior.cases, 'local-draft-export.spec.ts': bad };
    assert.throws(() => combineCases(prior.image, { ...prior, cases }, creation));
  }
  assert.throws(() => combineCases(prior.image, prior, { ...creation, extra: 1 }));
  for (const [phase, group] of [['offline', offline], ['browser', browser]]) {
    assert.throws(() => caseCounts(report, phase));
    for (const missing of group.suites) {
      assert.throws(() => caseCounts({ ...group, suites: group.suites.filter(s => s !== missing) }, phase));
    }
  }
  for (const i of required.keys()) {
    const partial = structuredClone(report);
    partial.suites[i].specs.pop();
    assert.throws(() => caseCounts(partial));
    const replaced = structuredClone(report);
    replaced.suites[i].specs[0].title += ' substitute';
    assert.throws(() => caseCounts(replaced));
  }
  const extra = structuredClone(report);
  const added = structuredClone(extra.suites[2].specs[0]);
  extra.suites[2].specs.push(added);
  assert.throws(() => caseCounts(extra));
  added.title = 'another distinct editor check';
  assert.equal(caseCounts(extra)['object-editor.spec.ts'], 8);
  const duplicate = structuredClone(report);
  duplicate.suites[required.indexOf('type-routing')].specs[0].title = 'ORG';
  assert.throws(() => caseCounts(duplicate));
  for (const results of [[], ['skipped'], ['failed'], ['failed', 'passed']]) {
    const invalid = structuredClone(report);
    invalid.suites[0].specs[0].tests[0].results = results.map(status => ({ status }));
    assert.throws(() => caseCounts(invalid));
  }
});

test('locked Playwright discovers every demo spec and 19 distinct types without starting a server', (t) => {
  const discover = (base, overrides = {}) => spawnSync(process.execPath, [
    'scripts/run-playwright.mjs', 'test', ...specs.map(name => 'tests/e2e/' + name),
    '--project=chromium', '--workers=1', '--retries=0', '--list', '--reporter=json',
  ], {
    cwd: fileURLToPath(ui), encoding: 'utf8',
    env: { ...process.env, BERTEL_IMAGE_TEST: '1', BERTEL_IMAGE_FIXTURE: fixture,
      PLAYWRIGHT_SKIP_WEBSERVER: '1', PLAYWRIGHT_BASE_URL: base, ...overrides },
  });
  assert.equal(discover('https://outside.invalid').status, 1);
  const loopback = 'http://127.0.0.1:3000';
  assert.equal(discover(loopback, { BERTEL_IMAGE_FIXTURE: '' }).status, 1);
  assert.equal(discover(loopback, { PLAYWRIGHT_SKIP_WEBSERVER: '0' }).status, 1);
  const local = discover(loopback);
  assert.equal(local.status, 0);
  const report = JSON.parse(local.stdout);
  const cases = report.suites.flatMap(suite => suite.specs);
  const types = cases.filter(spec => spec.file === 'type-routing.spec.ts');
  const expected = 'RES ITI FMA ASC LOI PCU PNA PSV SPU PRD VIL COM ACT HOT HLO HPA CAMP RVA ORG'.split(' ');
  assert.deepEqual(types.map(spec => spec.title.match(/\b[A-Z]{3,4}\b/)?.[0]).sort(), expected.sort());
  assert.doesNotMatch(read('tests/e2e/creation-fixture.ts') + read('tests/e2e/type-routing.spec.ts'), /waitForTimeout/);
  // Simulate reporter success only to exercise the parser. Discovery itself has no results.
  assert.throws(() => caseCounts(report));
  for (const spec of cases) spec.tests[0].results = [{ status: 'passed' }];
  const discovered = caseCounts(report);
  assert.equal(discovered['type-routing.spec.ts'], 19);
  assert.ok(discovered['filter-convergence.spec.ts'] >= 7);
  assert.ok(discovered['object-editor.spec.ts'] >= 7);
  t.diagnostic(`Discovered ${cases.length} Chromium cases across ${Object.keys(discovered).length} specs (list only)`);
  const partial = structuredClone(report);
  const editor = partial.suites.find(suite => suite.specs.some(spec => spec.file === 'object-editor.spec.ts'));
  editor.specs.splice(6);
  assert.throws(() => caseCounts(partial));
  const first = cases[0].tests[0];
  for (const outcomes of [['skipped'], ['failed'], ['failed', 'passed']]) {
    first.results = outcomes.map(status => ({ status }));
    assert.throws(() => caseCounts(report));
  }
});
