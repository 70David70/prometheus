// electron/ai-page/adapters.js
// Provider adapter registry. PURE DATA ONLY: no DOM access, no helper calls.
// This file is loaded both as a content script and via importScripts() in the
// service worker, so it must not touch `window`/`document`.
//
// Selector lists are ORDERED CANDIDATES. Resolution tries each in turn and uses
// the first that yields a visible match. That is the drift-tolerance mechanism:
// when a provider renames a class, the next candidate (usually attribute- or
// structure-based) still resolves, and the probe reports which one won so the
// list can be re-tightened with evidence instead of guesswork.

(function () {
  const adapters = [
    {
      id: 'qwen',
      name: 'Qwen',
      hostTest: /(^|\.)(qwen|qwenlm)\.ai$/i,

      // Dock window (driven by background.js + dock-manager.js).
      dock: {
        homeUrl: 'https://chat.qwen.ai/',
        window: { width: 520, height: 780 },
        sidebar: '.sidebar-side',
        sidebarCollapsed: ['sidebar-hide-side', 'sidebar-floating-collapse'],
        expandButton: '.sidebar-side-fold-container-open',
        projectListWrapper: '.project-list-wrapper',
        projectListHidden: 'project-list-hidden',
        project: {
          item: '.project-item',
          itemText: '.project-item-text',
          itemHeader: '.project-item-header',
          itemLeft: '.project-item-left',
          selectedClass: 'project-item-selected',
          createButton: [],
          createText: /new\s+project/i,
          nameInput: [
            '.pnn-edit__input',
            '.ant-modal input[type="text"]',
            '[role="dialog"] input',
            '.ant-modal input'
          ],
          confirmText: /create|confirm|ok|save|done|add/i
        }
      },

      selectors: {
        // The editable composer.
        composer: [
          'textarea.message-input-textarea',
          'textarea[placeholder="Ask Qwen"]',
          '.message-input-wrapper textarea',
          '.message-input textarea',
          'textarea[placeholder]',
          'div[contenteditable="true"]',
          'textarea'
        ],

        // Explicit send controls, most specific first.
        sendButton: [
          '.message-input-right-button-send button',
          '.chat-prompt-send-button button',
          'button.send-button',
          'button[aria-label="Send"]',
          'button[aria-label*="send" i]',
          'button[type="submit"]'
        ],

        // Stop/cancel control, present only while generating.
        stopControl: [
          'button[aria-label="Stop"]',
          'button[aria-label*="stop" i]',
          'button[aria-label*="cancel" i]',
          'button[class*="stop" i]',
          '.message-input-right-button-send button[aria-label*="stop" i]'
        ],

        // OUTER assistant message container. Used for counting turns and for
        // scoped completion detection. Must not match user messages.
        assistantRoot: [
          '.qwen-chat-message-assistant',
          '[class*="chat-message-assistant"]',
          '[data-message-author-role="assistant"]',
          '[class*="assistant-message"]'
        ],

        // INNER content element to convert to Markdown. Scraping this instead of
        // the root is what keeps "Thinking completed" and footer chrome out.
        assistantContent: [
          '.response-message-content',
          '[class*="response-message-content"]',
          '.custom-qwen-markdown',
          '.qwen-markdown'
        ],

        // Completion markers, searched WITHIN an assistant root only.
        // (User messages also have footers, so scoping matters.)
        completion: [
          '.response-message-footer-actions',
          '[class*="response-message-footer"]',
          'button[aria-label="Copy"]',
          'button[aria-label*="Good Response" i]',
          'button[aria-label*="Bad Response" i]',
          '.qwen-chat-package-comp-new-action-control'
        ],

        // Positive "still generating" markers.
        generating: [
          '.qwen-chat-thinking-status-card:not(.qwen-chat-thinking-status-card-completed)',
          '.chat-detail-skeleton:not(.chat-detail-skeleton-loaded)',
          '[data-streaming="true"]'
        ],

        // Comparison / "pick a response" UI: wait for the human, never auto-scrape.
        comparison: [
          '.response-choice',
          '.qwen-chat-message-select-turn-message',
          '[class*="response-choice"]',
          '[class*="select-turn-message"]'
        ],

        // Qwen error cards and auto-retry button
        errorCard: [
          '.qwen-messsage-status.qwen-alert',
          '[class*="alert"][class*="error"]'
        ],
        retryButton: [
          'button[aria-label="Regenerate"]',
          'button[aria-label*="regenerate" i]'
        ],

        // Code block internals, used by the Markdown converter.
        codeHeader: [
          '.qwen-markdown-code-header',
          '[class*="code-header"]',
          '[class*="header-wrapper"]'
        ],
        codeNoise: [
          '.qwen-markdown-code-header-wrapper',
          '.qwen-markdown-code-header-actions',
          '[class*="code-header"]',
          '[class*="header-wrapper"]',
          '[class*="header-actions"]',
          '[class*="collapse"]',
          '[class*="gutter"]',
          '[class*="line-number"]',
          '[class*="line-numbers"]',
          '[class*="linenumber"]'
        ]
      },

      // Text fallbacks for states that have no stable selector.
      textSignals: {
        comparison: [/which response do you prefer/i, /select one to continue/i]
      }
    },

    {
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
    },

    {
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
    }
  ];

  // `globalThis` so this file also works inside the MV3 service worker.
  globalThis.CockpitAdapters = adapters;
})();