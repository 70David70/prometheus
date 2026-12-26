// tests/opencode-engine.test.js
// Engine policy: no processes, no network, no AI. Run: node tests/opencode-engine.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const engine = require('../server/opencode-engine');
const C = engine.CONTRACT;

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('ok - ' + name); passed++; }
  catch (e) { console.error('FAIL - ' + name + '\n  ' + (e && e.message)); failed++; }
}

const POSIX_BIN = path.join('/tools', C.executableNames.default[0]);
const io = (over) => Object.assign({
  platform: 'linux',
  env: { PATH: '/tools' },
  exists: (p) => p === POSIX_BIN,
  run: async () => ({ code: 0, stdout: 'opencode ' + C.knownGoodVersion + '\n', stderr: '' })
}, over || {});

(async () => {
  await test('the contract is coherent', () => {
    assert(C.modes[C.defaultMode], 'default mode missing from the table');
    assert(engine.atLeast(C.knownGoodVersion, C.minimumVersion), 'known-good is below the floor');
    assert(C.executableNames.default.length > 0, 'no default executable names');
  });
  await test('version comparison is numeric, not lexical', () => {
    assert.strictEqual(engine.atLeast('2.10.0', '2.6.6'), true);
    assert.strictEqual(engine.atLeast('2.6.10', '2.6.6'), true);
    assert.strictEqual(engine.atLeast('3.0.0', '2.6.6'), true);
    assert.strictEqual(engine.atLeast('2.6.5', '2.6.6'), false);
    assert.strictEqual(engine.atLeast('1.99.99', '2.6.6'), false);
  });
  await test('a prerelease of the floor does not satisfy it', () => {
    assert.strictEqual(engine.atLeast('2.6.6-beta.1', '2.6.6'), false);
    assert.strictEqual(engine.atLeast('2.6.6', '2.6.6'), true);
    assert.strictEqual(engine.atLeast('2.7.0-rc.1', '2.6.6'), true);
  });
  await test('junk never satisfies a floor', () => {
    for (const v of ['', null, undefined, 'abc', '2.6']) assert.strictEqual(engine.atLeast(v, '2.6.6'), false, String(v));
  });
  await test('the default mode comes from the contract', async () => {
    const r = await engine.resolve(io());
    assert.strictEqual(r.mode, C.defaultMode);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.compatible, true);
    assert.strictEqual(r.bin, POSIX_BIN);
  });
  await test('an unknown mode refuses honestly', async () => {
    const r = await engine.resolve(io({ mode: 'banana' }));
    assert.strictEqual(r.ok, false);
    assert(/Unknown engine mode/.test(r.reason), r.reason);
  });
  await test('unimplemented modes refuse instead of silently falling back', async () => {
    for (const mode of Object.keys(C.modes).filter((m) => !C.modes[m].implemented)) {
      const r = await engine.resolve(io({ mode }));
      assert.strictEqual(r.ok, false, mode);
      assert.strictEqual(r.bin, undefined, mode + ' resolved a binary anyway');
      assert(/not available yet/.test(r.reason), mode);
    }
  });
  await test('the env override wins over PATH', async () => {
    const r = await engine.resolve(io({
      env: { PATH: '/tools', [C.binEnvOverride]: '/custom/opencode' },
      exists: (p) => p === '/custom/opencode'
    }));
    assert.strictEqual(r.bin, '/custom/opencode');
    assert.strictEqual(r.source, 'env');
  });
  await test('PATH discovery picks the first existing executable', async () => {
    const second = path.join('/second', C.executableNames.default[0]);
    const r = await engine.resolve(io({
      env: { PATH: ['/first', '/second'].join(path.delimiter) },
      exists: (p) => p === second
    }));
    assert.strictEqual(r.bin, second);
    assert.strictEqual(r.source, 'path');
  });
  await test('Windows prefers the .cmd shim over the extensionless script', async () => {
    const dir = 'C:\\npm';
    const r = await engine.resolve(io({ platform: 'win32', env: { PATH: dir }, exists: () => true }));
    assert.strictEqual(r.bin, path.join(dir, C.executableNames.win32[0]));
  });
  await test('no engine found is an honest result, not a throw', async () => {
    const r = await engine.resolve(io({ exists: () => false }));
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.compatible, false);
    assert(r.reason.includes(C.binEnvOverride), r.reason);
  });
  await test('an older engine is reported, not hidden', async () => {
    const r = await engine.resolve(io({ run: async () => ({ code: 0, stdout: '2.0.0', stderr: '' }) }));
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.compatible, false);
    assert(r.reason.includes('2.0.0') && r.reason.includes(C.minimumVersion), r.reason);
  });
  await test('the version is read from stderr too', async () => {
    const r = await engine.resolve(io({ run: async () => ({ code: 0, stdout: '', stderr: C.knownGoodVersion }) }));
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.version, C.knownGoodVersion);
  });
  await test('an unreadable version is an honest failure', async () => {
    const r = await engine.resolve(io({ run: async () => ({ code: 0, stdout: 'no numbers here', stderr: '' }) }));
    assert.strictEqual(r.ok, false);
    assert(/version/i.test(r.reason), r.reason);
  });
  await test('a failing version command surfaces its error', async () => {
    const r = await engine.resolve(io({ run: async () => ({ code: 3, stdout: '', stderr: 'boom' }) }));
    assert.strictEqual(r.ok, false);
    assert(/boom/.test(r.reason), r.reason);
  });
  await test('a hung version command times out honestly', async () => {
    const r = await engine.resolve(io({ run: async () => ({ code: null, stdout: '', stderr: '', timedOut: true }) }));
    assert.strictEqual(r.ok, false);
    assert(/in time/.test(r.reason), r.reason);
  });
  await test('the status route reports the verdict and refuses an unknown mode', async () => {
    let route;
    engine.register({ get(p, h) { route = h; } }, { resolve: (o) => engine.resolve(io(o)) });
    const a = await route({ query: {} });
    assert.strictEqual(a.defaultMode, C.defaultMode);
    assert(Array.isArray(a.modes) && a.modes.length, 'modes not listed');
    assert.strictEqual(a.ok, true);
    const b = await route({ query: { mode: 'banana' } });
    assert.strictEqual(b.ok, false);
  });

  console.log('\n' + passed + '/' + (passed + failed) + ' passed');
  process.exit(failed ? 1 : 0);
})();