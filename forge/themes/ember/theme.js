import { avatars, particles, mascot } from '../_kit.js';

export default {
  css: 'theme.css',
  strings: { placeholder: 'Light the fire: what are we building?', streaming: 'Forging' },
  decorate: avatars('🧑‍🔧', '🔥'),
  mount(ctx) {
    particles(ctx, { count: 26, glyph: '•', min: 5, max: 11, dur: [6, 12], cls: 'rise' });
    return mascot(ctx, { faces: { idle: '🕯️', busy: '🔥', done: '🌟', oops: '💥' }, says: { busy: 'Stoking the forge…', done: 'Forged!', oops: 'It cracked' } });
  },
  id: 'ember', label: 'Ember', scheme: 'dark',
  vars: {
    '--bg-primary': '#161210', '--bg-secondary': '#1c1714', '--bg-card': '#231d19', '--bg-input': '#1a1512',
    '--bg-hover': '#32271f', '--border-color': '#302620', '--border-light': '#3d3028', '--border-accent': '#5a4637',
    '--text-primary': '#f3e9e0', '--text-secondary': '#bba998', '--text-muted': '#8d7b6b', '--text-label': '#e0d0c2',
    '--accent-blue': '#e8833a', '--accent-blue-light': '#ffa45c', '--accent-green': '#8fd694', '--accent-red': '#f0616d',
    '--accent-yellow': '#f5c451', '--bg-code': '#110d0b',
    '--msg-user-bg': '#3a2b20', '--msg-user-radius': '16px'
  },
  attrs: { msg: 'plain', input: 'glow' }
};