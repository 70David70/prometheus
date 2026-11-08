// forge/js/context/chat-state.js  —  what has already been sent in each agent's chat.
import { estimateTokens } from './budget.js';

const chats = new Map();
const subs = new Set();
let keyFn = () => 'default';
const fresh = () => ({ sent: 0, tokens: 0, hashes: new Map(), at: new Map(), logSnapshot: '', forceFull: false, since: Date.now() });
const keyNow = () => String(keyFn() == null ? 'default' : keyFn());
const notify = () => subs.forEach((f) => { try { f(); } catch (e) { } });

export function setChatKeyProvider(fn) { if (typeof fn === 'function') keyFn = fn; }
export function currentChat() {
  const k = keyNow();
  if (!chats.has(k)) chats.set(k, fresh());
  return chats.get(k);
}
export function resetChat(reason) { chats.set(keyNow(), fresh()); console.log('[Context] chat state reset:', reason || 'manual'); notify(); }
export function forceFullNext() { currentChat().forceFull = true; notify(); }
export function noteReply(text) { currentChat().tokens += estimateTokens(text); notify(); }
export function chatStats() { const c = currentChat(); return { sent: c.sent, tokens: c.tokens, forceFull: c.forceFull }; }
export function onChatChange(f) { subs.add(f); return () => subs.delete(f); }
export function notifyChat() { notify(); }