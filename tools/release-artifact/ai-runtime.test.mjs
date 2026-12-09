import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../bertel-tourism-ui/package.json', import.meta.url));
const { parse } = require('yaml');
const expected = {
  BERTEL_AI_MODE: '${BERTEL_AI_MODE:-closed}',
  BERTEL_AI_APPROVED_BASE_URLS: '${BERTEL_AI_APPROVED_BASE_URLS:-[]}',
  AI_BUDGET_ALERT_WEBHOOK_URL: '${AI_BUDGET_ALERT_WEBHOOK_URL:-}',
};
for (const name of ['docker-compose.yml','docker-compose.prebuilt.yml']) {
  test(`${name} passes closed-default AI policy only at server runtime`, () => {
    const compose = parse(readFileSync(new URL(`../../bertel-tourism-ui/${name}`, import.meta.url), 'utf8'));
    const service = compose.services['bertel-tourism-ui'];
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(service.environment[key], value);
      assert.equal(service.build?.args?.[key], undefined);
      assert.equal(Object.keys(service.environment).some(name => name === `NEXT_PUBLIC_${key}`), false);
    }
  });
}
test('AI environment example remains closed and contains no credential default', () => {
  const env = readFileSync(new URL('../../bertel-tourism-ui/.env.example', import.meta.url),'utf8');
  assert.match(env, /^BERTEL_AI_MODE=closed$/m);
  assert.match(env, /^BERTEL_AI_APPROVED_BASE_URLS=\[\]$/m);
  assert.match(env, /^AI_BUDGET_ALERT_WEBHOOK_URL=$/m);
});
