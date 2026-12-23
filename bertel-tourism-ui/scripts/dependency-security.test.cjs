const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { once } = require('node:events');

const root = path.resolve(process.env.DEPENDENCY_TEST_PROJECT_ROOT || path.join(__dirname, '..'));
const fromProject = createRequire(path.join(root, 'package.json'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const fixed = { 'cross-spawn': '7.1.1', ws: '8.23.1' };

test('Storybook can render errors and format HTML with the installed selector and DOM utilities', () => {
  // The legacy selector expects a different DOM adapter. Check the real
  // rendering path because importing both libraries alone misses the mismatch.
  const fromPlugin = createRequire(fromProject.resolve('html-webpack-plugin'));
  const PrettyError = fromPlugin('pretty-error');
  assert.match(new PrettyError().render(new Error('Bertel fixture')), /Bertel fixture/);
  const fromSerializer = createRequire(fromProject.resolve('jest-serializer-html'));
  const format = fromSerializer('diffable-html');
  assert.match(format('<main><b>Bertel</b></main>'), /<b>\s*Bertel\s*<\/b>/);
});

test('both the project and Jest parse HTML with their own jsdom installation', () => {
  const fromEnvironment = createRequire(fromProject.resolve('jest-environment-jsdom'));
  for (const resolve of [fromProject, fromEnvironment]) {
    const { JSDOM } = resolve('jsdom');
    const dom = new JSDOM('<main>Réunion &amp; Sud</main>');
    try {
      assert.equal(dom.window.document.querySelector('main').textContent, 'Réunion & Sud');
    } finally {
      dom.window.close();
    }
  }
});

test('every locked copy and actual parent resolves the reviewed security versions', () => {
  for (const [name, version] of Object.entries(fixed)) {
    const copies = Object.entries(lock.packages).filter(([key]) => key.endsWith(`/node_modules/${name}`) || key === `node_modules/${name}`);
    assert.ok(copies.length > 0, `Missing locked ${name}`);
    for (const [key, pkg] of copies) assert.equal(pkg.version, version, key);
    for (const [key, pkg] of Object.entries(lock.packages)) {
      if (!pkg.dependencies?.[name]) continue;
      const fromParent = createRequire(path.join(root, key, 'package.json'));
      assert.equal(fromParent(`${name}/package.json`).version, version, `${key} resolves ${name}`);
    }
  }
});

test('corrected cross-spawn preserves ordinary argument boundaries', { timeout: 10000 }, () => {
  const spawn = fromProject('cross-spawn');
  const args = ['hello world', 'plain-value', 'équipement'];
  const result = spawn.sync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', ...args], { encoding: 'utf8', timeout: 5000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), args);
});

test('corrected ws retains ordinary local client/server messages', { timeout: 10000 }, async (t) => {
  const { WebSocket, WebSocketServer } = fromProject('ws');
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(() => { for (const client of server.clients) client.terminate(); server.close(); });
  server.on('connection', (socket) => socket.on('message', (message) => socket.send(message)));
  await once(server, 'listening');
  const client = new WebSocket(`ws://127.0.0.1:${server.address().port}`);
  t.after(() => client.terminate());
  await once(client, 'open');
  const reply = once(client, 'message');
  client.send('ordinary compatibility message');
  const [message] = await reply;
  assert.equal(message.toString(), 'ordinary compatibility message');
  client.close();
  await once(client, 'close');
});
