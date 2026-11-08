// electron/ai-page/providers/deepseek.js
(function() {
  globalThis.CockpitAdapters.push({
    id: 'deepseek',
    // After a long paste DeepSeek shows a file chip instead of putting text in the box.
    paste: {
      attachmentText: /paste original/i,
      chipRoot: '.ds-animated-size-item',          // the wrapper around one chip
      removeIconPath: 'M10.6074 4.40278'           // start of the X icon's path; the close button has no stable class
    },
    name: 'DeepSeek',
    hostTest: /(^|\.)deepseek\.com$/i,
    lengthLimitText: /length limit|chat length|maximum.{0,30}length|start a new chat/i,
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
      },
    textSignals: { comparison: [] }
  });
})();