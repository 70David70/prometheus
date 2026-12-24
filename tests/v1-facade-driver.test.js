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

  // ── OCM-03/04: request identity and retry dedup (F-122) ─────────
  async function firstSend(fake) {
    const deadline = Date.now() + 3000;
    while (!fake.sent.length && Date.now() < deadline) await new Promise(r => setTimeout(r, 10));
    if (!fake.sent.length) throw new Error('no SEND_PROMPT was issued');
    return fake.sent[0].requestId;
  }
  const DEDUP_OPTS = { readyTimeoutMs: 2000, captureTimeoutMs: 5000 };

  await test('a failed capture plus an identical retry submits to the browser exactly once', async () => {
    const fake = readyFakeDriver();
    facade.attachDriver(fake);
    const b = freshBinding('dedup-1');
    const msgs = [{ role: 'user', content: 'only once' }];
    const p1 = facade.runBrowserTurnDeduped(msgs, b, 'qwen', DEDUP_OPTS);
    const rid = await firstSend(fake);
    facade.onDriverEvent({ action: 'SEND_RESULT', ok: true, requestId: rid });
    facade.onDriverEvent({ action: 'RECEIVE_RESPONSE', text: '', captureStatus: 'failed', requestId: rid });
    await assert.rejects(p1, /capture failed/);
    await assert.rejects(facade.runBrowserTurnDeduped(msgs, b, 'qwen', DEDUP_OPTS), /capture failed/);
    assert.strictEqual(fake.sent.length, 1, 'retry re-submitted to the browser: ' + fake.sent.length);
  });

  await test('an in-flight retry re-attaches to the same capture', async () => {
    const fake = readyFakeDriver();
    facade.attachDriver(fake);
    const b = freshBinding('dedup-2');
    const msgs = [{ role: 'user', content: 'attach' }];
    const p1 = facade.runBrowserTurnDeduped(msgs, b, 'qwen', DEDUP_OPTS);
    const rid = await firstSend(fake);
    const p2 = facade.runBrowserTurnDeduped(msgs, b, 'qwen', DEDUP_OPTS);
    facade.onDriverEvent({ action: 'SEND_RESULT', ok: true, requestId: rid });
    facade.onDriverEvent({ action: 'RECEIVE_RESPONSE', text: 'shared', requestId: rid });
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.strictEqual(r1.content, 'shared');
    assert.strictEqual(r2.content, 'shared');
    assert.strictEqual(fake.sent.length, 1, 'in-flight retry re-submitted: ' + fake.sent.length);
  });

  await test('a completed request is served from the record, not re-submitted', async () => {
    const fake = readyFakeDriver();
    facade.attachDriver(fake);
    const b = freshBinding('dedup-3');
    const msgs = [{ role: 'user', content: 'cache me' }];
    const p1 = facade.runBrowserTurnDeduped(msgs, b, 'qwen', DEDUP_OPTS);
    await capture(fake, 0, 'first reply');
    await p1;
    const again = await facade.runBrowserTurnDeduped(msgs, b, 'qwen', DEDUP_OPTS);
    assert.strictEqual(again.content, 'first reply');
    assert.strictEqual(fake.sent.length, 1, 'completed request re-submitted: ' + fake.sent.length);
  });

  await test('a different payload is a new request and does submit', async () => {
    const fake = readyFakeDriver();
    facade.attachDriver(fake);
    const b = freshBinding('dedup-4');
    const first = [{ role: 'user', content: 'first task' }];
    const p1 = facade.runBrowserTurnDeduped(first, b, 'qwen', DEDUP_OPTS);
    await capture(fake, 0, 'first reply');
    await p1;
    const second = [
      { role: 'user', content: 'first task' },
      { role: 'assistant', content: 'first reply' },
      { role: 'user', content: 'second task' }
    ];
    const p2 = facade.runBrowserTurnDeduped(second, b, 'qwen', DEDUP_OPTS);
    await capture(fake, 1, 'second reply');
    await p2;
    assert.strictEqual(fake.sent.length, 2, 'a new payload did not submit');
    assert.strictEqual(fake.sent[1].prompt, 'second task');
  });

    // ── OCM-03: compaction / prefix reset needs a confirmed fresh chat ──
  function newChatFakeDriver(opts) {
    const o = opts || {};
    const sent = [];
    const calls = [];
    let state = 'ready';
    return {
      sent, calls,
      setState(s) { state = s; },
      handleForge(msg) {
        calls.push(msg.action);
        if (msg.action === 'CONNECT_PROVIDER') return [{ action: 'CONNECT_PROVIDER_RESULT', ok: true, agentId: 7 }];
        if (msg.action === 'PING') return [{ action: 'PING_RESULT', ok: true, tabs: [{ tabId: 7, provider: 'qwen', state, reason: '', selected: true }] }];
        if (msg.action === 'NEW_CHAT') {
          if (o.refuseNewChat) return [{ action: 'NEW_CHAT_RESULT', ok: false, error: 'No AI tab', tabId: 7 }];
          return [];
        }
        if (msg.action === 'SEND_PROMPT') { sent.push(msg); return []; }
        return [];
      }
    };
  }
  const RESET_OPTS = { readyTimeoutMs: 2000, captureTimeoutMs: 5000, newChatTimeoutMs: 2000 };
  async function waitForCall(fake, action) {
    const deadline = Date.now() + 3000;
    while (!fake.calls.includes(action) && Date.now() < deadline) await new Promise(r => setTimeout(r, 10));
    if (!fake.calls.includes(action)) throw new Error(action + ' was never issued');
  }

  await test('a prefix reset confirms a new chat before re-injecting', async () => {
    const fake = newChatFakeDriver();
    facade.attachDriver(fake);
    const b = freshBinding('reset-1');
    const p1 = facade.runBrowserTurn([{ role: 'user', content: 'old task' }], b, 'qwen', RESET_OPTS);
    await capture(fake, 0, 'old reply');
    await p1;
    const p2 = facade.runBrowserTurn([{ role: 'user', content: 'SUMMARY of prior work' }], b, 'qwen', RESET_OPTS);
    p2.catch(() => {}); // red-state safety: the assertion below can fail before p2 settles
    await waitForCall(fake, 'NEW_CHAT');
    facade.onDriverEvent({ action: 'NEW_CHAT_RESULT', ok: true, tabId: 7 });
    await capture(fake, 1, 'fresh reply');
    await p2;
    assert.strictEqual(fake.sent[1].prompt, 'SUMMARY of prior work', 'the full new history was not re-injected');
    assert(fake.calls.indexOf('NEW_CHAT') < fake.calls.lastIndexOf('SEND_PROMPT'), 'injected before the new chat was confirmed');
  });

  await test('a failed new chat sends nothing and leaves the session untouched', async () => {
    const fake = newChatFakeDriver({ refuseNewChat: true });
    facade.attachDriver(fake);
    const b = freshBinding('reset-2');
    const p1 = facade.runBrowserTurn([{ role: 'user', content: 'old task' }], b, 'qwen', RESET_OPTS);
    await capture(fake, 0, 'old reply');
    await p1;
    const before = b.lastMessageIndex;
    await assert.rejects(
      facade.runBrowserTurn([{ role: 'user', content: 'SUMMARY' }], b, 'qwen', RESET_OPTS),
      /No AI tab|New chat/
    );
    assert.strictEqual(fake.sent.length, 1, 'a prompt was sent despite the failed new chat');
    assert.strictEqual(b.lastMessageIndex, before, 'the session advanced despite the failed new chat');
  });

  await test('a new-chat result for another tab does not release our wait', async () => {
    const fake = newChatFakeDriver();
    facade.attachDriver(fake);
    const b = freshBinding('reset-3');
    const p1 = facade.runBrowserTurn([{ role: 'user', content: 'old' }], b, 'qwen', RESET_OPTS);
    await capture(fake, 0, 'old reply');
    await p1;
    const p2 = facade.runBrowserTurn([{ role: 'user', content: 'SUMMARY' }], b, 'qwen', RESET_OPTS);
    p2.catch(() => {}); // red-state safety
    await waitForCall(fake, 'NEW_CHAT');
    facade.onDriverEvent({ action: 'NEW_CHAT_RESULT', ok: true, tabId: 999 });
    await new Promise(r => setTimeout(r, 60));
    assert.strictEqual(fake.sent.length, 1, "another tab's result released our wait");
    facade.onDriverEvent({ action: 'NEW_CHAT_RESULT', ok: true, tabId: 7 });
    await capture(fake, 1, 'fresh');
    await p2;
    assert.strictEqual(fake.sent.length, 2);
  });

  await test('a normal continuation never issues a new chat', async () => {
    const fake = newChatFakeDriver();
    facade.attachDriver(fake);
    const b = freshBinding('reset-4');
    const p1 = facade.runBrowserTurn([{ role: 'user', content: 'first' }], b, 'qwen', RESET_OPTS);
    await capture(fake, 0, 'reply one');
    await p1;
    const second = [
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'reply one' },
      { role: 'user', content: 'second' }
    ];
    const p2 = facade.runBrowserTurn(second, b, 'qwen', RESET_OPTS);
    await capture(fake, 1, 'reply two');
    await p2;
    assert(!fake.calls.includes('NEW_CHAT'), 'a continuation issued a new chat');
  });

  console.log(`\n${'='.repeat(50)}`);
  console.log(`  Results: ${passed}/${passed + failed} passed, ${failed} failed`);
  console.log(`${'='.repeat(50)}\n`);
  process.exit(failed > 0 ? 1 : 0);
})();