// electron/ai-page/adapters.js
// Provider adapter registry. PURE DATA ONLY: no DOM access, no helper calls.
// This file is bundled into each AI view's preload by electron/build-ai-preload.js
// (there is no window yet at load time), so it must not touch `window`/`document`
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

      // Dock config (used by electron/ai-page/dock-manager.js).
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
    },

    {
      id: 'deepseek',
      name: 'DeepSeek',
      hostTest: /(^|\.)deepseek\.com$/i,

      // Text of the "chat is too long, start a new chat" notice. UNVERIFIED
      // wording; widen it if the real message differs.
      lengthLimitText: /length limit|chat length|maximum.{0,30}length|start a new chat/i,

      // The "New chat" icon button (top left) has no text. Its SVG path is the
      // durable identity; the class hash (_4f3769f) may change on a rebuild.
      newChatIconPath: 'M8 0.599609C3.91309 0.599609',

      selectors: {
        composer: [
          'textarea[placeholder="Message DeepSeek"]',
          'textarea[placeholder*="DeepSeek"]',
          'textarea'
        ],

        // Send vs stop are visually identical icon buttons that share
        // .ds-button--primary .ds-button--circle. DeepSeek distinguishes them
        // only by two auto-generated class hashes: send carries `bd74640a`,
        // stop carries `_52c986b` but NOT `bd74640a`. The class hash could
        // change if DeepSeek rebuilds their CSS modules; if the adapter stops
        // working, this is the first place to look. See the note at the bottom.
        sendButton: [
          'div.ds-button--primary.ds-button--circle.bd74640a'
        ],

                // Stop button: same base classes, no `bd74640a`. Matches only when
        // the AI is generating (during idle, the send button is on-screen
        // with bd74640a, so :not(.bd74640a) doesn't match anything usable).
        stopControl: [
          'div.ds-button--primary.ds-button--circle:not(.bd74640a)'
        ],

        // Error toast shown when DeepSeek's context limit is reached. The
        // text contains "Length limit reached". content-chat.js checks this
        // on every tick, and if matched, captures the thinking tail and
        // finishes with captureStatus='length-limit' so Forge can auto-reload.
        // Where the notice may appear. Only short elements are tested (see
        // findLengthLimitNotice), so broad selectors are safe.
        lengthLimitToast: [
          '.ds-toast--error',
          '.ds-toast',
          '[role="alert"]',
          '[class*="toast"]',
          '[class*="notice"]'
        ],

        // DeepSeek's internal "thinking" panel. Its content lives inside
        // .ds-markdown under .ds-think-content. We scrape the .ds-markdown
        // directly so partial renders still resolve. Query uses textContent
        // (not isVisible) because the panel may be collapsed after thinking
        // finishes.
        thinkingContent: [
          '.ds-think-content .ds-markdown',
          '.ds-think-content'
        ],

        // DeepSeek splits very long responses into chunks and inserts a
        // "Continue" button when it pauses. content-chat.js clicks it
        // automatically so the user does not have to. The button text is
        // verified to be exactly "Continue" before clicking, so if these
        // selectors also match some other neutral-outlined button, it is
        // skipped. Selector list is deliberately broad so a class-hash
        // rename does not break the mechanism.
        continueButton: [
          'div[role="button"].ds-button--outlinedNeutral',
          'div[role="button"].ds-button--outlined',
          'div[role="button"]'
        ],

        // Assistant message wrapper. User messages are also `.ds-message`,
        // but only assistant messages contain a .ds-assistant-message-main-content
        // inside — :has() filters to assistant only. Using the wrapper (not
        // the inner markdown) means completion markers *outside* the content
        // div, in the action row, are still discoverable by completionMarker().
        assistantRoot: [
          '.ds-message:has(.ds-assistant-message-main-content)'
        ],

        // Inner markdown content. contentOf() falls back to the root if not
        // found, so an empty array would also work — keeping the explicit
        // selector makes the intent clear and gives us a hook if DeepSeek
        // renames the inner class.
        assistantContent: [
          '.ds-assistant-message-main-content',
          '.ds-markdown'
        ],

        // Response action row appears only after a response finishes. The
        // Read aloud button is the most specific signal; .db183363 is the
        // shared class across copy/retry/like/dislike/read-aloud — any of
        // them being present means the response is done. Both used together
        // so a rename of either alone doesn't break capture.
        completion: [
          '[aria-label="Read aloud"]',
          '.ds-button.db183363'
        ],

        // stopControl above covers "still generating"; no separate marker
        // needed (DeepSeek has no visible streaming indicator we can hook).
        generating: [],

        // Class substrings skipped when converting to Markdown (DeepSeek's
        // banner above each code block: language label + Copy/Download).
        noise: ['code-block-banner'],

        // Candidates for the New chat button; filtered by newChatIconPath.
        newChatButton: [
          'div[role="button"]._4f3769f',
          'div[role="button"].ds-button--iconLabelPrimary',
          'div[role="button"]'
        ],

        comparison: [],

        codeHeader: ['[class*="code-header"]'],
        codeNoise: ['[class*="header"]', '[class*="gutter"]', '[class*="line-number"]']
      },

      textSignals: { comparison: [] }
    }
  ];

  // `globalThis` so this file also works inside the MV3 service worker.
  globalThis.CockpitAdapters = adapters;
})();