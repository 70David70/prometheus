// electron/ai-page/providers/claude.js
(function() {
  globalThis.CockpitAdapters.push({
    id: 'claude',
    name: 'Claude',
    hostTest: /(^|\.)claude\.ai$/i,
    dock: { homeUrl: 'https://claude.ai/new' },
    selectors: {
        composer: [
          'div[contenteditable="true"][data-lexical-editor]',
          '[contenteditable="true"]',
          'textarea'
        ],
        sendButton: [
          'button[aria-label*="Send" i]',
          'button[type="submit"]'
        ],
        stopControl: [
          'button[aria-label*="Stop" i]',
          'button[aria-label*="cancel" i]'
        ],
        assistantRoot: [
          '[data-message-author-role="assistant"]',
          '[class*="assistant"]'
        ],
        assistantContent: [
          '[data-test-render-count]',
          '.font-claude',
          'font > div'
        ],
        completion: [
          '[data-is-streaming="false"]',
          'button[aria-label*="copy" i]'
        ],
        generating: [
          '[data-is-streaming="true"]',
          '[class*="skeleton"]'
        ],
        comparison: [],
        codeHeader: ['[class*="code-header"]'],
        codeNoise: ['[class*="header"]', '[class*="gutter"]', '[class*="line-number"]']
      },
    textSignals: { comparison: [] }
  });
})();