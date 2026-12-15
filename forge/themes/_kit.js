//themes/_kit.js
// Shared helpers for themes. Everything inserted goes through textContent.
export function avatars(user, ai, cls = 'th-avatar') {
  return (row, info) => {
    if (info.role === 'event') return;
    const a = document.createElement('span');
    a.className = cls + ' ' + info.role;
    a.dataset.themeDeco = '';
    a.textContent = info.role === 'user' ? user : ai;
    if (info.role === 'user') row.appendChild(a); else row.insertBefore(a, row.firstChild);
  };
}
export const tags = (user, ai) => avatars(user, ai, 'th-tag');

// cls: 'fall' | 'rise' | 'twinkle' | 'drift'
export function particles(ctx, { count = 14, glyph = '•', min = 10, max = 20, dur = [9, 18], cls = 'fall' }) {
  for (let i = 0; i < count; i++) {
    const p = document.createElement('span');
    p.className = 'th-particle ' + cls;
    p.textContent = glyph;
    const top = (cls === 'twinkle' || cls === 'drift') ? 'top:' + (Math.random() * (cls === 'drift' ? 55 : 100)) + '%;' : '';
    p.style.cssText = top + 'left:' + (Math.random() * 100) + '%;font-size:' + (min + Math.random() * (max - min)) + 'px;' +
      'animation-duration:' + (dur[0] + Math.random() * (dur[1] - dur[0])) + 's;animation-delay:-' + (Math.random() * dur[1]) + 's';
    ctx.layer(p);
  }
}

// A little character at the bottom left that reacts to generating / reply / error.
export function mascot(ctx, { faces, says = {}, cls = '' }) {
  const m = document.createElement('div');
  m.className = 'th-mascot ' + cls;
  const say = document.createElement('span'); say.className = 'th-say';
  const face = document.createElement('span'); face.className = 'th-face';
  m.append(say, face);
  ctx.layer(m);
  let timer = null;
  const set = (f, s, ms) => {
    face.textContent = f; say.textContent = s || ''; say.style.opacity = s ? '1' : '0';
    clearTimeout(timer);
    if (ms) timer = setTimeout(() => set(faces.idle, ''), ms);
  };
  set(faces.idle, '');
  ctx.on('generating', (on) => { if (on) set(faces.busy, says.busy); else if (face.textContent === faces.busy) set(faces.idle, ''); });
  ctx.on('reply', () => set(faces.done, says.done, 4000));
  ctx.on('error', () => set(faces.oops, says.oops, 5000));
  return () => clearTimeout(timer);
}