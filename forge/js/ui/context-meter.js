// forge/js/context-meter.js  —  "how big is my prompt?" chip + breakdown
import { $ } from './dom.js';
import { workspaceStore } from '../core/store.js';
import { scheduleSave } from '../core/state.js';

const FIELDS = [
  ['project', 'Project'], ['decisions', 'Decisions'], ['gotchas', 'Gotchas'],
  ['manifest', 'File manifest and tree'], ['philosophy', 'Memory state'],
  ['task', 'Task'], ['constraints', 'Constraints'],
  ['currentCode', 'Current code / attached files'], ['errorLog', 'Last report'],
  ['sessionLog', 'Session log']
];
const tokens = (chars) => Math.ceil(chars / 4);
const fmt = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));

export function setupContextMeter({ getLastPrompt, showModal }) {
  const bar = $('topBar'), before = $('btnToggleRight');
  if (!bar) return () => { };

  const chip = document.createElement('button');
  chip.className = 'ctx-chip';
  chip.title = 'Estimated size of what gets sent with each prompt. Click for the breakdown.';
  if (before) bar.insertBefore(chip, before); else bar.appendChild(chip);

  const sizes = () => {
    const s = workspaceStore.get();
    return FIELDS.map(([key, label]) => ({ key, label, chars: String(s[key] || '').length }));
  };

  function update() {
    const total = sizes().reduce((a, f) => a + f.chars, 0);
    const t = tokens(total);
    chip.textContent = '≈ ' + fmt(t) + ' tokens';
    chip.classList.toggle('warn', t >= 12000 && t < 30000);
    chip.classList.toggle('high', t >= 30000);
  }

  let timer = null;
  try { workspaceStore.listen(() => { clearTimeout(timer); timer = setTimeout(update, 500); }); } catch (e) { }
  update();

  function open() {
    showModal('Context size', '<div id="ctxBody"></div>');
    const body = $('ctxBody');
    if (!body) return;

    const render = () => {
      body.textContent = '';
      const list = sizes().sort((a, b) => b.chars - a.chars);
      const total = list.reduce((a, f) => a + f.chars, 0) || 1;

      const intro = document.createElement('p');
      intro.className = 'hint';
      intro.textContent = 'Estimate: characters / 4. The template text and tool descriptions add a little more. ' +
        'Memory fields and the session log are re-sent with prompts, so trimming the biggest ones is the quickest way to shrink them.';
      body.appendChild(intro);

      for (const f of list) {
        const row = document.createElement('div');
        row.className = 'ctx-row';
        const name = document.createElement('span'); name.textContent = f.label;
        const track = document.createElement('div'); track.className = 'ctx-bar';
        const fill = document.createElement('i'); fill.style.width = Math.max(1, Math.round(f.chars / total * 100)) + '%';
        track.appendChild(fill);
        const size = document.createElement('span'); size.className = 'ctx-size';
        size.textContent = f.chars.toLocaleString() + ' ch';
        const act = document.createElement('span');
        if (f.key === 'sessionLog' && f.chars > 8000) {
          const b = document.createElement('button');
          b.textContent = 'Keep last 8k';
          b.addEventListener('click', () => {
            const v = String(workspaceStore.get().sessionLog || '');
            workspaceStore.setKey('sessionLog', '[Earlier session history trimmed]\n' + v.slice(-8000));
            scheduleSave(); update(); render();
          });
          act.appendChild(b);
        } else if (f.key === 'currentCode' && f.chars > 0) {
          const b = document.createElement('button');
          b.textContent = 'Clear';
          b.addEventListener('click', () => {
            if (!confirm('Clear CURRENT CODE / DATA (including attached files)?')) return;
            workspaceStore.setKey('currentCode', '');
            scheduleSave(); update(); render();
          });
          act.appendChild(b);
        }
        row.append(name, track, size, act);
        body.appendChild(row);
      }

      const last = String((getLastPrompt && getLastPrompt()) || '');
      const foot = document.createElement('p');
      foot.className = 'hint';
      foot.style.marginTop = '12px';
      foot.textContent = last
        ? 'Last prompt actually sent: ' + last.length.toLocaleString() + ' characters (≈ ' + fmt(tokens(last.length)) + ' tokens).'
        : 'No prompt sent yet in this session.';
      body.appendChild(foot);
    };
    render();
  }

  chip.addEventListener('click', open);
  return open;
}