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

  console.log(`\n${'='.repeat(50)}`);
  console.log(`  Results: ${passed}/${passed + failed} passed, ${failed} failed`);
  console.log(`${'='.repeat(50)}\n`);
  process.exit(failed > 0 ? 1 : 0);
})();