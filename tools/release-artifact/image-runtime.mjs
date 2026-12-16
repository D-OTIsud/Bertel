// Test-only verifier for the isolated demo container.
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { connect, createServer, isIPv4 } from 'node:net';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { requiredCases } from './image-cases.mjs';

const ui = fileURLToPath(new URL('../../bertel-tourism-ui/', import.meta.url));
const loopback = 'http://127.0.0.1:3000';
const template = readFileSync(new URL('../../bertel-tourism-ui/public/runtime-config.template.js', import.meta.url), 'utf8');
export const specs = [
  'demo-smoke', 'create-object-location', 'object-editor', 'local-draft-export', 'filter-convergence',
  'type-routing', 'mobile-shell', 'explorer-map-preview', 'pdf-runtime', 'map-runtime',
].map(name => name + '.spec.ts');

function requireProof(condition) {
  if (!condition) throw new Error('Missing demo image evidence');
}

export function verifyRuntime({ health, ready, script }, fixture, phase = 'browser') {
  requireProof(['browser', 'missing', 'offline'].includes(phase));
  requireProof(/^synthetic-image-[a-f0-9]{32}$/.test(fixture));
  requireProof(health.ok === true && health.service === 'bertel-tourism-ui');
  requireProof(ready.ready === true && ready.mode === 'demo');
  // Compare data only. Never evaluate JS received from the server in the host process.
  const expected = template
    .replace('$' + '{NEXT_PUBLIC_SUPABASE_URL}', phase === 'offline' ? '' : 'https://creation-reference.supabase.co')
    .replace('$' + '{NEXT_PUBLIC_SUPABASE_ANON_KEY}', phase === 'browser' ? fixture : '')
    .replace('$' + '{NEXT_PUBLIC_ENABLE_DEMO_MODE}', 'true')
    .replace('$' + '{NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS}', 'false')
    .replace('$' + '{NEXT_PUBLIC_MAP_STYLE_CLASSIC}', 'https://demotiles.maplibre.org/style.json')
    .replace('$' + '{NEXT_PUBLIC_MAP_STYLE_SATELLITE}', 'https://tiles.openfreemap.org/styles/liberty')
    .replace('$' + '{NEXT_PUBLIC_MAP_STYLE_TOPO}', 'https://tiles.openfreemap.org/styles/bright');
  requireProof(expected.includes(phase === 'browser' ? fixture : 'NEXT_PUBLIC_SUPABASE_ANON_KEY: ""'));
  requireProof(expected.includes('NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS: "false"'));
  requireProof(!expected.includes('${') && script === expected);
}

