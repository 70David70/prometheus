// forge/js/ui/context-meter.js  —  what the NEXT prompt will cost, what was saved, how full the chat is.
import { $ } from './dom.js';
import { workspaceStore } from '../core/store.js';
import { scheduleSave } from '../core/state.js';
import { previewContext, chatStats, onChatChange, forceFullNext } from '../context/index.js';
import { getContextSettings, onContextSettings } from '../context/settings.js';

const fmt = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export function setupContextMeter({ getLastPrompt, showModal }) {
  const bar = $('topBar'), before = $('btnToggleRight');
  if (!bar) return () => { };
  const chip = el('button', 'ctx-chip');
  chip.title = 'Next prompt size and chat fill. Click for the breakdown.';
  if (before) bar.insertBefore(chip, before); else bar.appendChild(chip);

  async function update() {
    try {
      const r = await previewContext();
      const c = chatStats();
      const s = getContextSettings();
      const fill = c.tokens / s.chatWindow;
      chip.textContent = '≈ ' + fmt(r.total) + ' next · chat ' + fmt(c.tokens);
      chip.title = (r.full ? 'Full context: ' : 'Update only: ') + r.reason + '. Click for the breakdown.';
      chip.classList.toggle('warn', (fill >= 0.6 && fill < 1) || r.total > s.promptBudget * 0.9);
      chip.classList.toggle('high', fill >= 1);
    } catch (e) { chip.textContent = '≈ ? tokens'; }
  }
  let timer = null;
  const later = () => { clearTimeout(timer); timer = setTimeout(update, 500); };
  try { workspaceStore.listen(later); } catch (e) { }
  onChatChange(later);
  onContextSettings(later);
  update();

  async function open() {
    showModal('AI context', '<div id="ctxBody"></div>');
    const body = $('ctxBody');
    if (!body) return;
    const r = await previewContext();
    const c = chatStats();
    const s = getContextSettings();
    body.textContent = '';

    const mode = el('div', 'ctx-mode');
    mode.append(
      el('span', 'ctx-badge ' + (r.full ? 'sent' : 'unchanged'), r.full ? 'Full context' : 'Update only'),
      el('span', 'hint', r.reason ? 'Because: ' + r.reason + '.' : 'The chat already has the unchanged parts.')
    );
    body.append(mode);

    const fill = Math.min(1, c.tokens / s.chatWindow);
    body.append(el('div', 'hint', 'Chat so far: about ' + c.tokens.toLocaleString() + ' tokens of ' + s.chatWindow.toLocaleString() + ' (' + c.sent + ' prompts sent).' +
      (fill >= 1 ? ' The AI is probably forgetting the start: open a new chat.' : fill >= 0.6 ? ' Getting full: finish this task, then start a new chat.' : '')));
    const g = el('div', 'ctx-gauge' + (fill >= 1 ? ' high' : fill >= 0.6 ? ' warn' : ''));
    const gi = el('i'); gi.style.width = Math.round(fill * 100) + '%'; g.append(gi);
    body.append(g);

    body.append(el('div', 'section-label', 'Next prompt: about ' + r.total.toLocaleString() + ' tokens' + (r.saved ? ' (saved about ' + r.saved.toLocaleString() + ' by not repeating)' : '')));
    const list = r.sections.slice().sort((a, b) => b.tokens - a.tokens);
    const max = Math.max(1, ...list.map((x) => x.tokens));
    for (const x of list) {
      const row = el('div', 'ctx-row');
      const track = el('div', 'ctx-bar');
      const fillBar = el('i'); fillBar.style.width = Math.max(1, Math.round(x.tokens / max * 100)) + '%';
      track.append(fillBar);
      const label = x.status === 'unchanged' ? 'skipped' : x.status === 'deferred' ? 'later' : x.trimmed ? 'trimmed' : 'sent';
      row.append(el('span', '', x.title), track, el('span', 'ctx-size', x.tokens.toLocaleString() + ' tok'),
        el('span', 'ctx-badge ' + (x.status === 'sent' ? (x.trimmed ? 'trimmed' : 'sent') : 'unchanged'), label));
      body.append(row);
    }

    const acts = el('div', 'ctx-mode'); acts.style.marginTop = '14px';
    const again = el('button', '', 'Send everything next time');
    again.title = 'Use this after you opened a new chat by hand in the AI page.';
    again.addEventListener('click', () => { forceFullNext(); open(); });
    const code = String(workspaceStore.get().currentCode || '');
    const clear = el('button', '', 'Clear attached code (' + code.length.toLocaleString() + ' ch)');
    clear.disabled = !code.length;
    clear.addEventListener('click', () => { workspaceStore.setKey('currentCode', ''); scheduleSave(); open(); });
    const cfg = el('button', '', 'Limits…');
    cfg.addEventListener('click', () => { const b = $('btnOpenSettings'); if (b) b.click(); });
    acts.append(again, clear, cfg);
    body.append(acts);

    const last = String((getLastPrompt && getLastPrompt()) || '');
    body.append(el('p', 'hint', last ? 'Last prompt actually sent: ' + last.length.toLocaleString() + ' characters (about ' + fmt(Math.ceil(last.length / 3.8)) + ' tokens).' : 'No prompt sent yet in this session.'));
  }
  chip.addEventListener('click', open);
  return open;
}