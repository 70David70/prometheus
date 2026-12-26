// tests/v1-dock.test.js
// Fresh chat via project docking (Qwen has projects). Fake extension, no browser, no AI.
// Run: node tests/v1-dock.test.js
const assert = require('assert');
const facade = require('../server/v1-facade');
const createDriver = require('../server/chrome-driver');
const TOOLS = ['read', 'write', 'edit', 'shell'];
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('ok - ' + name); passed++; }
  catch (e) { console.error('FAIL - ' + name + '\n' + e.message); failed++; }
}
(async () => {
  let docks = 0, dockFail = false, dockedProject = null; const sent = [];
  let driver;
  const later = (m) => setImmediate(() => driver.handleExt(m));
  driver = createDriver({
    providers: [{ id: 'qwen', label: 'Qwen', url: 'https://chat.qwen.ai/', capabilities: { projects: true }, models: [] }],
    hasExt: () => true,
    pushToForge: (e) => { facade.onDriverEvent(e); },
    sendToExt: (m) => {
      if (m.action === 'OPEN_TAB') { later({ action: 'TAB_OPENED', agentId: m.agentId, tabId: 60, url: m.url }); later({ action: 'SESSION_STATE_CHANGED', tabId: 60, state: 'ready' }); }
      if (m.action === 'DOCK_SETUP') {
        docks++; dockedProject = m.project;
        later({ action: 'CMD_RESULT', requestId: m.requestId, ok: true });
        later(dockFail
          ? { action: 'DOCK_PROGRESS', tabId: 60, stage: 'failed', detail: 'no such project' }
          : { action: 'DOCK_PROGRESS', tabId: 60, stage: 'ready', detail: 'Project "' + m.project + '" ready' });
      }
      if (m.action === 'SESSION_PROBE') { later({ action: 'CMD_RESULT', requestId: m.requestId, ok: true, supported: true, newSession: true }); }
      if (m.action === 'INJECT_PROMPT') { sent.push(m.prompt); later({ action: 'RESPONSE_SCRAPED', tabId: 60, requestId: m.requestId, text: 'STATUS: DONE\nSUMMARY: ok', captureStatus: 'complete' }); }
    }
  });
  facade.attachDriver(driver);
  let route;
  facade.register({ get() {}, post(p, o, h) { route = h; } }, { providers: [{ id: 'qwen' }] });
  async function call(session, messages, project) {
    let code = 200, out;
    const reply = { header() {}, code(c) { code = c; return this; }, send(x) { out = x; return x; }, raw: { on() {}, writableEnded: false } };
    const r = await route({
      body: { model: 'qwen/default', messages, tools: TOOLS.map((n) => ({ function: { name: n } })) },
      headers: { 'x-prometheus-transport': 'browser', 'x-prometheus-session': session, 'x-prometheus-kind': 'primary', 'x-opencode-project': project }
    }, reply);
    return { code, body: r || out };
  }

  await test('a projects provider opens a fresh chat by docking the project', async () => {
    const r = await call('dock-A', [{ role: 'user', content: 'build it' }], 'my proj');
    assert.strictEqual(r.code, 200, JSON.stringify(r.body));
    assert.strictEqual(docks, 1, 'dock count');
    assert.strictEqual(sent.length, 1, 'prompt count');
  });
  await test('a second session docks again for its own fresh chat', async () => {
    await call('dock-B', [{ role: 'user', content: 'other' }], 'my proj');
    assert.strictEqual(docks, 2, 'dock count');
  });
  await test('a path-shaped project header is reduced to the folder name', async () => {
    await call('dock-D', [{ role: 'user', content: 'y' }], 'C:/Users/Picka/Desktop/test project');
    assert.strictEqual(dockedProject, 'test project', 'dockedProject=' + dockedProject);
  });
  await test('a failed dock is an honest error and sends nothing', async () => {
    dockFail = true;
    const before = sent.length;
    const r = await call('dock-C', [{ role: 'user', content: 'x' }], 'my proj');
    assert.strictEqual(r.code, 502, JSON.stringify(r.body));
    assert.strictEqual(sent.length, before, 'a prompt was sent despite the failed dock');
    dockFail = false;
  });

  console.log('\n' + passed + '/' + (passed + failed) + ' passed');
  process.exit(failed ? 1 : 0);
})();