import { avatars, particles, mascot } from '../_kit.js';

export default {
  css: 'theme.css',
  strings: { placeholder: 'Describe what you want to create…', streaming: 'Weaving' },
  decorate: avatars('🧑‍🚀', '🔮'),
  mount(ctx) {
    for (const c of ['a', 'b', 'c']) { const d = document.createElement('div'); d.className = 'au-blob ' + c; ctx.layer(d); }
    particles(ctx, { count: 18, glyph: '✦', min: 8, max: 16, dur: [3, 8], cls: 'twinkle' });
    return mascot(ctx, { faces: { idle: '🔮', busy: '🌀', done: '✨', oops: '💫' }, says: { busy: 'Channeling…', done: 'Ta-da!', oops: 'The stars misaligned' } });
  },
  id: 'aurora', label: 'Aurora', scheme: 'dark',
  vars: {
    '--bg-primary': '#0e0b1a', '--bg-secondary': '#130f24', '--bg-card': '#191330', '--bg-input': '#120e22',
    '--bg-hover': '#261d47', '--border-color': '#2b2250', '--border-light': '#3a2d6b', '--border-accent': '#5640a0',
    '--text-primary': '#efeaff', '--text-secondary': '#b5a9e0', '--text-muted': '#8174b8', '--text-label': '#d6ccf7',
    '--accent-blue': '#8b5cf6', '--accent-blue-light': '#b18cff', '--accent-green': '#5ee3b0', '--accent-red': '#ff6b8b',
    '--accent-yellow': '#ffd166', '--bg-code': '#0a0814',
    '--msg-user-bg': 'linear-gradient(135deg,#7c4dff,#4f7cff)', '--msg-user-color': '#ffffff', '--msg-user-radius': '20px',
    '--msg-ai-bg': '#191330', '--msg-ai-border': '#3a2d6b', '--msg-ai-radius': '16px', '--msg-ai-pad': '12px 16px',
    '--input-radius': '24px'
  },
  attrs: { msg: 'plain', input: 'glow' }
};