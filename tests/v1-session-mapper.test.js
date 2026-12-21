// tests/v1-session-mapper.test.js
// OCM-03: Session mapper unit tests
// Run: node tests/v1-session-mapper.test.js

const assert = require('assert');
const { SessionMapper, computeDelta, hashMessages, deltaToPrompt, parseProviderFromModel } = require('../server/v1-session-mapper');

let passed = 0, failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`✅ ${name}`);
    passed++;
  } catch (e) {
    console.error(`❌ ${name}`);
    console.error(`   ${e.message}`);
    failed++;
  }
}

console.log('\n🧪 OCM-03: Session Mapper Tests\n');

// ── Delta computation ───────────────────────────────────────────────
test('computeDelta: empty history returns all messages', () => {
  const msgs = [
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'hi' }
  ];
  const delta = computeDelta(msgs, 0);
  assert.strictEqual(delta.length, 2);
  assert.strictEqual(delta[0].content, 'hello');
});

test('computeDelta: skips already-sent prefix', () => {
  const msgs = [
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'reply' },
    { role: 'user', content: 'second' }
  ];
  const delta = computeDelta(msgs, 2);
  assert.strictEqual(delta.length, 1);
  assert.strictEqual(delta[0].content, 'second');
});

test('computeDelta: returns empty when nothing new', () => {
  const msgs = [{ role: 'user', content: 'hi' }];
  const delta = computeDelta(msgs, 1);
  assert.strictEqual(delta.length, 0);
});

// ── Message hashing ─────────────────────────────────────────────────
test('hashMessages: identical messages produce same hash', () => {
  const msgs1 = [{ role: 'user', content: 'test' }];
  const msgs2 = [{ role: 'user', content: 'test' }];
  assert.strictEqual(hashMessages(msgs1), hashMessages(msgs2));
});

test('hashMessages: different messages produce different hash', () => {
  const msgs1 = [{ role: 'user', content: 'test1' }];
  const msgs2 = [{ role: 'user', content: 'test2' }];
  assert.notStrictEqual(hashMessages(msgs1), hashMessages(msgs2));
});

// ── Session binding ─────────────────────────────────────────────────
test('SessionMapper: binds session from header', () => {
  const mapper = new SessionMapper();
  const binding = mapper.getOrCreateSession('session-123', []);
  assert.strictEqual(binding.sessionId, 'session-123');
});

test('SessionMapper: reuses existing session', () => {
  const mapper = new SessionMapper();
  const b1 = mapper.getOrCreateSession('session-123', []);
  const b2 = mapper.getOrCreateSession('session-123', []);
  assert.strictEqual(b1, b2);
});

test('SessionMapper: fallback hash match (unique)', () => {
  const mapper = new SessionMapper();
  const msgs = [{ role: 'user', content: 'unique prefix' }];
  mapper.getOrCreateSession('session-1', msgs);
  const binding = mapper.getOrCreateSession(null, msgs);
  assert.strictEqual(binding.sessionId, 'session-1');
});

test('SessionMapper: refuses ambiguous hash match', () => {
  const mapper = new SessionMapper();
  const msgs = [{ role: 'user', content: 'shared prefix' }];
  mapper.getOrCreateSession('session-1', msgs);
  mapper.getOrCreateSession('session-2', msgs);
  assert.throws(() => {
    mapper.getOrCreateSession(null, msgs);
  }, /ambiguous/i);
});

// ── Compaction detection ────────────────────────────────────────────
test('SessionMapper: detects prefix reset (compaction)', () => {
  const mapper = new SessionMapper();
  const msgs1 = [
    { role: 'user', content: 'old task' },
    { role: 'assistant', content: 'old reply' }
  ];
  const binding = mapper.getOrCreateSession('session-1', msgs1);
  mapper.updateSession(binding, msgs1); // properly records state after first turn
  
  const msgs2 = [{ role: 'user', content: 'new task' }];
  const isReset = mapper.isPrefixReset(binding, msgs2);
  assert.strictEqual(isReset, true);
});

test('SessionMapper: no reset when prefix continues', () => {
  const mapper = new SessionMapper();
  const msgs1 = [
    { role: 'user', content: 'task' },
    { role: 'assistant', content: 'reply' }
  ];
  const binding = mapper.getOrCreateSession('session-1', msgs1);
  mapper.updateSession(binding, msgs1); // properly records state after first turn
  
  const msgs2 = [
    { role: 'user', content: 'task' },
    { role: 'assistant', content: 'reply' },
    { role: 'user', content: 'follow-up' }
  ];
  const isReset = mapper.isPrefixReset(binding, msgs2);
  assert.strictEqual(isReset, false);
});

// ── Auxiliary request detection ────────────────────────────────────
test('isAuxiliaryRequest: detects title generation', () => {
  const { isAuxiliaryRequest } = require('../server/v1-session-mapper');
  const msgs = [{ role: 'user', content: 'Generate a title for this conversation' }];
  assert.strictEqual(isAuxiliaryRequest(msgs), true);
});

test('isAuxiliaryRequest: normal request is not auxiliary', () => {
  const { isAuxiliaryRequest } = require('../server/v1-session-mapper');
  const msgs = [
    { role: 'system', content: 'You are a coding assistant' },
    { role: 'user', content: 'Fix this bug' }
  ];
  assert.strictEqual(isAuxiliaryRequest(msgs), false);
});

// ── Delta → prompt translation (OCM-03, 14.2) ─────────────────────
test('deltaToPrompt: a user message becomes task text', () => {
  const out = deltaToPrompt([{ role: 'user', content: 'fix the bug' }]);
  assert.strictEqual(out, 'fix the bug');
});

test('deltaToPrompt: a tool message becomes an ACTION REPORT', () => {
  const out = deltaToPrompt([{ role: 'tool', content: 'exit 0\nok' }]);
  assert.strictEqual(out, 'ACTION REPORT:\nexit 0\nok');
});

test('deltaToPrompt: assistant messages are skipped (already in the tab)', () => {
  const out = deltaToPrompt([{ role: 'assistant', content: 'I will help' }]);
  assert.strictEqual(out, '');
});

test('deltaToPrompt: tool and user messages join in order', () => {
  const out = deltaToPrompt([
    { role: 'tool', content: 'exit 0' },
    { role: 'user', content: 'next step' }
  ]);
  assert.strictEqual(out, 'ACTION REPORT:\nexit 0\n\nnext step');
});

test('deltaToPrompt: empty delta returns empty string', () => {
  assert.strictEqual(deltaToPrompt([]), '');
});

// ── Model id → provider parsing ────────────────────────────────────
test('parseProviderFromModel: splits on the first slash', () => {
  const r = parseProviderFromModel('qwen/Qwen4-Max');
  assert.strictEqual(r.providerId, 'qwen');
  assert.strictEqual(r.siteModel, 'Qwen4-Max');
});

test('parseProviderFromModel: no slash means empty site model', () => {
  const r = parseProviderFromModel('qwen');
  assert.strictEqual(r.providerId, 'qwen');
  assert.strictEqual(r.siteModel, '');
});

test('parseProviderFromModel: later slashes stay in the site model', () => {
  const r = parseProviderFromModel('qwen/a/b');
  assert.strictEqual(r.providerId, 'qwen');
  assert.strictEqual(r.siteModel, 'a/b');
});

console.log(`\n${'='.repeat(50)}`);
console.log(`  Results: ${passed}/${passed + failed} passed, ${failed} failed`);
console.log(`${'='.repeat(50)}\n`);

process.exit(failed > 0 ? 1 : 0);