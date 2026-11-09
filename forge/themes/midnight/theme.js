import { avatars, particles, mascot } from '../_kit.js';

export default {
  css: 'theme.css',
  strings: { placeholder: 'Ask Prometheus to build something…', streaming: 'Thinking' },
  decorate: avatars('🧑‍💻', '✦'),
  mount(ctx) {
    particles(ctx, { count: 36, glyph: '·', min: 14, max: 26, dur: [3, 7], cls: 'twinkle' });
    return mascot(ctx, { faces: { idle: '🌙', busy: '🛰️', done: '⭐', oops: '☄️' }, says: { busy: 'Computing…', done: 'Done!', oops: 'Hit a snag' } });
  },
  id: 'midnight', label: 'Midnight (default)', scheme: 'dark',
  vars: {
    '--bg-primary': '#121315', '--bg-secondary': '#17181b', '--bg-card': '#1c1d21', '--bg-input': '#141517',
    '--bg-hover': '#26272c', '--border-color': '#2a2b30', '--border-light': '#34353b', '--border-accent': '#464851',
    '--text-primary': '#ececf1', '--text-secondary': '#a1a3ad', '--text-muted': '#75777f', '--text-label': '#c9cad2',
    '--accent-blue': '#5b8cff', '--accent-blue-light': '#8aa9ff', '--accent-green': '#4cd38f',
    '--accent-red': '#ef6a76', '--accent-yellow': '#f2c75c', '--accent-orange': '#f4a24a', '--bg-code': '#0d0e10'
  },
  attrs: { msg: 'plain', input: 'soft' }
};