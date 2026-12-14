// tests/bridge.test.js
// Prometheus Bridge Regression Tests
// Run: node tests/bridge.test.js
// Requires: bridge server running on 127.0.0.1:4321

const fs = require('fs');
const path = require('path');
const os = require('os');

const BASE = process.env.BRIDGE_URL || 'http://127.0.0.1:4321';
// Same folder the bridge uses (server/config-home.js), so Windows and Linux both work.
// BRIDGE_TOKEN overrides everything (handy for CI).
let TOKEN_FILE = path.join(os.homedir(), '.config', 'qwen-cockpit', 'bridge-token');
try { TOKEN_FILE = path.join(require('../server/config-home').configDir(), 'bridge-token'); } catch (e) { }

let TOKEN = String(process.env.BRIDGE_TOKEN || '').trim();
if (!TOKEN) {
  try {
    TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  } catch (e) {
    console.error('❌ Could not read bridge token from', TOKEN_FILE, '(set BRIDGE_TOKEN to override)');
    process.exit(1);
  }
}

const AUTH = { 'X-Bridge-Token': TOKEN, 'Content-Type': 'application/json' };
let passed = 0, failed = 0, total = 0;

function assert(cond, msg) { if (!cond) throw new Error(msg); }

async function test(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (e) {
    console.error(`  ❌ ${name}`);
    console.error(`     ${e.message}`);
    failed++;
  }
}

