import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateEnvironment } from './disposable.mjs';
import { classifyStartupFailure } from './startup-failure.mjs';

const workdir = validateEnvironment(process.env);
assert.ok(readFileSync(resolve(workdir, '.bertel-current-rights-disposable'), 'utf8').trim() === 'BERTEL_CURRENT_RIGHTS_DISPOSABLE_V1', 'owned CI stack marker required');
// Optional CI-only resource reduction. No Auth, PostgREST, Storage, Realtime or
// database service can be excluded through this input.
const exclusions = (process.env.CURRENT_RIGHTS_START_EXCLUDE ?? '').split(',').filter(Boolean);
assert.ok(exclusions.every(name => ['studio', 'logflare', 'vector', 'edge-runtime', 'supavisor'].includes(name)), 'invalid disposable service exclusion');
const args = ['start', '--workdir', workdir];
if (exclusions.length) args.push('--exclude', exclusions.join(','));
try {
  // Native startup normally prints generated keys. Keep raw streams in memory.
  execFileSync('supabase', args, {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, maxBuffer: 32 * 1024 * 1024,
  });
} catch (error) {
  const diagnostic = { category: classifyStartupFailure(error) };
  if (Number.isInteger(error?.status)) diagnostic.exitStatus = error.status;
  // Inspect process state only, never container environments or raw service logs.
  try {
    const ids = execFileSync('docker', ['ps', '-aq', '--filter', 'name=supabase_.*_bertel'], { encoding: 'utf8', windowsHide: true }).trim().split(/\s+/).filter(Boolean);
    if (ids.length) {
      const states = execFileSync('docker', ['inspect', '--format', '{{json .State}}', ...ids], { encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024 }).trim().split('\n').map(line => JSON.parse(line));
      diagnostic.containers = states.length;
      diagnostic.oomKilled = states.filter(state => state.OOMKilled === true).length;
      diagnostic.unhealthy = states.filter(state => state.Health?.Status === 'unhealthy').length;
      diagnostic.exited = states.filter(state => state.Status === 'exited').length;
    }
  } catch { diagnostic.containerState = 'unavailable'; }
  console.error('Disposable Supabase startup diagnostic:', JSON.stringify(diagnostic));
  throw new Error('Disposable Supabase startup failed; raw output withheld because it can contain local keys');
}
console.log('Disposable Supabase stack started; generated keys withheld.');
