import { avatars, particles, mascot } from '../_kit.js';

export default {
  css: 'theme.css',
  strings: { placeholder: 'What should we build?', streaming: 'Thawing ideas' },
  decorate: avatars('🧑‍💻', '🐧'),
  mount(ctx) {
    particles(ctx, { count: 18, glyph: '❄', min: 8, max: 16, dur: [10, 20], cls: 'fall' });
    return mascot(ctx, { faces: { idle: '⛄', busy: '🥶', done: '🎿', oops: '🌨️' }, says: { busy: 'Brrr, thinking…', done: 'All set!', oops: 'Snowed in' } });
  },
  id: 'nord', label: 'Nord', scheme: 'dark',
  vars: {
    '--bg-primary': '#2e3440', '--bg-secondary': '#2b303b', '--bg-card': '#3b4252', '--bg-input': '#2e3440',
    '--bg-hover': '#434c5e', '--border-color': '#3b4252', '--border-light': '#4c566a', '--border-accent': '#616e88',
    '--text-primary': '#eceff4', '--text-secondary': '#d8dee9', '--text-muted': '#9aa5b8', '--text-label': '#e5e9f0',
    '--accent-blue': '#5e81ac', '--accent-blue-light': '#88c0d0', '--accent-green': '#a3be8c', '--accent-red': '#bf616a',
    '--accent-yellow': '#ebcb8b', '--bg-code': '#272c36',
    '--msg-user-bg': '#434c5e', '--msg-user-radius': '14px'
  },
  attrs: { msg: 'plain', input: 'soft' }
};