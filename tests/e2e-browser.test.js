// tests/e2e-browser.test.js
// OCM end-to-end: REAL /v1 facade over HTTP + REAL chrome-driver + a FAKE AI tab.
// No browser, no Qwen, no tokens. Run: node tests/e2e-browser.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const Fastify = require(require.resolve('fastify', { paths: [path.join(__dirname, '..', 'server')] }));
const facade = require('../server/v1-facade');
const createDriver = require('../server/chrome-driver');

const TOKEN = 'e2e-bridge-token';
const TOOLS = ['read', 'write', 'edit', 'shell'];
const PROVIDERS = [{ id: 'qwen', label: 'Qwen', url: 'https://chat.qwen.ai/', capabilities: { projects: true }, models: [{ id: 'ModelA' }, { id: 'ModelB' }], modelSelect: { trigger: '.wms-trigger', triggerText: '.wms-trigger__text', option: '.wms-list__item[role="option"]', optionName: '.wms-list__name-text', more: '.wms-more-entry' } }];
const BUILD_REPLY = [
  'STATUS: READY', 'SUMMARY: I will create the file, patch it and run it.', '',
  'FILES:', 'FILE: a.js', '```js', 'const a = 1;', '```', '',
  'PATCHES:', '```patch', 'FILE: a.js', 'FIND:', 'const a = 1;', 'REPLACE:', 'const a = 2;', '```', '',
  'COMMANDS:', '```bash', 'node a.js', '```'
].join('\n');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('ok - ' + name); passed++; }
  catch (e) { console.error('FAIL - ' + name + '\n  ' + (e && e.message)); failed++; }
}

// ---- the fake AI tab: stands in for the extension + content script ----
const tab = { id: 77, prompts: [], script: [], docks: 0, dockedProject: null, dockFail: false, models: [], newChats: 0, navigations: [], captureStatus: 'complete', leaked: 0 };
let driver;
const later = (m) => setImmediate(() => driver.handleExt(m));
function resetTab(script) {
  tab.prompts.length = 0; tab.script = (script || []).slice();
  tab.docks = 0; tab.dockedProject = null; tab.dockFail = false;
  tab.models.length = 0; tab.newChats = 0; tab.navigations.length = 0;
  tab.captureStatus = 'complete'; tab.leaked = 0;
}
const nextReply = () => tab.script.length ? tab.script.shift() : 'STATUS: DONE\nSUMMARY: (no scripted reply left)';

driver = createDriver({
  providers: PROVIDERS,
  hasExt: () => true,
  pushToForge: (e) => { if (!facade.onDriverEvent(e) && String(e.requestId || '').startsWith('facade_')) tab.leaked++; },
  sendToExt: (m) => {
    if (m.action === 'OPEN_TAB') { later({ action: 'TAB_OPENED', agentId: m.agentId, tabId: tab.id, url: m.url }); later({ action: 'SESSION_STATE_CHANGED', tabId: tab.id, state: 'ready' }); return; }
    if (m.action === 'DOCK_SETUP') {
      tab.docks++; tab.dockedProject = m.project;
      later({ action: 'CMD_RESULT', requestId: m.requestId, ok: true });
      later(tab.dockFail ? { action: 'DOCK_PROGRESS', tabId: tab.id, stage: 'failed', detail: 'no such project' }
        : { action: 'DOCK_PROGRESS', tabId: tab.id, stage: 'ready', detail: 'Project "' + m.project + '" ready' });
      return;
    }
    if (m.action === 'SESSION_PROBE') { later({ action: 'CMD_RESULT', requestId: m.requestId, ok: true, supported: true, newSession: true }); return; }
    if (m.action === 'SELECT_MODEL') { tab.models.push(m.model); later({ action: 'CMD_RESULT', requestId: m.requestId, ok: true, model: m.model }); return; }
    if (m.action === 'NEW_CHAT') { tab.newChats++; later({ action: 'CMD_RESULT', requestId: m.requestId, ok: true }); return; }
    if (m.action === 'NAVIGATE_TAB') { tab.navigations.push(m.url); later({ action: 'CMD_RESULT', requestId: m.requestId, ok: true, finalUrl: m.url }); return; }
    if (m.action === 'INJECT_PROMPT') {
      tab.prompts.push(m.prompt);
      later({ action: 'RESPONSE_SCRAPED', tabId: tab.id, requestId: m.requestId, text: nextReply(), captureStatus: tab.captureStatus, pageUrl: 'https://chat.qwen.ai/c/e2e' });
      return;
    }
  }
});
facade.attachDriver(driver);

