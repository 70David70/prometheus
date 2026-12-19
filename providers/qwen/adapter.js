// providers/qwen/adapter.js
(function() {
  globalThis.CockpitAdapters.push({
    id: 'qwen',
    name: 'Qwen',
    hostTest: /(^|\.)(qwen|qwenlm)\.ai$/i,
    dock: {
        sidebar: '.sidebar',
        sidebarCollapsed: ['sidebar--collapsed'],
        expandButton: '.sidebar-side-fold-container-open',
        projectListWrapper: '.sidebar-entry-list',
        projectListHidden: 'sidebar-entry-fixed-list__text--hidden',
        project: {
          item: '.project-item',
          itemText: '.project-item-text',
          itemHeader: '.project-item-header',
          itemLeft: '.project-item-left',
          selectedClass: 'project-item-selected',
          createText: /new\s+project/i,
          // The "New Project" button is also a .project-item. It is recognised by its icon, not its text,
          // so a real project may be called "New Project" too.
          createRow: '.project-item:has([*|href="#qwpcicon-add"])',
          nameInput: [
            '.pnn-edit__input',
            '.ant-modal input[type="text"]',
            '[role="dialog"] input',
            '.ant-modal input'
          ]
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

        // Exists only once the reply is finished (copy / feedback buttons). content-chat trusts it.
        finalFooter: [
          '.response-message-footer-actions'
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
        // Copy button inside a code block header. Recovers the FULL code from the
        // page's own model when the viewer virtualizes long blocks (Phase B).
        codeCopyButton: [
          'button[aria-label="Copy"]'
        ],
      },
    textSignals: {
      comparison: [/which response do you prefer/i, /select one to continue/i],
      // Qwen renders a failed native tool call as its own segment. It is not part of the answer.
      noise: [/^Tool\s+\S+\s+does not exists?\.?$/i]
    }
  });
})();