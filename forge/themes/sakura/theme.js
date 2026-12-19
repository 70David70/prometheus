// themes/sakura/theme.js
const FACE = { idle: '(｡•ᴗ•｡)', busy: '(๑•̀ㅂ•́)و✧', done: '(≧◡≦)', oops: '(；д；)' };

export default {
  id: 'sakura', label: 'Sakura (anime)', scheme: 'light',
  vars: {
    '--font-ui': '"Nunito", "Segoe UI", system-ui, sans-serif',
    '--bg-primary': '#fff7fa', '--bg-secondary': '#ffeef4', '--bg-card': '#ffffff', '--bg-input': '#ffffff',
    '--bg-hover': '#ffe1ec', '--border-color': '#f6d3df', '--border-light': '#f1bfd1', '--border-accent': '#e79ab8',
    '--text-primary': '#3a2430', '--text-secondary': '#7a5566', '--text-muted': '#a98595', '--text-label': '#4d2f3d',
    '--accent-blue': '#e25a8f', '--accent-blue-light': '#f27aa8', '--accent-green': '#3bb58a', '--accent-red': '#e0455f',
    '--accent-yellow': '#e9a21f', '--accent-orange': '#e8813a', '--bg-code': '#fff0f5',
    '--msg-user-bg': 'linear-gradient(135deg,#ff8fb8,#f06a9f)', '--msg-user-color': '#ffffff', '--msg-user-radius': '22px',
    '--msg-ai-bg': '#ffffff', '--msg-ai-border': '#f1bfd1', '--msg-ai-radius': '20px', '--msg-ai-pad': '12px 16px',
    '--bg-image': 'radial-gradient(1100px 560px at 88% -8%, #ffe1ec 0%, transparent 62%), radial-gradient(800px 460px at 0% 105%, #ffeaf2 0%, transparent 58%)',
    '--input-radius': '28px', '--input-shadow': '0 10px 30px rgba(226,90,143,.18)'
  },
  attrs: { msg: 'plain', input: 'glow' },
  css: 'theme.css',
  strings: { placeholder: 'Tell me what to build~   (Enter to send)', streaming: 'Thinking hard…' },

  decorate(row, info) {
    if (info.role === 'event') return;
    const a = document.createElement('span');
    a.className = 'sk-avatar ' + info.role;
    a.dataset.themeDeco = '';
    a.textContent = info.role === 'user' ? '🍡' : '🌸';
    if (info.role === 'user') row.appendChild(a); else row.insertBefore(a, row.firstChild);
  },

  mount(ctx) {
    for (let i = 0; i < 14; i++) {
      const p = document.createElement('span');
      p.className = 'sk-petal';
      p.textContent = '🌸';
      p.style.cssText = 'left:' + (Math.random() * 100) + '%;font-size:' + (10 + Math.random() * 10) + 'px;' +
        'animation-duration:' + (9 + Math.random() * 9) + 's;animation-delay:-' + (Math.random() * 14) + 's';
      ctx.layer(p);
    }
    const m = document.createElement('div');
    m.className = 'sk-mascot';
    m.innerHTML = '<span class="sk-say"></span><span class="sk-face"></span>';   // static markup, no user text
    ctx.layer(m);
    const face = m.querySelector('.sk-face'), say = m.querySelector('.sk-say');
    let timer = null;
    const set = (f, s, ms) => {
      face.textContent = f; say.textContent = s || ''; say.style.opacity = s ? '1' : '0';
      clearTimeout(timer);
      if (ms) timer = setTimeout(() => set(FACE.idle, ''), ms);
    };
    set(FACE.idle, '');
    ctx.on('generating', (on) => { if (on) set(FACE.busy, 'Working on it…'); else if (face.textContent === FACE.busy) set(FACE.idle, ''); });
    ctx.on('reply', () => set(FACE.done, 'All done!', 4000));
    ctx.on('error', () => set(FACE.oops, 'Something went wrong…', 5000));
    return () => clearTimeout(timer);
  }
};