// forge/js/chat-search.js  —  Ctrl+F inside the conversation
import { $ } from './dom.js';

export function setupChatSearch() {
  const area = $('chatArea');
  const panel = $('chatMessagesPanel');
  if (!area || !panel) return () => { };

  let bar = null, input = null, count = null, observer = null, timer = null;
  let hits = [], cur = 0;

  const rows = () => Array.from(panel.querySelectorAll(':scope > .chat-row'));

  function clearMarks() {
    for (const r of rows()) r.classList.remove('search-hit', 'search-current');
  }

  function go(delta) {
    if (!hits.length) return;
    hits.forEach((r) => r.classList.remove('search-current'));
    cur = (((cur + delta) % hits.length) + hits.length) % hits.length;
    const r = hits[cur];
    r.classList.add('search-current');
    const d = r.querySelector('details.full-reply-details');
    if (d && !d.open) d.open = true;
    r.scrollIntoView({ block: 'center', behavior: 'smooth' });
    count.textContent = (cur + 1) + ' / ' + hits.length;
  }

  function run(keepPlace) {
    if (!bar) return;
    clearMarks();
    const q = input.value.trim().toLowerCase();
    hits = q ? rows().filter((r) => r.textContent.toLowerCase().includes(q)) : [];
    hits.forEach((r) => r.classList.add('search-hit'));
    if (!hits.length) { count.textContent = q ? 'No matches' : ''; return; }
    if (keepPlace) { cur = Math.min(cur, hits.length - 1); go(0); }
    else { cur = 0; go(-1); }   // newest match first
  }

  function close() {
    if (!bar) return;
    if (observer) observer.disconnect();
    clearMarks();
    bar.remove();
    bar = null;
  }

  function open() {
    if (area.style.display === 'none') return;
    if (bar) { input.focus(); input.select(); return; }

    bar = document.createElement('div');
    bar.className = 'chat-search';
    input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Search this chat';
    count = document.createElement('span');
    count.className = 'count';
    const mk = (label, title, fn) => {
      const b = document.createElement('button');
      b.className = 'icon-btn';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', fn);
      return b;
    };
    bar.append(input, count, mk('↑', 'Previous (Shift+Enter)', () => go(-1)), mk('↓', 'Next (Enter)', () => go(1)), mk('✕', 'Close (Esc)', close));
    area.appendChild(bar);

    input.addEventListener('input', () => run(false));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
    });
    observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(() => run(true), 250); });
    observer.observe(panel, { childList: true });
    input.focus();
  }

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      open();
    }
  });
  return open;
}