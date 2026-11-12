// tests/bridge.test.js
// Prometheus Bridge Regression Tests
// Run: node tests/bridge.test.js
// Requires: bridge server running on 127.0.0.1:4321

const fs = require('fs');
const path = require('path');
const os = require('os');

const BASE = process.env.BRIDGE_URL || 'http://127.0.0.1:4321';
const TOKEN_FILE = path.join(os.homedir(), '.config', 'qwen-cockpit', 'bridge-token');

let TOKEN;
try {
  TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
} catch (e) {
  console.error('❌ Could not read bridge token from', TOKEN_FILE);
  process.exit(1);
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

  await test('POST /run executes a node one-liner (PTY or pipe, bash or cmd)', async () => {
    const res = await fetch(`${BASE}/run`, {
      method: 'POST', headers: AUTH,
      body: JSON.stringify({ command: 'node -e "console.log(\'engine_ok\')"', cwd: projectCwd })
    });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const data = await res.json();
    assert(data.code === 0, `Expected exit 0, got ${data.code}`);
    assert(data.stdout.includes('engine_ok'), `Missing engine_ok in stdout: "${data.stdout}"`);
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

  // ── Summary ────────────────────────────────────────────────────
  console.log(`\n${'═'.repeat(50)}`);
  console.log(`  Results: ${passed}/${total} passed, ${failed} failed`);
  console.log(`${'═'.repeat(50)}\n`);

  process.exit(failed > 0 ? 1 : 0);
})();