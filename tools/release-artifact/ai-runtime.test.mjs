import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Native Compose config only: no app dependencies, daemon, container or provider.
const temporaryRoot = await realpath(tmpdir());
const folder = await mkdtemp(join(temporaryRoot, 'bertel-ai-runtime-test-'));
const dockerConfig = join(folder, 'docker-config');
await mkdir(dockerConfig);
await writeFile(join(dockerConfig, 'config.json'), '{}\n');
const isolatedEnvironment = {};
for (const key of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP']) {
  if (process.env[key] !== undefined) isolatedEnvironment[key] = process.env[key];
}
Object.assign(isolatedEnvironment, { DOCKER_CONFIG: dockerConfig, COMPOSE_DISABLE_ENV_FILE: '1' });
const fixture = {
  SOURCE_COMMIT: 'a'.repeat(40),
  NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic-supabase.example.invalid',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-public-placeholder',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-placeholder',
};
const aiKeys = ['BERTEL_AI_MODE', 'BERTEL_AI_APPROVED_BASE_URLS', 'AI_BUDGET_ALERT_WEBHOOK_URL'];

async function render(name, extra = {}) {
  const envFile = join(folder, 'synthetic.env');
  await writeFile(envFile, `${Object.entries({ ...fixture, ...extra }).map(([key, value]) => `${key}=${value}`).join('\n')}\n`);
  const file = fileURLToPath(new URL(`../../bertel-tourism-ui/${name}`, import.meta.url));
  const result = spawnSync('docker', ['compose', '--project-name', 'bertel-ai-runtime-contract',
    '--project-directory', folder, '--env-file', envFile, '-f', file, 'config', '--format', 'json'], {
    cwd: folder, env: isolatedEnvironment, encoding: 'utf8', timeout: 15000,
    maxBuffer: 1024 * 1024, shell: false,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `native Compose config required: ${result.stderr}`);
  return JSON.parse(result.stdout).services['bertel-tourism-ui'];
}

after(async () => {
  const actual = await realpath(folder);
  assert.equal(dirname(actual), temporaryRoot);
  assert.ok(basename(actual).startsWith('bertel-ai-runtime-test-'));
  await rm(actual, { recursive: true, force: true });
});

for (const name of ['docker-compose.yml', 'docker-compose.prebuilt.yml']) {
  test(`${name} defaults AI closed and forwards reviewed policy only at server runtime`, async () => {
    const closed = await render(name);
    assert.equal(closed.environment.BERTEL_AI_MODE, 'closed');
    assert.equal(closed.environment.BERTEL_AI_APPROVED_BASE_URLS, '[]');
    assert.equal(closed.environment.AI_BUDGET_ALERT_WEBHOOK_URL, '');
    const policy = {
      BERTEL_AI_MODE: 'admin_test',
      BERTEL_AI_APPROVED_BASE_URLS: '["https://synthetic-reviewed.example.invalid/v1"]',
      AI_BUDGET_ALERT_WEBHOOK_URL: 'https://synthetic-alert.example.invalid',
    };
    const configured = await render(name, policy);
    for (const key of aiKeys) {
      assert.equal(configured.environment[key], policy[key]);
      assert.equal(configured.build?.args?.[key], undefined);
      assert.equal(configured.environment[`NEXT_PUBLIC_${key}`], undefined);
    }
  });
}
test('AI environment example remains closed and contains no credential default', () => {
  const env = readFileSync(new URL('../../bertel-tourism-ui/.env.example', import.meta.url),'utf8');
  assert.match(env, /^BERTEL_AI_MODE=closed$/m);
  assert.match(env, /^BERTEL_AI_APPROVED_BASE_URLS=\[\]$/m);
  assert.match(env, /^AI_BUDGET_ALERT_WEBHOOK_URL=$/m);
});

test('legacy B1 pins AI closed and receives no current-image financial or destination parameters', async () => {
  const service = await render('docker-compose.b1-closed.yml', {
    BERTEL_AI_MODE: 'open', BERTEL_AI_APPROVED_BASE_URLS: '["https://synthetic-reviewed.example.invalid/v1"]',
    AI_BUDGET_ALERT_WEBHOOK_URL: 'https://synthetic-alert.example.invalid', AI_BUDGET_DAILY_LIMIT_MICROUSD: '123456789',
  });
  assert.equal(service.environment.BERTEL_AI_MODE, 'closed');
  assert.equal(service.environment.BERTEL_AI_APPROVED_BASE_URLS, undefined);
  assert.equal(Object.keys(service.environment).some(key => key.startsWith('AI_BUDGET_')), false);
  assert.equal(service.build, undefined);
});
