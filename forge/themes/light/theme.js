import { avatars, particles, mascot } from '../_kit.js';

export default {
  css: 'theme.css',
  strings: { placeholder: 'What shall we make today?', streaming: 'Working' },
  decorate: avatars('🙂', '🌤️'),
  mount(ctx) {
    particles(ctx, { count: 6, glyph: '☁', min: 30, max: 52, dur: [50, 90], cls: 'drift' });
    return mascot(ctx, { faces: { idle: '😎', busy: '🤓', done: '🥳', oops: '😵' }, says: { busy: 'On it…', done: 'Finished!', oops: 'Oops' } });
  },
  id: 'light', label: 'Daylight', scheme: 'light',
  vars: {
    '--bg-primary': '#ffffff', '--bg-secondary': '#f6f6f7', '--bg-card': '#ffffff', '--bg-input': '#ffffff',
    '--bg-hover': '#ececee', '--border-color': '#e3e3e6', '--border-light': '#d5d5da', '--border-accent': '#b9b9c1',
    '--text-primary': '#1a1a1c', '--text-secondary': '#55565d', '--text-muted': '#85868e', '--text-label': '#2c2c30',
    '--accent-blue': '#2f5bea', '--accent-blue-light': '#4f78f5', '--accent-green': '#1f9d62', '--accent-red': '#d6404c',
    '--accent-yellow': '#b78a12', '--accent-orange': '#d9731c', '--bg-code': '#f3f3f5',
    '--msg-user-bg': '#efeff2', '--input-shadow': '0 6px 24px rgba(20,20,40,.08)'
  },
  attrs: { msg: 'plain', input: 'soft' }
};