async function observe() {
  async function get(path) {
    const response = await fetch(loopback + path, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    requireProof(response.status === 200);
    return response;
  }
  for (let attempt = 0; attempt < 30; attempt++) {
    let response;
    try { response = await get('/api/health'); }
    catch {
      await delay(1000);
      continue;
    }
    return {
      health: await response.json(),
      ready: await (await get('/api/ready')).json(),
      script: await (await get('/runtime-config.js')).text(),
    };
  }
  throw new Error('Demo image startup timed out');
}

export function phaseSpecs(phase) {
  requireProof(['all', 'offline', 'browser'].includes(phase));
  if (phase === 'all') return specs;
  const creation = ['create-object-location.spec.ts', 'type-routing.spec.ts'];
  return specs.filter(name => creation.includes(name) === (phase === 'browser'));
}

export function caseCounts(report, phase = 'all') {
  const expected = phaseSpecs(phase);
  const counts = {};
  const types = new Set('RES ITI FMA ASC LOI PCU PNA PSV SPU PRD VIL COM ACT HOT HLO HPA CAMP RVA ORG'.split(' '));
  const seen = new Set();
  function visit(suite) {
    for (const spec of suite.specs) {
      requireProof(expected.includes(spec.file) && spec.ok && spec.tests.length === 1);
      const identity = JSON.stringify([spec.file, spec.title]);
      requireProof(typeof spec.title === 'string' && spec.title.length > 0 && !seen.has(identity));
      seen.add(identity);
      if (spec.file === 'type-routing.spec.ts') {
        requireProof(types.delete(spec.title.match(/\b[A-Z]{3,4}\b/)?.[0]));
      }
      const [test] = spec.tests;
      requireProof(test.projectName === 'chromium' && test.expectedStatus === 'passed' &&
        test.results.length === 1 && test.results[0].status === 'passed');
      counts[spec.file] = (counts[spec.file] ?? 0) + 1;
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  requireProof(report.errors.length === 0);
  for (const suite of report.suites) visit(suite);
  requireProof(phase === 'offline' || types.size === 0);
  for (const name of expected) {
    requireProof(requiredCases[name].every(title => seen.has(JSON.stringify([name, title]))));
  }
  validateCounts(counts, phase);
  return counts;
}

function validateCounts(counts, phase) {
  // A filtered or truncated report cannot certify untouched journeys.
  const minimum = {
    'demo-smoke.spec.ts': 1, 'create-object-location.spec.ts': 8, 'object-editor.spec.ts': 7,
    'local-draft-export.spec.ts': 3, 'filter-convergence.spec.ts': 7, 'type-routing.spec.ts': 19,
    'mobile-shell.spec.ts': 12, 'explorer-map-preview.spec.ts': 3, 'pdf-runtime.spec.ts': 1, 'map-runtime.spec.ts': 2,
  };
  const expected = phaseSpecs(phase);
  requireProof(Object.keys(counts).length === expected.length && expected.every(name =>
    Object.hasOwn(counts, name) && Number.isSafeInteger(counts[name]) && counts[name] >= minimum[name]));
}

export function combineCases(image, prior, creation) {
  requireProof(prior.image === image);
  validateCounts(prior.cases, 'offline');
  validateCounts(creation, 'browser');
  return { ...prior.cases, ...creation };
}

// Read the destination from the isolated Docker network, never from a caller's URL or IP.
export function demoAddress(network, container) {
  requireProof(network.Name === 'bertel-image-smoke' && network.Internal === true && network.Driver === 'bridge');
  requireProof(Object.keys(network.Containers).length === 1 && Object.hasOwn(network.Containers, container));
  const [ip] = network.Containers[container].IPv4Address.split('/');
  requireProof(isIPv4(ip) && /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(ip));
  return ip;
}

// Docker can ignore -p on an internal-only bridge. Expose just this container's
// socket to local Chromium and fail on an occupied port before any HTTP request.
function bridge(ip) {
  return createServer(client => {
    const upstream = connect(3000, ip);
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.on('close', () => upstream.destroy());
    client.pipe(upstream).pipe(client);
  });
}

export function verifyContainer(snapshot, expectedId, image) {
  requireProof(/^[a-f0-9]{64}$/.test(expectedId) && /^sha256:[a-f0-9]{64}$/.test(image));
  requireProof(snapshot.trim() === [expectedId, image, 'true', '0'].join(' '));
}

async function run() {
  const { BERTEL_IMAGE_ID: image, BERTEL_IMAGE_FIXTURE: fixture,
    BERTEL_DEMO_CONTAINER: container, BERTEL_DEMO_NETWORK: network } = process.env;
  const command = process.argv[2];
  const output = process.env.RUNNER_TEMP;
  requireProof(typeof output === 'string' && isAbsolute(output));
  requireProof(/^sha256:[a-f0-9]{64}$/.test(image));
  requireProof(/^synthetic-image-[a-f0-9]{32}$/.test(fixture));
  requireProof([container, network].every(id => /^[a-f0-9]{64}$/.test(id)));
  requireProof(['missing', 'offline', 'browser'].includes(command));
  const summary = { image, mode: 'demo', stage: command + '-setup', passed: false };
  requireProof(!process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT);
  const inspectContainer = async () => {
    const record = await promisify(execFile)('docker', ['container', 'inspect', '--format',
      '{{.Id}} {{.Image}} {{.State.Running}} {{.RestartCount}}', container]);
    verifyContainer(record.stdout, container, image);
  };
  await inspectContainer();
  const inspect = await promisify(execFile)('docker', ['network', 'inspect', network]);
  const [observed] = JSON.parse(inspect.stdout);
  requireProof(observed.Id === network);
  const server = bridge(demoAddress(observed, container));
  try {
    server.listen(3000, '127.0.0.1');
    await once(server, 'listening');
    const data = await observe();
    if (command === 'missing') {
      verifyRuntime(data, fixture, 'missing');
      let rejected = false;
      try { verifyRuntime(data, fixture); } catch { rejected = true; }
      requireProof(rejected);
      summary.passed = true;
      return;
    }
    verifyRuntime(data, fixture, command);
    summary.stage = command;
    const result = await promisify(execFile)(process.execPath, [
      'scripts/run-playwright.mjs', 'test', ...phaseSpecs(command).map(name => 'tests/e2e/' + name),
      '--project=chromium', '--workers=1', '--retries=0', '--reporter=json',
    ], {
      cwd: ui, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, PLAYWRIGHT_SKIP_WEBSERVER: '1', PLAYWRIGHT_BASE_URL: loopback, BERTEL_IMAGE_TEST: '1' },
    });
    // Keep diagnostics, response bodies, screenshots and browser logs out of public CI.
    summary.cases = caseCounts(JSON.parse(result.stdout), command);
    await inspectContainer();
    const receipt = join(output, fixture + '-offline.json');
    if (command === 'offline') {
      writeFileSync(receipt, JSON.stringify({ image, cases: summary.cases }), { flag: 'wx' });
    } else {
      const prior = JSON.parse(readFileSync(receipt, 'utf8'));
      summary.cases = combineCases(image, prior, summary.cases);
    }
    summary.passed = true;
  } finally {
    server.close();
    const safe = JSON.stringify(summary);
    if (command === 'browser' || !summary.passed) {
      writeFileSync(join(output, 'image-runtime-summary.json'), safe + '\n', { flag: 'wx' });
    }
    console.log(safe);
  }
}

if (typeof import.meta.main !== 'boolean') throw new Error('Node with import.meta.main support required');
if (import.meta.main) {
  try { await run(); }
  catch {
    console.error('Demo runtime check failed');
    process.exitCode = 1;
  }
}
