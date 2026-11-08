// forge/js/context/index.js  —  builds the prompt: sections -> dedupe -> budget -> text.
import { getCurrentState } from '../core/state.js';
import { getContextSettings } from './settings.js';
import { estimateTokens, fitToBudget, renderBody, trimText } from './budget.js';
import { currentChat, setChatKeyProvider, notifyChat } from './chat-state.js';
import { resolveEntry } from './sections.js';
import { getTemplate, listTemplates } from './templates.js';
import { getTools, readFileSpec, touchFile, invalidateMaps } from './retrieval.js';
import { setFileReader } from '../agent/bridge.js';

export { listTemplates, getTemplate } from './templates.js';
export { registerSection } from './sections.js';
export { registerTemplate } from './templates.js';
export { resetChat, forceFullNext, noteReply, chatStats, onChatChange } from './chat-state.js';

function hashStr(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return h + ':' + s.length; }
const resolveMax = (v, s) => (typeof v === 'function' ? v(s) : v);

let pending = null;
let lastReport = null;
export const getLastReport = () => lastReport;

async function assemble(tpl, state, { offline = false } = {}) {
  const settings = getContextSettings();
  const chat = currentChat();
  let reason = '';
  if (tpl.fullContext) reason = 'this template always sends everything';
  else if (!settings.delta) reason = 'update-only prompts are switched off';
  else if (chat.sent === 0) reason = 'first prompt in this chat';
  else if (chat.forceFull) reason = 'you asked for a full resend';
  else if (settings.refreshEvery > 0 && chat.sent % settings.refreshEvery === 0) reason = 'periodic refresh (every ' + settings.refreshEvery + ' prompts)';
  const full = !!reason;

  const ctx = {
    state, settings, chat, full, templateId: tpl.id, offline,
    cwd: String(state.projectPath || '').trim(),
    tools: await getTools(),
    hasErrorLog: tpl.sections.some((e) => e && e.field === 'errorLog')
  };

  const items = [], skipped = [];
  for (const entry of tpl.sections) {
    const def = resolveEntry(entry);
    if (!def) continue;
    let title = def.title, text = '';
    try {
      let r = def.text !== undefined ? def.text : (def.build ? await def.build(ctx, def) : (def.field ? String(state[def.field] || '').trim() : ''));
      if (r && typeof r === 'object') { title = r.title; r = r.text; }
      text = String(r || '').trim();
    } catch (e) { console.warn('[Context] section failed:', def.key, e); }
    if (!text) continue;

    const it = { key: def.key, def, title, text, status: 'sent', trimmed: false };
    const max = resolveMax(def.maxTokens, settings);
    if (max && estimateTokens(text) > max) { it.text = trimText(text, max, def.trim || 'middle'); it.trimmed = true; }
    it.tokens = estimateTokens(renderBody(it));
    it.hash = hashStr(renderBody(it));

    if (!full && def.cadence === 'change') {
      const known = chat.hashes.get(it.key);
      const gap = chat.sent - (chat.at.get(it.key) || 0);
      if (known === it.hash) it.status = 'unchanged';
      else if (known !== undefined && def.minGap && gap < def.minGap) it.status = 'deferred';
    }
    items.push(it);
  }

  const sent = items.filter((i) => i.status === 'sent');
  const total = fitToBudget(sent, settings.promptBudget);
  const parts = sent.map(renderBody);
  const notes = [];
  const gone = items.filter((i) => i.status !== 'sent');
  const names = gone.filter((i) => i.status === 'unchanged' && i.title).map((i) => i.title.replace(/\s*\(.*$/, ''));
  if (names.length) notes.push('[Not repeated (unchanged, already in this chat): ' + names.join('; ') + ']');
  for (const i of gone) {
    if (i.status === 'deferred' && i.def.deferNote) notes.push('[' + i.def.deferNote + ']');
    if (i.def.reminder) notes.push(i.def.reminder);
  }
  const text = parts.concat(notes).join('\n\n');
  const everything = items.reduce((n, i) => n + i.tokens, 0);

  const report = {
    templateId: tpl.id, full, reason, total: estimateTokens(text), everything,
    saved: Math.max(0, everything - total),
    sections: items.map((i) => ({ key: i.key, title: (i.title || i.key).replace(/\s*\(.*$/, ''), tokens: i.tokens, status: i.status, trimmed: i.trimmed }))
  };

  const snapshot = String(state.sessionLog || '');
  const commit = () => {
    for (const i of sent) if (i.def.cadence === 'change') { chat.hashes.set(i.key, i.hash); chat.at.set(i.key, chat.sent); }
    chat.sent++;
    chat.tokens += report.total;
    chat.logSnapshot = snapshot;
    chat.forceFull = false;
    notifyChat();
  };
  return { text, report, commit };
}

export async function buildContextPrompt() {
  const state = getCurrentState();
  const api = window.CockpitAPI;
  const legacy = api && api.getTemplate(state.template);   // plugin-registered templates keep their own build()
  if (legacy) {
    const t = legacy.build(state);
    api.emit('promptBuilt', t);
    return t;
  }
  const tpl = getTemplate(state.template) || getTemplate('agent_start');
  const r = await assemble(tpl, state);
  pending = r.commit;
  lastReport = r.report;
  if (api) api.emit('promptBuilt', r.text);
  return r.text;
}

// Called when the AI page accepted the prompt: only then does the chat "remember" what was sent.
export function commitPrompt() {
  if (pending) { try { pending(); } catch (e) { } pending = null; }
}

// What the next prompt would look like. No side effects.
export async function previewContext() {
  const state = getCurrentState();
  const tpl = getTemplate(state.template);
  if (!tpl) return { total: 0, everything: 0, saved: 0, full: true, reason: 'custom plugin template', sections: [] };
  return (await assemble(tpl, state, { offline: true })).report;
}

let inited = false;
export function initContext({ getChatKey } = {}) {
  if (inited) return;
  inited = true;
  if (getChatKey) setChatKeyProvider(getChatKey);
  setFileReader(readFileSpec, () => ({ maxFiles: 12, totalChars: getContextSettings().readTotalChars }));
  const api = window.CockpitAPI;
  if (api) {
    api.on('fileWritten', (d) => { touchFile(d && d.path); invalidateMaps(); });
    api.on('commandExecuted', () => invalidateMaps());
  }
}