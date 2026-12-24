// tests/v1-facade-driver.test.js
// OCM-03: facade <-> chrome-driver wiring, tested with a fake driver (no browser).
// Run: node tests/v1-facade-driver.test.js

const assert = require('assert');
const facade = require('../server/v1-facade');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`✅ ${name}`); passed++; }
  catch (e) { console.error(`❌ ${name}`); console.error(`   ${e.message}`); failed++; }
}

function makeFakeDriver(opts) {
  const sent = [];
  return {
    sent,
    handleForge(msg) {
      if (msg.action === 'CONNECT_PROVIDER') {
        return [{ action: 'CONNECT_PROVIDER_RESULT', ok: true, agentId: 1, reused: true }];
      }
      if (msg.action === 'SEND_PROMPT') {
        sent.push(msg);
        if (opts && opts.refuseSend) {
          return [{ action: 'SEND_RESULT', ok: false, error: 'No AI tab open', requestId: msg.requestId }];
        }
        return []; // result arrives later as events
      }
      return [];
    }
  };
}

(async () => {
  console.log('\n🧪 OCM-03: Facade Driver Wiring Tests\n');

  await test('ensureProvider connects through the driver', () => {
    facade.attachDriver(makeFakeDriver());
    const r = facade.ensureProvider('qwen');
    assert.strictEqual(r.ok, true);
  });

  await test('ensureProvider throws when no driver is attached', () => {
    facade.attachDriver(null);
    assert.throws(() => facade.ensureProvider('qwen'), /No Chrome driver/);
  });

  await test('sendPromptAndWait resolves with the captured reply', async () => {
    const fake = makeFakeDriver();
    facade.attachDriver(fake);
    const p = facade.sendPromptAndWait('hello', 5000);
    const rid = fake.sent[0].requestId;
    facade.onDriverEvent({ action: 'SEND_RESULT', ok: true, requestId: rid });
    facade.onDriverEvent({ action: 'RECEIVE_RESPONSE', text: 'world', requestId: rid });
    assert.strictEqual(await p, 'world');
  });

  await test('sendPromptAndWait rejects when the injection fails', async () => {
    const fake = makeFakeDriver();
    facade.attachDriver(fake);
    const p = facade.sendPromptAndWait('hello', 5000);
    const rid = fake.sent[0].requestId;
    facade.onDriverEvent({ action: 'SEND_RESULT', ok: false, error: 'tab busy', requestId: rid });
    await assert.rejects(p, /tab busy/);
  });

  await test('sendPromptAndWait rejects on a synchronous refusal', async () => {
    facade.attachDriver(makeFakeDriver({ refuseSend: true }));
    await assert.rejects(facade.sendPromptAndWait('hi', 5000), /No AI tab open/);
  });

  await test('sendPromptAndWait rejects when no driver is attached', async () => {
    facade.attachDriver(null);
    await assert.rejects(facade.sendPromptAndWait('hi', 5000), /No Chrome driver/);
  });

  await test('onDriverEvent ignores events for unknown request ids', () => {
    facade.attachDriver(makeFakeDriver());
    facade.onDriverEvent({ action: 'RECEIVE_RESPONSE', text: 'x', requestId: 'nope' });
    assert.ok(true);
  });

  await test('sendPromptAndWait rejects when the capture fails', async () => {
    const fake = makeFakeDriver();
    facade.attachDriver(fake);
    const p = facade.sendPromptAndWait('hello', 5000);
    const rid = fake.sent[0].requestId;
    facade.onDriverEvent({ action: 'SEND_RESULT', ok: true, requestId: rid });
    facade.onDriverEvent({ action: 'RECEIVE_RESPONSE', text: '', captureStatus: 'failed', requestId: rid });
    await assert.rejects(p, /capture failed/);
  });

  await test('sendPromptAndWait rejects when the capture returns no text', async () => {
    const fake = makeFakeDriver();
    facade.attachDriver(fake);
    const p = facade.sendPromptAndWait('hello', 5000);
    const rid = fake.sent[0].requestId;
    facade.onDriverEvent({ action: 'SEND_RESULT', ok: true, requestId: rid });
    facade.onDriverEvent({ action: 'RECEIVE_RESPONSE', text: '   ', requestId: rid });
    await assert.rejects(p, /no text/);
  });

  // ── OCM-03: browser turn orchestration ───────────────────────────
  function readyFakeDriver(initialState) {
    const sent = [];
    let state = initialState || 'ready';
    return {
      sent,
      setState(s) { state = s; },
      handleForge(msg) {
        if (msg.action === 'CONNECT_PROVIDER') return [{ action: 'CONNECT_PROVIDER_RESULT', ok: true, agentId: 1 }];
        if (msg.action === 'PING') return [{ action: 'PING_RESULT', ok: true, tabs: [{ tabId: 1, provider: 'qwen', state, reason: '', selected: true }] }];
        if (msg.action === 'SEND_PROMPT') { sent.push(msg); return []; }
        return [];
      }
    };
  }
  async function capture(fake, index, text) {
    const deadline = Date.now() + 3000;
    while (fake.sent.length <= index && Date.now() < deadline) await new Promise(r => setTimeout(r, 10));
    if (fake.sent.length <= index) throw new Error('no SEND_PROMPT was issued');
    const rid = fake.sent[index].requestId;
    facade.onDriverEvent({ action: 'SEND_RESULT', ok: true, requestId: rid });
    facade.onDriverEvent({ action: 'RECEIVE_RESPONSE', text, requestId: rid });
  }
  const freshBinding = (id) => ({ sessionId: id, lastMessageIndex: 0, lastHash: null });

  await test('runBrowserTurn sends the new user message to the tab', async () => {
    const fake = readyFakeDriver();
    facade.attachDriver(fake);
    const b = freshBinding('turn-1');
    const msgs = [{ role: 'user', content: 'hello' }];
    const p = facade.runBrowserTurn(msgs, b, 'qwen', { readyTimeoutMs: 2000, captureTimeoutMs: 5000 });
    await capture(fake, 0, 'world');
    const r = await p;
    assert.strictEqual(fake.sent[0].prompt, 'hello');
    assert.strictEqual(r.content, 'world');
  });

  await test('runBrowserTurn advances the session only after a successful capture', async () => {
    const fake = readyFakeDriver();
    facade.attachDriver(fake);
    const b = freshBinding('turn-2');
    const msgs = [{ role: 'user', content: 'hello' }];
    const p = facade.runBrowserTurn(msgs, b, 'qwen', { readyTimeoutMs: 2000, captureTimeoutMs: 5000 });
    await capture(fake, 0, 'world');
    await p;
    assert.strictEqual(b.lastMessageIndex, 1, 'session did not advance after success');
    const again = await facade.runBrowserTurn(msgs, b, 'qwen', { readyTimeoutMs: 2000, captureTimeoutMs: 5000 });
    assert.strictEqual(again.content, null, 'a repeat should produce no new prompt');
    assert.strictEqual(fake.sent.length, 1, 'a repeat re-submitted to the browser');
  });

  await test('runBrowserTurn sends only the delta on the second turn', async () => {
    const fake = readyFakeDriver();
    facade.attachDriver(fake);
    const b = freshBinding('turn-3');
    const first = [{ role: 'user', content: 'first task' }];
    const p1 = facade.runBrowserTurn(first, b, 'qwen', { readyTimeoutMs: 2000, captureTimeoutMs: 5000 });
    await capture(fake, 0, 'first reply');
    await p1;
    const second = [
      { role: 'user', content: 'first task' },
      { role: 'assistant', content: 'first reply' },
      { role: 'user', content: 'second task' }
    ];
    const p2 = facade.runBrowserTurn(second, b, 'qwen', { readyTimeoutMs: 2000, captureTimeoutMs: 5000 });
    await capture(fake, 1, 'second reply');
    await p2;
    assert.strictEqual(fake.sent[1].prompt, 'second task', 'delta carried old content: ' + fake.sent[1].prompt);
  });

  await test('runBrowserTurn waits for the tab to report ready', async () => {
    const fake = readyFakeDriver('loading');
    facade.attachDriver(fake);
    setTimeout(() => fake.setState('ready'), 60);
    const b = freshBinding('turn-4');
    const p = facade.runBrowserTurn([{ role: 'user', content: 'hi' }], b, 'qwen', { readyTimeoutMs: 3000, captureTimeoutMs: 5000 });
    await capture(fake, 0, 'ok');
    await p;
    assert.strictEqual(fake.sent.length, 1, 'prompt was sent before the tab was ready');
  });

  await test('runBrowserTurn refuses honestly when the tab never becomes ready', async () => {
    const fake = readyFakeDriver('loading');
    facade.attachDriver(fake);
    const b = freshBinding('turn-5');
    await assert.rejects(
      facade.runBrowserTurn([{ role: 'user', content: 'hi' }], b, 'qwen', { readyTimeoutMs: 300, captureTimeoutMs: 5000 }),
      /did not become ready/
    );
    assert.strictEqual(fake.sent.length, 0, 'a prompt was sent into an unready tab');
  });

  console.log(`\n${'='.repeat(50)}`);
  console.log(`  Results: ${passed}/${passed + failed} passed, ${failed} failed`);
  console.log(`${'='.repeat(50)}\n`);
  process.exit(failed > 0 ? 1 : 0);
})();