// electron/ai-page/providers/chatgpt.js
(function() {
  globalThis.CockpitAdapters.push({
    id: 'chatgpt',
    name: 'ChatGPT',
    hostTest: /(^|\.)chatgpt\.com$/i,
    dock: { homeUrl: 'https://chatgpt.com/' },
    selectors: {
        composer: [
          'textarea#prompt-textarea',
          'div#prompt-textarea',
          'textarea'
        ],
        sendButton: [
          'button[data-testid="send-button"]',
          'button[aria-label*="Send" i]'
        ],
        stopControl: [
          'button[data-testid="stop-button"]',
          'button[aria-label*="Stop" i]'
        ],
        assistantRoot: [
          '[data-message-author-role="assistant"]'
        ],
        assistantContent: [
          '[data-message-author-role="assistant"] .markdown',
          '[data-message-author-role="assistant"]'
        ],
        completion: [
          'button[data-testid*="copy"]',
          'button[aria-label*="copy" i]'
        ],
        generating: [
          '.result-streaming',
          '[class*="skeleton"]'
        ],
        comparison: [],
        codeHeader: ['[class*="code-header"]'],
        codeNoise: ['[class*="header"]', '[class*="gutter"]']
      },
    textSignals: { comparison: [] }
  });
})();