import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyStartupFailure } from './startup-failure.mjs';
test('startup diagnostics emit only fixed categories even when CLI output contains secrets', () => {
  for (const [input, expected] of [
    ['no space left on device', 'disk_capacity'], ['out of memory', 'memory_capacity'],
    ['toomanyrequests: 429', 'registry_rate_limit'], ['manifest unknown', 'image_unavailable'],
    ['TLS handshake timeout', 'network_transport'], ['container is unhealthy', 'service_health'],
    ['database initialization failed', 'database_initialization'], ['operation timed out', 'startup_timeout'],
    ['unknown failure', 'unclassified'],
  ]) {
    const category = classifyStartupFailure({ stderr: Buffer.from(input + ' secret-key https://private.invalid/?token=secret') });
    assert.equal(category, expected);
    assert.ok(!category.includes('secret') && !category.includes('http'));
  }
  assert.equal(classifyStartupFailure({ code: 'ETIMEDOUT' }), 'startup_timeout');
});
