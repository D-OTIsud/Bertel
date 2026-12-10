import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// CI fixture renderer; never use the predecessor definitions as an upgrade.
const capture = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const adminWriters = [
  'api.upsert_ai_provider(uuid,text,text,text,text,integer,boolean,jsonb,text)',
  'api.set_active_ai_provider(uuid)',
  'api.delete_ai_provider(uuid)',
];
const expectedGrants = new Map([
  ...adminWriters.map((signature) => [signature, 'authenticated, service_role']),
  ['api.get_active_ai_provider_secret()', 'service_role'],
  ['api.privileged_mfa_allowed(boolean)', 'authenticated'],
]);

const statements = Array.from(expectedGrants, ([identity, roles]) => {
  const definitions = capture.routines.filter((routine) => routine.identity === identity);
  assert.equal(definitions.length, 1, `Missing or ambiguous reviewed predecessor: ${identity}`);
  const [routine] = definitions;
  assert.equal(routine.owner, 'postgres');
  const acl = [
    'postgres=X/postgres',
    ...roles.split(', ').map((role) => `${role}=X/postgres`),
  ];
  assert.equal(routine.acl, `{${acl.join(',')}}`);
  assert.ok(routine.definition.startsWith(`CREATE OR REPLACE FUNCTION ${identity.split('(')[0]}(`));
  return [
    `${routine.definition.trimEnd()};`,
    `REVOKE ALL ON FUNCTION ${identity} FROM PUBLIC, anon, authenticated, service_role;`,
    `GRANT EXECUTE ON FUNCTION ${identity} TO ${roles};`,
  ].join('\n');
});

process.stdout.write(`BEGIN;
DO $fixture_database$ BEGIN
  IF current_database() <> 'bertel_ai_forward_test'
    OR to_regnamespace('routine_guard') IS NOT NULL
    OR to_regclass('ai_forward_fixture.provider_before') IS NULL THEN
    RAISE EXCEPTION 'Captured AI predecessors are executable only on the synthetic CI fixture before guard installation';
  END IF;
END $fixture_database$;
${statements.join('\n')}
COMMIT;
`);