(async () => {
  console.log('\n🧪 Prometheus Bridge Regression Tests');
  console.log(`   Target: ${BASE}`);
  console.log(`   Token:  ${TOKEN.slice(0, 8)}...\n`);

  // Resolve the bridge's working directory for path-dependent tests
  let projectCwd = '';
  try {
    const infoRes = await fetch(`${BASE}/info`, { headers: AUTH });
    if (infoRes.ok) {
      const info = await infoRes.json();
      projectCwd = info.cwd || '';
    }
  } catch (e) { /* will fail in auth tests below */ }

  // ── Health & Auth ──────────────────────────────────────────────
  console.log('📡 Health & Authentication');

  await test('GET /health returns 200', async () => {
    const res = await fetch(`${BASE}/health`);
    assert(res.status === 200, `Expected 200, got ${res.status}`);
  });

  await test('GET /health returns version 4', async () => {
    const res = await fetch(`${BASE}/health`);
    const data = await res.json();
    assert(data.version === 4, `Expected version 4, got ${data.version}`);
  });

  await test('GET /info without token returns 401', async () => {
    const res = await fetch(`${BASE}/info`);
    assert(res.status === 401, `Expected 401, got ${res.status}`);
  });

  await test('GET /info with valid token returns 200 + cwd', async () => {
    const res = await fetch(`${BASE}/info`, { headers: AUTH });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const data = await res.json();
    assert(typeof data.cwd === 'string' && data.cwd.length > 0, 'Missing cwd');
  });

  // ── Project Tree ───────────────────────────────────────────────
  console.log('\n🌲 Project Tree');

  await test('GET /tree with valid cwd returns tree', async () => {
    const res = await fetch(
      `${BASE}/tree?cwd=${encodeURIComponent(projectCwd)}&depth=2`,
      { headers: AUTH }
    );
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const data = await res.json();
    assert(typeof data.tree === 'string' && data.tree.length > 0, 'Empty tree');
  });

  await test('GET /tree with invalid cwd returns 400', async () => {
    const res = await fetch(
      `${BASE}/tree?cwd=/nonexistent/path/xyz&depth=2`,
      { headers: AUTH }
    );
    assert(res.status === 400, `Expected 400, got ${res.status}`);
  });

  // ── File Read ──────────────────────────────────────────────────
  console.log('\n📄 File Read');

  await test('POST /read with valid file returns content', async () => {
    // Dynamically find a guaranteed existing file from the project tree
    const treeRes = await fetch(`${BASE}/tree?cwd=${encodeURIComponent(projectCwd)}&depth=1`, { headers: AUTH });
    const treeData = await treeRes.json();
    const firstFile = (treeData.tree || '').split('\n').find(l => l && !l.endsWith('/') && !l.includes(' '));
    
    if (!firstFile) throw new Error('No file found in tree to test read');

    const res = await fetch(`${BASE}/read`, {
      method: 'POST', headers: AUTH,
      body: JSON.stringify({ path: firstFile, cwd: projectCwd })
    });
    assert(res.status === 200, `Expected 200, got ${res.status} (Tried reading: ${firstFile})`);
    const data = await res.json();
    assert(typeof data.content === 'string' && data.content.length > 0, 'Empty content');
  });

  await test('POST /read with path traversal returns 403', async () => {
    const res = await fetch(`${BASE}/read`, {
      method: 'POST', headers: AUTH,
      body: JSON.stringify({ path: '../../etc/passwd', cwd: projectCwd })
    });
    assert(res.status === 403, `Expected 403, got ${res.status}`);
  });

  await test('POST /read with hidden file returns 403', async () => {
    const res = await fetch(`${BASE}/read`, {
      method: 'POST', headers: AUTH,
      body: JSON.stringify({ path: '.git/config', cwd: projectCwd })
    });
    assert(res.status === 403, `Expected 403, got ${res.status}`);
  });

  // ── Command Execution ──────────────────────────────────────────
  console.log('\n⚙️  Command Execution');

  await test('POST /run with allowed command succeeds', async () => {
    const res = await fetch(`${BASE}/run`, {
      method: 'POST', headers: AUTH,
      body: JSON.stringify({ command: 'echo hello_prometheus', cwd: projectCwd })
    });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const data = await res.json();
    assert(data.code === 0, `Expected exit 0, got ${data.code}`);
    assert(data.stdout.includes('hello_prometheus'), 'Missing stdout');
  });

  await test('POST /run with dangerous command returns 403', async () => {
    const res = await fetch(`${BASE}/run`, {
      method: 'POST', headers: AUTH,
      body: JSON.stringify({ command: 'sudo rm -rf /', cwd: projectCwd })
    });
    assert(res.status === 403, `Expected 403, got ${res.status}`);
    const data = await res.json();
    assert(data.blocked === true, 'Expected blocked flag');
  });

  await test('POST /run with forbidden chars returns 403', async () => {
    const res = await fetch(`${BASE}/run`, {
      method: 'POST', headers: AUTH,
      body: JSON.stringify({ command: 'echo hello && echo world', cwd: projectCwd })
    });
    assert(res.status === 403, `Expected 403, got ${res.status}`);
  });

  await test('POST /run with non-whitelisted command returns 403', async () => {
    const res = await fetch(`${BASE}/run`, {
      method: 'POST', headers: AUTH,
      body: JSON.stringify({ command: 'reboot', cwd: projectCwd })
    });
    assert(res.status === 403, `Expected 403, got ${res.status}`);
  });

  // ── Plugins ────────────────────────────────────────────────────
  console.log('\n🧩 Plugins');

  await test('GET /plugins returns plugin list', async () => {
    const res = await fetch(`${BASE}/plugins`, { headers: AUTH });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const data = await res.json();
    assert(Array.isArray(data.plugins), 'Expected plugins array');
  });

  await test('GET /plugins without token returns 401', async () => {
    const res = await fetch(`${BASE}/plugins`);
    assert(res.status === 401, `Expected 401, got ${res.status}`);
  });

  await test('GET /api/tools without token returns 401', async () => {
    const res = await fetch(`${BASE}/api/tools`);
    assert(res.status === 401, `Expected 401, got ${res.status}`);
  });

  await test('GET /api/tools with token returns a tools array', async () => {
    const res = await fetch(`${BASE}/api/tools`, { headers: AUTH });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const data = await res.json();
    assert(Array.isArray(data.tools), 'Expected tools array');
  });

  await test('Unknown static file returns 404, not index.html', async () => {
    const res = await fetch(`${BASE}/js/does-not-exist.js`);
    assert(res.status === 404, `Expected 404, got ${res.status}`);
  });

  await test('Plugin source route refuses node_modules', async () => {
    const res = await fetch(`${BASE}/plugin/mcp-filesystem/node_modules/x.js`);
    assert(res.status === 400, `Expected 400, got ${res.status}`);
  });

  // ── Static File Serving ────────────────────────────────────────
  console.log('\n🌐 Static File Serving');

  await test('GET / returns Forge HTML', async () => {
    const res = await fetch(`${BASE}/`);
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const text = await res.text();
    assert(text.includes('<!doctype html>') || text.includes('<html'), 'Not HTML');
  });

  await test('GET /css/style.css returns CSS', async () => {
    const res = await fetch(`${BASE}/css/style.css`);
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const ct = res.headers.get('content-type') || '';
    assert(ct.includes('css'), `Expected CSS content-type, got ${ct}`);
  });

  await test('GET /js/core/parser.js returns JavaScript', async () => {
    const res = await fetch(`${BASE}/js/core/parser.js`);
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const ct = res.headers.get('content-type') || '';
    assert(ct.includes('javascript'), `Expected JS content-type, got ${ct}`);
  });

  // ── File Write + additional directories (Phase 18) ─────────────
  console.log('\n📝 File Write (Phase 18 permissions)');

  const writeRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prom-write-root-')));
  const extraDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prom-write-extra-')));
  async function postWrite(body) {
    const res = await fetch(`${BASE}/write`, {
      method: 'POST', headers: AUTH, body: JSON.stringify(body)
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  }

  await test('POST /write relative path still lands under cwd (regression)', async () => {
    const r = await postWrite({ cwd: writeRoot, path: 'rel.txt', content: 'relative-ok' });
    assert(r.status === 200 && r.data.ok === true, `Expected ok, got ${r.status}: ${JSON.stringify(r.data)}`);
    assert(fs.readFileSync(path.join(writeRoot, 'rel.txt'), 'utf8') === 'relative-ok', 'file not under cwd');
  });

  await test('POST /write absolute path in an additional directory lands THERE', async () => {
    const target = path.join(extraDir, 'out.txt');
    const r = await postWrite({ cwd: writeRoot, path: target, content: 'outside-ok', additionalDirectories: [extraDir] });
    assert(r.status === 200 && r.data.ok === true, `Expected ok, got ${r.status}: ${JSON.stringify(r.data)}`);
    assert(fs.existsSync(target), 'file did not land in the additional directory');
    assert(fs.readFileSync(target, 'utf8') === 'outside-ok', 'wrong content');
    const nested = path.join(writeRoot, target.slice(1));
    assert(!fs.existsSync(nested), 'file was nested under cwd instead');
  });

  await test('POST /write absolute path with no additionalDirectories is refused (with reason)', async () => {
    const r = await postWrite({ cwd: writeRoot, path: path.join(extraDir, 'nope.txt'), content: 'x' });
    assert(r.status === 403, `Expected 403, got ${r.status}: ${JSON.stringify(r.data)}`);
    assert(/outside/i.test(r.data.error || ''), 'error does not say outside: ' + r.data.error);
  });

  await test('POST /write absolute path outside the listed directories is refused (with reason)', async () => {
    const stray = path.join(os.tmpdir(), 'prom-write-stray-' + Date.now(), 'x.txt');
    const r = await postWrite({ cwd: writeRoot, path: stray, content: 'x', additionalDirectories: [extraDir] });
    assert(r.status === 403, `Expected 403, got ${r.status}: ${JSON.stringify(r.data)}`);
    assert(/outside/i.test(r.data.error || ''), 'error does not say outside: ' + r.data.error);
  });

  await test('POST /write rejects a non-absolute additionalDirectories entry (with reason)', async () => {
    const r = await postWrite({ cwd: writeRoot, path: path.join(extraDir, 'v.txt'), content: 'x', additionalDirectories: ['relative/path'] });
    assert(r.status === 400, `Expected 400, got ${r.status}: ${JSON.stringify(r.data)}`);
    assert(/absolute/i.test(r.data.error || ''), 'error does not say absolute: ' + r.data.error);
  });

  await test('POST /write still refuses ".." (regression)', async () => {
    const r = await postWrite({ cwd: writeRoot, path: '../escape.txt', content: 'x' });
    assert(r.status === 403, `Expected 403, got ${r.status}`);
    assert(/\.\./.test(r.data.error || ''), 'error does not mention ..: ' + r.data.error);
  });

  // ── File Read + additional directories (Phase 18) ──────────────
  console.log('\n📄 File Read (Phase 18 permissions)');

  async function postRead(body) {
    const res = await fetch(`${BASE}/read`, {
      method: 'POST', headers: AUTH, body: JSON.stringify(body)
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  }

  await test('POST /read absolute path in an additional directory returns content', async () => {
    const target = path.join(extraDir, 'read-me.txt');
    fs.writeFileSync(target, 'outside-read-ok');
    const r = await postRead({ cwd: writeRoot, path: target, additionalDirectories: [extraDir] });
    assert(r.status === 200, `Expected 200, got ${r.status}: ${JSON.stringify(r.data)}`);
    assert(r.data.content === 'outside-read-ok', 'wrong content: ' + r.data.content);
  });

  await test('POST /read absolute outside path with no additionalDirectories is refused (with reason)', async () => {
    const r = await postRead({ cwd: writeRoot, path: path.join(extraDir, 'read-me.txt') });
    assert(r.status === 403, `Expected 403, got ${r.status}: ${JSON.stringify(r.data)}`);
    assert(/outside/i.test(r.data.error || ''), 'error does not say outside: ' + r.data.error);
  });

  await test('POST /read absolute path outside the listed directories is refused (with reason)', async () => {
    const stray = path.join(os.tmpdir(), 'prom-read-stray-' + Date.now() + '.txt');
    fs.writeFileSync(stray, 'x');
    try {
      const r = await postRead({ cwd: writeRoot, path: stray, additionalDirectories: [extraDir] });
      assert(r.status === 403, `Expected 403, got ${r.status}: ${JSON.stringify(r.data)}`);
      assert(/outside/i.test(r.data.error || ''), 'error does not say outside: ' + r.data.error);
    } finally { try { fs.rmSync(stray, { force: true }); } catch (e) { } }
  });

  await test('POST /read still refuses a dotfile inside an additional directory (with reason)', async () => {
    fs.writeFileSync(path.join(extraDir, '.secret'), 'hidden');
    const r = await postRead({ cwd: writeRoot, path: path.join(extraDir, '.secret'), additionalDirectories: [extraDir] });
    assert(r.status === 403, `Expected 403, got ${r.status}: ${JSON.stringify(r.data)}`);
    assert(/hidden|dot/i.test(r.data.error || ''), 'error does not say dot file: ' + r.data.error);
  });

  await test('POST /read relative path still reads under cwd (regression)', async () => {
    fs.writeFileSync(path.join(writeRoot, 'rel-read.txt'), 'relative-read-ok');
    const r = await postRead({ cwd: writeRoot, path: 'rel-read.txt' });
    assert(r.status === 200, `Expected 200, got ${r.status}: ${JSON.stringify(r.data)}`);
    assert(r.data.content === 'relative-read-ok', 'wrong content');
  });

  try { fs.rmSync(writeRoot, { recursive: true, force: true }); } catch (e) { }
  try { fs.rmSync(extraDir, { recursive: true, force: true }); } catch (e) { }

  // ── Updater (routes only; no GitHub calls, no token changes) ───
  console.log('\n⬆️  Updater');

  let savedRepo = null, savedAuto = null;
  try {
    const s = await (await fetch(`${BASE}/update/status`, { headers: AUTH })).json();
    savedRepo = s.config.repo; savedAuto = s.config.autoCheck;
  } catch (e) { }

  await test('GET /update/status without token returns 401', async () => {
    const res = await fetch(`${BASE}/update/status`);
    assert(res.status === 401, `Expected 401, got ${res.status}`);
  });

  await test('GET /update/status returns config + current version, never secrets', async () => {
    const res = await fetch(`${BASE}/update/status`, { headers: AUTH });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const d = await res.json();
    assert(typeof d.current === 'string' && /^\d+\.\d+\.\d+/.test(d.current), 'bad current version');
    assert(typeof d.config.repo === 'string' && d.config.repo.includes('/'), 'bad repo');
    assert(typeof d.config.hasToken === 'boolean', 'hasToken must be a boolean, never the token');
    assert(!JSON.stringify(d).includes(TOKEN), 'bridge token leaked in update status');
  });

  await test('POST /update/config without token returns 401', async () => {
    const res = await fetch(`${BASE}/update/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert(res.status === 401, `Expected 401, got ${res.status}`);
  });

  await test('POST /update/config rejects an invalid repo (400)', async () => {
    const res = await fetch(`${BASE}/update/config`, { method: 'POST', headers: AUTH, body: JSON.stringify({ repo: 'not a repo!!' }) });
    assert(res.status === 400, `Expected 400, got ${res.status}`);
  });

  await test('POST /update/config normalizes a full GitHub URL', async () => {
    const res = await fetch(`${BASE}/update/config`, { method: 'POST', headers: AUTH, body: JSON.stringify({ repo: 'https://github.com/octocat/Hello-World/tree/main' }) });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const d = await res.json();
    assert(d.config.repo === 'octocat/Hello-World', 'repo not normalized: ' + d.config.repo);
  });

  await test('POST /update/config rejects a token with whitespace (400)', async () => {
    const res = await fetch(`${BASE}/update/config`, { method: 'POST', headers: AUTH, body: JSON.stringify({ token: 'bad token' }) });
    assert(res.status === 400, `Expected 400, got ${res.status}`);
  });

  await test('POST /update/prepare without token returns 401', async () => {
    const res = await fetch(`${BASE}/update/prepare`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert(res.status === 401, `Expected 401, got ${res.status}`);
  });

  // Restore the user's real updater config. (A repo change clears lastCheck — harmless.)
  if (savedRepo !== null) {
    try {
      await fetch(`${BASE}/update/config`, { method: 'POST', headers: AUTH, body: JSON.stringify({ repo: savedRepo, autoCheck: savedAuto }) });
    } catch (e) { }
  }

  // ── Summary ────────────────────────────────────────────────────
  console.log(`\n${'═'.repeat(50)}`);
  console.log(`  Results: ${passed}/${total} passed, ${failed} failed`);
  console.log(`${'═'.repeat(50)}\n`);

  process.exit(failed > 0 ? 1 : 0);
})();