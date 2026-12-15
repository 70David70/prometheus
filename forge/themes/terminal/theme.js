//themes/terminal/theme.js
import { tags, mascot } from '../_kit.js';

export default {
  css: 'theme.css',
  strings: { placeholder: 'type a task, press enter_', streaming: 'receiving' },
  decorate: tags('you$', 'ai>'),
  mount(ctx) {
    for (const c of ['tm-scan', 'tm-vig']) { const d = document.createElement('div'); d.className = c; ctx.layer(d); }
    return mascot(ctx, { faces: { idle: '[ idle ]', busy: '[ busy ]', done: '[ ok ]', oops: '[ err ]' }, says: { busy: 'compiling thoughts…', done: 'exit 0', oops: 'exit 1' } });
  },
  id: 'terminal', label: 'Terminal', scheme: 'dark',
  vars: {
    '--font-ui': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    '--bg-primary': '#050805', '--bg-secondary': '#080d08', '--bg-card': '#0b110b', '--bg-input': '#060a06',
    '--bg-hover': '#12200f', '--border-color': '#14301a', '--border-light': '#1c4a26', '--border-accent': '#2b7a3d',
    '--text-primary': '#c8f7d4', '--text-secondary': '#7fcf95', '--text-muted': '#4d8a5e', '--text-label': '#a5ecb8',
    '--accent-blue': '#1fbf6a', '--accent-blue-light': '#39ff88', '--accent-green': '#39ff88', '--accent-red': '#ff5c5c',
    '--accent-yellow': '#e6e65c', '--bg-code': '#030603',
    '--bg-image': 'radial-gradient(900px 480px at 50% -8%, rgba(57,255,136,.09), transparent 62%)',
    '--msg-user-bg': 'transparent', '--msg-user-radius': '0px', '--input-radius': '4px', '--radius-md': '4px', '--radius-lg': '4px'
  },
  attrs: { msg: 'terminal', input: 'flat' }
};