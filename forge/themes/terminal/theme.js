export default {
  id: 'terminal', label: 'Terminal', scheme: 'dark',
  vars: {
    '--font-ui': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    '--bg-primary': '#050805', '--bg-secondary': '#080d08', '--bg-card': '#0b110b', '--bg-input': '#060a06',
    '--bg-hover': '#12200f', '--border-color': '#14301a', '--border-light': '#1c4a26', '--border-accent': '#2b7a3d',
    '--text-primary': '#c8f7d4', '--text-secondary': '#7fcf95', '--text-muted': '#4d8a5e', '--text-label': '#a5ecb8',
    '--accent-blue': '#1fbf6a', '--accent-blue-light': '#39ff88', '--accent-green': '#39ff88', '--accent-red': '#ff5c5c',
    '--accent-yellow': '#e6e65c', '--bg-code': '#030603',
    '--msg-user-bg': 'transparent', '--msg-user-radius': '0px', '--input-radius': '4px', '--radius-md': '4px', '--radius-lg': '4px'
  },
  attrs: { msg: 'terminal', input: 'flat' }
};