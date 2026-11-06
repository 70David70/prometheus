// forge/js/palette.js  —  Ctrl+K command palette. All text goes in through textContent.
export function setupPalette(getCommands) {
  let overlay = null;

  function close() { if (overlay) { overlay.remove(); overlay = null; } }

  function open() {
    close();
    const cmds = getCommands();
    let items = cmds, active = 0;

    overlay = document.createElement('div');
    overlay.className = 'palette-overlay';
    const box = document.createElement('div');
    box.className = 'palette';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'palette-input';
    input.placeholder = 'Type a command…';
    const list = document.createElement('div');
    list.className = 'palette-list';
    box.append(input, list);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const run = (c) => { close(); try { c.run(); } catch (e) { console.warn('[palette]', e); } };

    function render() {
      const q = input.value.trim().toLowerCase();
      items = cmds.filter(c => !q || c.label.toLowerCase().includes(q) || String(c.hint || '').toLowerCase().includes(q));
      active = Math.max(0, Math.min(active, items.length - 1));
      list.textContent = '';
      items.forEach((c, i) => {
        const row = document.createElement('div');
        row.className = 'palette-item' + (i === active ? ' active' : '');
        const l = document.createElement('span'); l.textContent = c.label;
        const h = document.createElement('span'); h.className = 'palette-hint'; h.textContent = c.hint || '';
        row.append(l, h);
        row.addEventListener('click', () => run(c));
        row.addEventListener('mousemove', () => { if (active !== i) { active = i; render(); } });
        list.appendChild(row);
      });
      const a = list.querySelector('.active');
      if (a) a.scrollIntoView({ block: 'nearest' });
    }

    input.addEventListener('input', () => { active = 0; render(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(active + 1, items.length - 1); render(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); render(); }
      else if (e.key === 'Enter' && items[active]) { e.preventDefault(); run(items[active]); }
    });
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    render();
    input.focus();
  }

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      overlay ? close() : open();
    }
  });
  return open;
}