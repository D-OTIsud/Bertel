const assert = require('node:assert/strict');
const sharp = require('sharp');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

async function main() {
  assert.equal(process.getuid(), 1000, 'the final image must run as the node user');
  assert.equal(process.versions.node.split('.')[0], '22');
  const alpine = fs.readFileSync('/etc/alpine-release', 'utf8').trim();
  assert.match(alpine, /^3\.24\./, 'the final image must use the reviewed Alpine 3.24 branch');
  const installedPackages = new Map(fs.readFileSync('/lib/apk/db/installed', 'utf8').split(/\n\n/)
    .map((record) => [record.match(/^P:(.+)$/m)?.[1], record.match(/^V:(.+)$/m)?.[1]]));
  const osPackages = {};
  for (const [name, floor] of Object.entries({ busybox: '1.37.0-r32', 'busybox-binsh': '1.37.0-r32',
    ssl_client: '1.37.0-r32', libcrypto3: '3.5.10-r0', libssl3: '3.5.10-r0', zlib: '1.4-r0' })) {
    const version = installedPackages.get(name);
    assert.ok(version, `Missing runtime OS package: ${name}`);
    const comparison = execFileSync('/sbin/apk', ['version', '-t', version, floor], { encoding: 'utf8' }).trim();
    assert.ok(comparison === '=' || comparison === '>', `Runtime OS security floor not met: ${name}-${version}`);
    osPackages[name] = version;
  }
  assert.equal(sharp.versions.sharp, '0.35.5');
  for (const name of ['npm', 'npx', 'corepack', 'yarn', 'yarnpkg', 'pnpm', 'pnpx']) {
    assert.ok(!fs.existsSync(`/usr/local/bin/${name}`), `Unexpected runtime package manager: ${name}`);
  }
  for (const name of ['npm', 'corepack']) {
    assert.ok(!fs.existsSync(`/usr/local/lib/node_modules/${name}`), `Unexpected global dependency tree: ${name}`);
  }
  assert.equal(execFileSync('envsubst', { input: '${BERTEL_RUNTIME_PROBE}', encoding: 'utf8',
    env: { ...process.env, BERTEL_RUNTIME_PROBE: 'runtime-template-ready' } }), 'runtime-template-ready');
  execFileSync('/bin/sh', ['-c', 'command -v wget >/dev/null']);
  for (const format of ['jpeg', 'png', 'webp']) {
    const encoded = await sharp({ create: { width: 8, height: 6, channels: 3, background: '#235678' } })
      .toFormat(format).toBuffer();
    const decoded = await sharp(encoded).jpeg().toBuffer({ resolveWithObject: true });
    assert.equal(decoded.info.width, 8);
    assert.equal(decoded.info.height, 6);
    assert.equal(decoded.info.format, 'jpeg');
  }
  console.log(JSON.stringify({ node: process.versions.node, alpine, osPackages, codecs: sharp.versions, formats: ['jpeg', 'png', 'webp'] }));
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
