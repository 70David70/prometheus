// Copy this folder, rename it, change `id`, and add the id to THEME_IDS in themes/index.js.
// Every key except id and label is optional.
export default {
  id: 'my-theme',
  label: 'My theme',
  scheme: 'dark',                       // 'dark' | 'light' (native controls, scrollbars)

  // Colors and sizes: any CSS variable from css/style.css and css/codex.css.
  vars: {
    '--bg-primary': '#101010',
    '--accent-blue-light': '#ff8800'
    // '--msg-user-bg', '--msg-user-radius', '--msg-ai-bg', '--msg-ai-border', '--msg-ai-radius',
    // '--msg-ai-pad', '--input-radius', '--input-shadow', '--font-ui', '--font-mono' ...
  },

  attrs: { msg: 'plain', input: 'soft' },   // data-msg / data-input on <html>; target them in theme.css

  css: 'theme.css',                     // optional file in this folder; loaded ONLY while the theme is active

  strings: {                            // optional text overrides
    placeholder: 'Ask me anything…',
    streaming: 'Thinking…'
  },

  // Runs for every chat message (role: 'user' | 'assistant' | 'event').
  // Anything you add must have the attribute data-theme-deco so it is removed on theme switch.
  decorate(row, info, ctx) {
    // const a = document.createElement('span'); a.dataset.themeDeco = ''; a.textContent = '★'; row.prepend(a);
  },

  // Runs once when the theme is activated. Return a function to clean up timers.
  // ctx: on(event, cb) for 'generating' | 'send' | 'reply' | 'error', layer(el) adds a
  // fixed full-screen overlay element, asset('file.png') gives a URL inside this folder.
  mount(ctx) {
    // ctx.on('reply', () => console.log('done'));
    // return () => { };
  }
};