// tests/v1-actions.test.js
// OCM-04: translator, batch cursor, fresh prompt, and a full loop through the real
// chrome-driver with a scripted extension. No browser, no AI. Run: node tests/v1-actions.test.js
const assert = require('assert');
const { planTurn, createCursor } = require('../server/v1-actions');
const { buildFreshPrompt } = require('../server/v1-prompt');
const { hashMessages } = require('../server/v1-session-mapper');
const facade = require('../server/v1-facade');
const createDriver = require('../server/chrome-driver');

const TOOLS = ['read', 'write', 'edit', 'shell'];
const REPLY = [
  'STATUS: READY', 'SUMMARY: making the file', '',
  'FILES:', 'FILE: a.js', '```js', 'const a = 1;', '```', '',
  'PATCHES:', '```patch', 'FILE: a.js', 'FIND:', 'const a = 1;', 'REPLACE:', 'const a = 2;', '```', '',
  'COMMANDS:', '```bash', 'node a.js', '```'
].join('\n');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('✅ ' + name); passed++; }
  catch (e) { console.error('❌ ' + name + '\n   ' + e.message); failed++; }
}
const result = (call, content) => [
  { role: 'assistant', content: null, tool_calls: [{ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] },
  { role: 'tool', tool_call_id: call.id, content }
];

(async () => {
  await test('planTurn orders write, edit, shell with opencode v2 argument names', () => {
    const p = planTurn(REPLY, TOOLS);
    assert.deepStrictEqual(p.calls.map((c) => c.name), ['write', 'edit', 'shell']);
    assert.strictEqual(p.calls[0].args.path, 'a.js');
    assert.strictEqual(p.calls[1].args.oldString, 'const a = 1;');
    assert.strictEqual(p.calls[2].args.command, 'node a.js');
  });
  await test('a reply that asks to read files runs only the reads', () => {
    const p = planTurn(REPLY + '\n\n```json\n{"status":"READY","read_files":["b.js:10-20"]}\n```', TOOLS);
    assert.deepStrictEqual(p.calls.map((c) => c.name), ['read']);
    assert.deepStrictEqual(p.calls[0].args, { path: 'b.js', offset: 10, limit: 11 });
  });
  await test('a block without a file name is never written', () => {
    const p = planTurn('FILES:\n```js\nx()\n```', TOOLS);
    assert.strictEqual(p.calls.length, 0);
    assert(/NOT WRITTEN/.test(p.content));
  });
  await test('the cursor serves one call at a time and re-emits on a retry', () => {
    const c = createCursor(); const base = [{ role: 'user', content: 'go' }];
    const first = c.start('s', planTurn(REPLY, TOOLS), base).call;
    assert.strictEqual(c.step('s', base).call.id, first.id);
    const next = c.step('s', base.concat(result(first, 'ok')));
    assert.strictEqual(next.call.name, 'edit');
  });
  await test('a failure stops the batch and names what was not run', () => {
    const c = createCursor(); const base = [{ role: 'user', content: 'go' }];
    const first = c.start('s', planTurn(REPLY, TOOLS), base).call;
    const end = c.step('s', base.concat(result(first, 'Error: permission denied')));
    assert.strictEqual(end.type, 'report');
    assert(end.notes.includes('NOT RUN: node a.js'), end.notes.join('|'));
  });
  await test('array content is hashed by its text', () => {
    const h = (t) => hashMessages([{ role: 'user', content: [{ type: 'text', text: t }] }]);
    assert.notStrictEqual(h('one'), h('two'));
  });
  await test('the fresh prompt keeps the system text and assistant turns, latest last', () => {
    const p = buildFreshPrompt([{ role: 'system', content: 'RULES-X' }, { role: 'user', content: 'first' },
      { role: 'assistant', content: 'did it' }, { role: 'user', content: 'LAST' }]);
    assert(p.includes('RULES-X') && p.includes('did it') && p.endsWith('LAST'));
  });

  await test('a no-action reply shows only the summary, never the protocol headers', () => {
  const p = planTurn('STATUS: READY\nSUMMARY: Hello there.\nVERIFICATION: none', TOOLS);
  assert.strictEqual(p.calls.length, 0);
  assert.strictEqual(p.content, 'Hello there.');
});

// ── Route level: real chrome-driver, scripted extension ──
  const sent = []; let newChats = 0; let replyText = REPLY; let status = 'complete'; let forwarded = 0;
  let driver;
  const later = (m) => setImmediate(() => driver.handleExt(m));
  driver = createDriver({
    providers: [{ id: 'qwen', label: 'Qwen', url: 'https://chat.qwen.ai/', capabilities: {}, models: [] }],
    hasExt: () => true,
    pushToForge: (e) => { if (!facade.onDriverEvent(e) && String(e.requestId || '').startsWith('facade_')) forwarded++; },
    sendToExt: (m) => {
      if (m.action === 'OPEN_TAB') { later({ action: 'TAB_OPENED', agentId: m.agentId, tabId: 50, url: m.url }); later({ action: 'SESSION_STATE_CHANGED', tabId: 50, state: 'ready' }); }
      if (m.action === 'NEW_CHAT') { newChats++; later({ action: 'CMD_RESULT', requestId: m.requestId, ok: true }); }
      if (m.action === 'INJECT_PROMPT') { sent.push(m.prompt); later({ action: 'RESPONSE_SCRAPED', tabId: 50, requestId: m.requestId, text: replyText, captureStatus: status }); }
    }
  });
  facade.attachDriver(driver);
  let route;
  facade.register({ get() { }, post(path, o, h) { route = h; } }, { providers: [{ id: 'qwen' }] });
  async function call(session, messages, kind) {
    let code = 200, out;
    const reply = { header() { }, code(c) { code = c; return this; }, send(x) { out = x; return x; }, raw: { on() { }, writableEnded: false } };
    const r = await route({ body: { model: 'qwen/default', messages, tools: TOOLS.map((name) => ({ function: { name } })) },
      headers: { 'x-prometheus-transport': 'browser', 'x-prometheus-session': session, 'x-prometheus-kind': kind || 'primary' } }, reply);
    return { code, body: r || out };
  }
  const msg = (r) => r.body.choices[0].message;
  const asCall = (t) => ({ id: t.id, name: t.function.name, args: JSON.parse(t.function.arguments) });

  let history = [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'build a' }];
  await test('loop: three tool calls in order, then one report to the same chat', async () => {
    const names = [];
    let r = await call('A', history);
    while (msg(r).tool_calls) {
      const c = asCall(msg(r).tool_calls[0]); names.push(c.name);
      history = history.concat(result(c, c.name + ' ok'));
      replyText = 'STATUS: DONE\nSUMMARY: finished';
      r = await call('A', history);
    }
    assert.deepStrictEqual(names, ['write', 'edit', 'shell']);
    assert.strictEqual(sent.length, 2, 'browser submissions: ' + sent.length);
    assert(sent[0].includes('SYS') && sent[1].includes('ACTION REPORT'));
    assert.strictEqual(newChats, 0);
    assert.strictEqual(forwarded, 0);
    history = history.concat([{ role: 'assistant', content: msg(r).content }]);
  });
  await test('a second session gets its own fresh chat', async () => {
    await call('B', [{ role: 'user', content: 'other task' }]);
    assert.strictEqual(newChats, 1);
  });
  await test('returning to the first session re-sends its history in a new chat', async () => {
    history = history.concat([{ role: 'user', content: 'again' }]);
    await call('A', history);
    assert.strictEqual(newChats, 2);
    assert(sent[sent.length - 1].includes('build a'));
  });
  await test('compaction returns the model summary, then the next turn starts fresh', async () => {
    replyText = '## Objective\nbuild a';
    const r = await call('A', history.concat([{ role: 'assistant', content: 'x' }, { role: 'user', content: 'Summarize' }]), 'compaction');
    assert(/Objective/.test(msg(r).content), msg(r).content);
    const before = newChats; replyText = 'STATUS: DONE';
    await call('A', [{ role: 'user', content: 'SUMMARY + continue' }]);
    assert.strictEqual(newChats, before + 1);
  });
  await test('a partial capture is refused, never turned into writes', async () => {
    status = 'partial'; replyText = REPLY;
    const r = await call('C', [{ role: 'user', content: 'p' }]);
    assert.strictEqual(r.code, 502);
  });

  console.log('\n  Results: ' + passed + '/' + (passed + failed) + ' passed\n');
  process.exit(failed ? 1 : 0);
})();