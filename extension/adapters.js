window.CockpitAdapters = [
  {
    id: 'qwen',
    hostTest: /(^|\.)qwen\.ai$|(^|\.)qwenlm\.ai$/i,
    input: [
      'textarea.message-input-textarea',
      'textarea[placeholder="Ask Qwen"]',
      'div.message-input-wrapper textarea',
      'textarea'
    ],
    sendScopes: ['.message-input-wrapper', '.message-input', 'form', 'main', 'body'],
    stop: ['button[aria-label*="stop" i]', 'button[class*="stop" i]'],
    messages: [
      '[data-message-author-role="assistant"]',
      '.chat-message-assistant',
      '[class*="assistant-message"]',
      '[class*="chat-message"]',
      '[class*="message-content"]',
      '.markdown-body',
      '[class*="markdown"]'
    ]
  },
  {
    id: 'claude',
    hostTest: /(^|\.)claude\.ai$/i,
    input: ['div[contenteditable="true"][data-lexical-editor]', 'textarea', '[contenteditable="true"]'],
    sendScopes: ['form', 'main', 'body'],
    stop: ['button[aria-label*="Stop" i]'],
    messages: ['[data-is-streaming]', '[data-test-render-count]', 'font > div', '.font-claude']
  },
  {
    id: 'chatgpt',
    hostTest: /(^|\.)chatgpt\.com$/i,
    input: ['textarea#prompt-textarea', 'div#prompt-textarea', 'textarea'],
    sendScopes: ['form', 'main', 'body'],
    stop: ['button[aria-label*="Stop" i]', 'button[data-testid="stop-button"]'],
    messages: ['[data-message-author-role="assistant"]']
  }
];