(async () => {
  const app = Fastify({ logger: false });
  app.addHook('preHandler', async (request, reply) => {
    if (request.method === 'OPTIONS') return;
    if (request.url.split('?')[0] === '/health') return;
    if (String(request.headers['x-bridge-token'] || '') !== TOKEN) return reply.code(401).send({ error: 'Invalid or missing bridge token.' });
  });
  app.get('/health', async () => ({ status: 'ok' }));
  facade.register(app, { providers: PROVIDERS });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const base = 'http://127.0.0.1:' + app.server.address().port;

  const hdr = (session, project, kind) => Object.assign(
    { 'X-Prometheus-Transport': 'browser', 'X-Prometheus-Session': session, 'X-Prometheus-Kind': kind || 'primary' },
    project ? { 'X-Prometheus-Project': project } : {});
  async function post(body, headers) {
    const res = await fetch(base + '/v1/chat/completions', {
      method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json', 'X-Bridge-Token': TOKEN }, headers || {}),
      body: JSON.stringify(body)
    });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { }
    return { status: res.status, json, text, headers: res.headers };
  }
  // Plays opencode: run each tool call, feed the result back, repeat until it stops.
  async function agentLoop(session, userText, opts) {
    const o = opts || {}; const fs = new Map(); const executed = [];
    let history = [{ role: 'system', content: 'PROJECT RULES' }, { role: 'user', content: userText }];
    for (let step = 0; step < 12; step++) {
      const r = await post({ model: o.model || 'qwen/default', messages: history, tools: TOOLS.map((n) => ({ type: 'function', function: { name: n } })) }, hdr(session, o.project, o.kind));
      if (r.status !== 200) return { ok: false, status: r.status, error: r.json, executed, history, fs };
      const choice = r.json.choices[0], msg = choice.message;
      history.push(msg);
      if (!msg.tool_calls || !msg.tool_calls.length) return { ok: true, text: msg.content, executed, history, fs, finish: choice.finish_reason };
      for (const tc of msg.tool_calls) {
        const name = tc.function.name, args = JSON.parse(tc.function.arguments);
        let result = 'ok';
        if (o.onCall) result = o.onCall(name, args, fs);
        else if (name === 'write') { fs.set(args.path, args.content); result = 'wrote ' + args.path; }
        else if (name === 'edit') { fs.set(args.path, String(fs.get(args.path) || '').replace(args.oldString, args.newString)); result = 'edited ' + args.path; }
        else if (name === 'shell') result = 'exit 0';
        else if (name === 'read') result = fs.get(args.path) || '(missing)';
        executed.push({ name, args, result });
        history.push({ role: 'tool', tool_call_id: tc.id, content: result });
      }
    }
    throw new Error('the agent loop never finished');
  }

  await test('the facade refuses a request with no bridge token', async () => {
    const res = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'qwen/default', messages: [{ role: 'user', content: 'x' }] }) });
    assert.strictEqual(res.status, 401);
  });
  await test('model discovery lists the provider models', async () => {
    const j = await (await fetch(base + '/v1/models', { headers: { 'X-Bridge-Token': TOKEN } })).json();
    assert(j.data.some((m) => m.id === 'qwen/ModelA'), JSON.stringify(j));
  });
  await test('without the browser opt-in nothing reaches the AI tab', async () => {
    resetTab([]);
    const r = await post({ model: 'qwen/default', messages: [{ role: 'user', content: 'hermetic' }] }, { 'X-Prometheus-Session': 'e2e-optin' });
    assert.strictEqual(r.status, 200);
    assert(/skeleton/i.test(r.json.choices[0].message.content));
    assert.strictEqual(tab.prompts.length, 0);
  });
  await test('write, edit and shell run in order; the chat shows only the summary', async () => {
    resetTab([BUILD_REPLY, 'STATUS: DONE\nSUMMARY: All three steps ran.']);
    const r = await agentLoop('e2e-order', 'build it', { project: 'C:/Users/Picka/Desktop/test project' });
    assert(r.ok, JSON.stringify(r.error));
    assert.deepStrictEqual(r.executed.map((x) => x.name), ['write', 'edit', 'shell']);
    assert.strictEqual(r.fs.get('a.js'), 'const a = 2;');
    assert.strictEqual(r.text, 'All three steps ran.');
    assert.strictEqual(tab.prompts.length, 2, 'browser submissions: ' + tab.prompts.length);
    assert(tab.prompts[0].includes('PROJECT RULES'), 'fresh prompt lost the system text');
    assert(tab.prompts[1].includes('ACTION REPORT'), 'the action report never reached the tab');
    assert.strictEqual(tab.dockedProject, 'test project');
    assert.strictEqual(tab.leaked, 0, 'facade events leaked to Forge');
  });
  await test('a failed action stops the batch and reports what never ran', async () => {
    resetTab([BUILD_REPLY, 'STATUS: DONE\nSUMMARY: Stopped after the write failed.']);
    const r = await agentLoop('e2e-fail', 'build it', { project: 'test project', onCall: (n) => n === 'write' ? 'Error: permission denied' : 'ok' });
    assert(r.ok, JSON.stringify(r.error));
    assert.deepStrictEqual(r.executed.map((x) => x.name), ['write']);
    assert(/NOT RUN/.test(tab.prompts[1]), tab.prompts[1]);
  });
  await test('a second session opens its own fresh chat by docking', async () => {
    resetTab(['STATUS: DONE\nSUMMARY: first.', 'STATUS: DONE\nSUMMARY: second.']);
    await agentLoop('e2e-s1', 'one', { project: 'alpha' });
    const before = tab.docks;
    await agentLoop('e2e-s2', 'two', { project: 'beta' });
    assert.strictEqual(tab.docks, before + 1);
    assert.strictEqual(tab.dockedProject, 'beta');
  });
  await test('a stringified object is never used as a project name', async () => {
    resetTab(['STATUS: DONE\nSUMMARY: ok.']);
    await agentLoop('e2e-objname', 'hi', { project: '[object Object]' });
    assert.notStrictEqual(tab.dockedProject, '[object Object]');
  });
  await test('an identical retry never submits the prompt twice', async () => {
    resetTab(['STATUS: DONE\nSUMMARY: once.']);
    const body = { model: 'qwen/default', messages: [{ role: 'user', content: 'only once' }], tools: TOOLS.map((n) => ({ function: { name: n } })) };
    const h = hdr('e2e-dedup', 'test project');
    assert.strictEqual((await post(body, h)).status, 200);
    assert.strictEqual((await post(body, h)).status, 200);
    assert.strictEqual(tab.prompts.length, 1, 'submitted twice');
  });
  await test('a failed capture is a 502 and the retry does not re-submit', async () => {
    resetTab(['STATUS: DONE\nSUMMARY: never arrives.']); tab.captureStatus = 'failed';
    const body = { model: 'qwen/default', messages: [{ role: 'user', content: 'lose me' }], tools: TOOLS.map((n) => ({ function: { name: n } })) };
    const h = hdr('e2e-failcap', 'test project');
    assert.strictEqual((await post(body, h)).status, 502);
    assert.strictEqual((await post(body, h)).status, 502);
    assert.strictEqual(tab.prompts.length, 1);
  });
  await test('a partial capture never becomes file writes', async () => {
    resetTab([BUILD_REPLY]); tab.captureStatus = 'partial';
    const r = await agentLoop('e2e-partial', 'build it', { project: 'test project' });
    assert.strictEqual(r.ok, false); assert.strictEqual(r.status, 502);
    assert.strictEqual(r.executed.length, 0);
  });
  await test('a title request never reaches the coding tab', async () => {
    resetTab([]);
    const r = await post({ model: 'qwen/default', messages: [{ role: 'user', content: 'name this chat' }] }, hdr('e2e-title', 'test project', 'title'));
    assert(/auxiliary/i.test(r.json.choices[0].message.content));
    assert.strictEqual(tab.prompts.length, 0);
  });
  await test('compaction returns the summary; the next turn starts fresh', async () => {
    resetTab(['## Objective\nbuild a', 'STATUS: DONE\nSUMMARY: resumed.']);
    const c = await post({ model: 'qwen/default', messages: [{ role: 'user', content: 'summarize' }] }, hdr('e2e-compact', 'test project', 'compaction'));
    assert(/Objective/.test(c.json.choices[0].message.content));
    const before = tab.docks;
    await agentLoop('e2e-compact', 'continue', { project: 'test project' });
    assert(tab.docks > before, 'no fresh chat after compaction');
  });
  await test('a question reply shows the summary and questions, never the protocol', async () => {
    resetTab(['STATUS: NEED_INFO\nSUMMARY: I need one decision.\nQUESTIONS:\nWhich engine?\nMACHINE BLOCK:\n```json\n{"status":"NEED_INFO","questions":["Which engine?"]}\n```']);
    const r = await agentLoop('e2e-question', 'build a game', { project: 'test project' });
    assert(r.ok, JSON.stringify(r.error));
    assert.strictEqual(r.text.replace(/\n{2,}/g, '\n'), 'I need one decision.\nWhich engine?');
    assert(!/STATUS:|QUESTIONS:|MACHINE BLOCK:|```/.test(r.text), 'protocol leaked: ' + r.text);
  });
  await test('streaming returns SSE that ends with [DONE]', async () => {
    resetTab(['STATUS: DONE\nSUMMARY: streamed.']);
    const res = await fetch(base + '/v1/chat/completions', {
      method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json', 'X-Bridge-Token': TOKEN }, hdr('e2e-stream', 'test project')),
      body: JSON.stringify({ model: 'qwen/default', stream: true, messages: [{ role: 'user', content: 'stream me' }], tools: TOOLS.map((n) => ({ function: { name: n } })) })
    });
    assert.strictEqual(res.status, 200);
    assert(/text\/event-stream/.test(res.headers.get('content-type') || ''));
    const text = await res.text();
    assert(text.includes('[DONE]') && text.includes('streamed.'), text);
  });
  await test('choosing a site model selects it on the page once', async () => {
    resetTab(['STATUS: DONE\nSUMMARY: model ok.']);
    await agentLoop('e2e-model', 'hi', { project: 'test project', model: 'qwen/ModelB' });
    assert.deepStrictEqual(tab.models, ['ModelB']);
  });
  await test('a failed dock is an honest error and sends nothing', async () => {
    resetTab(['STATUS: DONE\nSUMMARY: unreachable.']); tab.dockFail = true;
    const r = await agentLoop('e2e-dockfail', 'hi', { project: 'test project' });
    assert.strictEqual(r.ok, false); assert.strictEqual(r.status, 502);
    assert.strictEqual(tab.prompts.length, 0);
  });

  await app.close();
  console.log('\n' + passed + '/' + (passed + failed) + ' passed');
  process.exit(failed ? 1 : 0);
})();