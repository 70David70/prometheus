// forge/js/ui/hero.js — the empty-chat screen: a greeting, a few starters, and what is still missing.
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const ICON = {
  map: '<path d="M2 4l4-1.5 4 1.5 4-1.5v9.5l-4 1.5-4-1.5-4 1.5z"/><path d="M6 2.5V12M10 4v9.5"/>',
  bug: '<rect x="5" y="4.5" width="6" height="8" rx="3"/><path d="M8 7v5M5 8H2.5M13.5 8H11M5.5 5 4 3.5M10.5 5 12 3.5"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  test: '<path d="M3 8.5l3 3 7-7"/>'
};
const STARTERS = [
  { icon: 'map', label: 'Explain this project', text: 'Explain how this project is structured and how to run it.' },
  { icon: 'bug', label: 'Find and fix a bug', text: 'Find and fix a bug in ' },
  { icon: 'plus', label: 'Add a feature', text: 'Add a feature: ' },
  { icon: 'test', label: 'Write tests', text: 'Write tests for ' }
];

function svg(inner, size, stroke) {
  const s = document.createElement('span');
  s.className = 'hero-icon';
  s.innerHTML = '<svg width="' + size + '" height="' + size + '" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="' + (stroke || 1.5) + '" stroke-linecap="round" stroke-linejoin="round">' + inner + '</svg>';   // static markup, no user text
  return s;
}

function logo() {
  const s = document.createElement('span');
  s.className = 'hero-logo';
  s.innerHTML = '<svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden="true"><defs><linearGradient id="heroFlame" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6b93ff"/><stop offset="1" stop-color="#3fcf8e"/></linearGradient></defs><path d="M32 4c2 10 14 16 14 32a14 14 0 0 1-28 0c0-8 4-12 8-17 1 5 3 7 6 8-2-9-2-15 0-23z" fill="url(#heroFlame)"/></svg>';
  return s;
}

let host = null, opts = null, lastSig = '';

function build() {
  const setup = opts.getSetup();
  lastSig = JSON.stringify(setup);
  const root = el('div', 'empty-hero');
  root.append(logo(), el('h1', 'hero-title', 'What are we building?'),
    el('p', 'hero-sub', 'Describe a task. Prometheus plans it, edits your files and runs commands on your machine.'));

  const where = opts.getWhere ? opts.getWhere() : '';
  if (where) root.append(el('p', 'hero-where', where));

  const chips = el('div', 'hero-chips');
  for (const s of STARTERS) {
    const b = el('button', 'hero-chip');
    b.type = 'button';
    b.append(svg(ICON[s.icon], 14), document.createTextNode(s.label));
    b.addEventListener('click', () => opts.fill(s.text));   // fills the box, never sends: you stay in control
    chips.append(b);
  }
  root.append(chips);

  const todo = [];
  if (!setup.bridge) todo.push(['Connect to the bridge', 'Add token', opts.openSettings]);
  if (!setup.folder) todo.push(['Choose the project folder', 'Choose…', opts.chooseFolder]);
  if (!setup.agent) todo.push(['Connect an AI model', 'Pick a model', opts.pickModel]);
  if (todo.length) {
    const card = el('div', 'hero-setup');
    card.append(el('div', 'hero-setup-title', 'Before you start'));
    for (const [text, label, run] of todo) {
      const r = el('div', 'hero-setup-row');
      r.append(el('span', 'hero-setup-dot'), el('span', 'hero-setup-text', text));
      const b = el('button', 'mini', label);
      // This click may open a menu; it must not also count as an "outside click"
      // that closes the menu it just opened.
      b.addEventListener('click', (e) => { e.stopPropagation(); run(); });
      r.append(b);
      card.append(r);
    }
    root.append(card);
  } else {
    const hint = el('p', 'hero-keys');
    const k = (t) => el('kbd', '', t);
    hint.append(k('/'), document.createTextNode(' commands · '), k('Ctrl'), document.createTextNode(' '), k('K'), document.createTextNode(' palette'));
    root.append(hint);
  }
  return root;
}

export function mountHero(panel, o) {
  host = panel;
  opts = o;
  panel.textContent = '';
  panel.appendChild(build());
}

// Cheap: redraws only when what is missing changed.
export function refreshHero() {
  if (!host || !host.isConnected || !opts) return;
  const node = host.querySelector(':scope > .empty-hero');
  if (!node) return;
  if (JSON.stringify(opts.getSetup()) === lastSig) return;
  node.replaceWith(build());
}