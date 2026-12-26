function __prometheusRunContent() {
globalThis.CockpitAdapters = [];
(function () {
// providers/deepseek.js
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
// providers/deepseek/dom-hooks.js
// DeepSeek-specific DOM hooks for the AI-page state machine.
// This file runs after adapter.js and attaches functions to the adapter object.
(function() {
  const adapter = globalThis.CockpitAdapters.find(a => a.id === 'deepseek');
  if (!adapter) return;

  // Constants for length-limit recovery
  const LL_PARTIAL_MAX = 8000;
  const LL_THINK_MAX = 15000;

  // Attach to adapter so content-chat.js can read them
  adapter.LL_PARTIAL_MAX = LL_PARTIAL_MAX;
  adapter.LL_THINK_MAX = LL_THINK_MAX;

  function findContinueButton(ctx) {
    const { D, S } = ctx;
    const list = (S.continueButton || []);
    for (const sel of list) {
      for (const el of D.queryAll(sel)) {
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (text === 'continue' && D.isVisible(el)) return el;
      }
    }
    return null;
  }

  function continueDiag(btn) {
    const r = btn.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      cls: (typeof btn.className === 'string' ? btn.className : '').slice(0, 120),
      rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      hitIsButton: !!hit && (hit === btn || btn.contains(hit)),
      hitTag: hit ? hit.tagName + '.' + String(hit.className).slice(0, 60) : null,
      visibility: document.visibilityState,
      hasFocus: document.hasFocus()
    };
  }

  function findLengthLimitNotice(ctx) {
    const { D, S, adapter } = ctx;
    const re = adapter.lengthLimitText;
    if (!re || !S.lengthLimitToast || !S.lengthLimitToast.length) return null;
    for (const sel of S.lengthLimitToast) {
      for (const el of D.queryAll(sel)) {
        const t = (el.textContent || '').trim();
        if (t && t.length < 300 && re.test(t) && D.isVisible(el)) return t;
      }
    }
    return null;
  }

  function scrapeThinkingTail(ctx) {
    const { D, S } = ctx;
    if (!S.thinkingContent) return '';
    for (const sel of S.thinkingContent) {
      const els = D.queryAll(sel);
      if (!els.length) continue;
      const last = els[els.length - 1];
      const raw = (last.textContent || '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (!raw) continue;
      const MAX = LL_THINK_MAX;
      if (raw.length <= MAX) return raw;
      const tail = raw.slice(-MAX);
      const firstBreak = tail.indexOf('\n');
      return firstBreak >= 0 ? tail.slice(firstBreak + 1) : tail;
    }
    return '';
  }

  function findNewChatButton(ctx) {
    const { D, S, adapter } = ctx;
    const sels = S.newChatButton;
    if (!sels || !sels.length) return null;
    const sig = adapter.newChatIconPath || '';
    for (const sel of sels) {
      for (const el of D.queryAll(sel)) {
        if (sig) {
          const path = el.querySelector('svg path');
          if (!path || !(path.getAttribute('d') || '').startsWith(sig)) continue;
        }
        if (D.isVisible(el)) return el;
      }
    }
    return null;
  }

  async function startNewChat(ctx) {
    const { D, pending, findComposer, assistantRoots, log, warn } = ctx;
    if (pending) return { ok: false, error: 'A capture is in progress on this tab.' };
    const btn = findNewChatButton(ctx);
    if (!btn) {
      return { ok: false, error: 'New chat button not found (is the sidebar collapsed?).' };
    }
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const isFresh = () => !!findComposer() && assistantRoots().length === 0;

    log('Clicking New chat', { cls: (typeof btn.className === 'string' ? btn.className : '').slice(0, 100) });
    try { (D.realClick || ((e) => e.click()))(btn); } catch (e) { warn('New chat click failed:', e); }
    for (let i = 0; i < 10; i++) {
      await wait(300);
      if (isFresh()) { await wait(800); return { ok: true }; }
    }
    try { btn.click(); } catch (e) { warn('New chat plain click failed:', e); }
    for (let i = 0; i < 20; i++) {
      await wait(300);
      if (isFresh()) { await wait(800); return { ok: true }; }
    }
    return { ok: false, error: 'Clicked New chat but the page still shows the old conversation.' };
  }

  function checkInterruptions(ctx) {
    const { log } = ctx;
    const limitNotice = findLengthLimitNotice(ctx);
    if (limitNotice) {
      const tail = scrapeThinkingTail(ctx);
      log('Length limit notice: "' + limitNotice.slice(0, 120) + '". Capturing thinking tail (' + tail.length + ' chars).');
      return { status: 'length-limit', reason: 'Chat length limit reached.', data: tail, how: 'length-limit' };
    }
    return null;
  }

  function handleChunking(ctx) {
    const { S, pending, setPhase, log, warn, D, Phase, finish, currentText, updateLastChange } = ctx;
    if (!S.continueButton || !S.continueButton.length) return false;

    const MAX_FAILED_CLICKS = 5;
    const RETRY_AFTER_MS = 3000;
    const contBtn = findContinueButton(ctx);

    if (contBtn) {
      const clicks = pending.continueClicks || 0;
      const sinceClick = Date.now() - (pending.lastContinueClickAt || 0);

      if (clicks >= MAX_FAILED_CLICKS) {
        finish('partial', 'The Continue button did not respond after ' + clicks + ' clicks.', currentText, 'continue-stuck');
        return true;
      }
      if (!pending.awaitingContinue || sinceClick > RETRY_AFTER_MS) {
        log('Clicking Continue (#' + (clicks + 1) + ')', continueDiag(contBtn));
        try { D.realClick(contBtn); } catch (e) { warn('Continue click failed:', e); }
        pending.awaitingContinue = true;
        pending.lastContinueClickAt = Date.now();
        pending.continueClicks = clicks + 1;
        if (updateLastChange) updateLastChange();
        setPhase(Phase.STREAMING, 'Continue clicked (#' + (clicks + 1) + ')');
        return true;
      }
      setPhase(Phase.SETTLING, 'Continue pending...');
      return true;
    }

    if (pending.awaitingContinue) {
      if (Date.now() - (pending.lastContinueClickAt || 0) < 15000) {
        setPhase(Phase.SETTLING, 'Continue accepted, awaiting more text...');
        return true;
      }
      pending.awaitingContinue = false;
    }
    return false;
  }

  // A DeepSeek chat is new when the page is the base URL and no reply is on screen.
  const NEW_CHAT_URL = 'https://chat.deepseek.com/';
  function detectSession(ctx) {
    const here = location.origin + location.pathname;   // ignore ?query and #hash
    const isNew = here === NEW_CHAT_URL && ctx.assistantRoots().length === 0;
    return { newSession: isNew, detail: here };
  }

  adapter.hooks = {
    checkInterruptions,
    handleChunking,
    startNewChat,
    detectSession
  };
})();

})();
(function () {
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
// providers/qwen/dom-hooks.js
// Qwen-specific page hooks. Runs after adapter.js (see build-ai-preload.js).
//
// A new Qwen chat always starts at the same URL for a given project. We do not
// guess that URL: the first time we probe a project's page while it shows no
// replies, we RECORD the URL. A later probe that sees the same URL = new chat.
(function () {
  const adapter = globalThis.CockpitAdapters.find(a => a.id === 'qwen');
  if (!adapter) return;

  const KEY = 'prometheus:landing-url:';
  const here = () => location.origin + location.pathname;   // ignore ?query and #hash

  function readSaved(key) { try { return localStorage.getItem(key) || ''; } catch (e) { return ''; } }
  function writeSaved(key, v) { try { localStorage.setItem(key, v); return true; } catch (e) { return false; } }

  function detectSession(ctx) {
    const { assistantRoots, log, project } = ctx;
    if (!project) return { newSession: false, detail: 'no project selected' };

    const key = KEY + project;
    const url = here();
    const saved = readSaved(key);
    const empty = assistantRoots().length === 0;

    if (!saved) {
      if (!empty) return { newSession: false, detail: 'no landing URL recorded yet; page already has replies' };
      if (!writeSaved(key, url)) return { newSession: false, detail: 'could not store the landing URL' };
      log('Recorded new-chat URL for project "' + project + '": ' + url);
      return { newSession: true, detail: 'recorded landing URL ' + url };
    }
    return { newSession: url === saved, detail: 'url=' + url + ' recorded=' + saved };
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function until(fn, ms, step) {
    const end = Date.now() + ms;
    while (Date.now() < end) { let v = null; try { v = fn(); } catch (e) { } if (v) return v; await sleep(step || 100); }
    return null;
  }
  const low = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const vis = (D, el) => { try { return D.isVisible(el); } catch (e) { return false; } };

  // ---- page info: the open chat's title in the sidebar and the model in the selector (polled by content-chat) ----
  const TITLE_SELECTORS = [
    '.chat-item-drag-active .chat-item-title-text',
    'a[aria-label="chat-item"].chat-item-drag-active .chat-item-title-text',
    '.project-chat-item-selected .project-chat-item-title-text',        // UNVERIFIED: selected class of the project chat list
    '.project-chat-item[class*="active"] .project-chat-item-title-text' // UNVERIFIED
  ];

  function pageInfo(ctx) {
    const D = ctx.D;
    let title = '';
    for (const sel of TITLE_SELECTORS) {
      const hit = D.queryAll(sel).find((el) => vis(D, el));
      if (hit) { title = String(hit.textContent || '').replace(/\s+/g, ' ').trim(); if (title) break; }
    }
    const m = D.queryAll('.wms-trigger__text').find((el) => vis(D, el));
    return { title, model: m ? String(m.textContent || '').trim() : '' };
  }

  // ---- model selection ----
  function hover(el) {   // synthetic sequence, for a page without the trusted bridge
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const t of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) {
      try { el.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, Object.assign({ pointerId: 1, pointerType: 'mouse' }, o)) : new MouseEvent(t, o)); } catch (e) { }
    }
  }
  const closeMenus = () => { try { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); } catch (e) { } };

  const CLOSE_SEL = '.ant-modal-close, .ant-drawer-close, [aria-label*="close" i], [class*="close-btn"], [class*="close-icon"], [class*="closeBtn"]';
  const OVERLAY_SEL = '[role="dialog"], .ant-modal-wrap, .ant-drawer, [class*="modal"], [class*="dialog"], [class*="popup"], [class*="overlay"], [class*="mask"]';

  // What sits on top of the middle of `el` (null = `el` itself is on top).
  function coverOf(el) {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return (!top || el.contains(top) || top.contains(el)) ? null : top;
  }

  // A promotional pop-up (or any overlay) can sit on top of the selector. Close it the way a person would.
  // Only a close button inside the covering overlay is clicked, never one elsewhere on the page.
  async function clearCover(D, el) {
    for (let i = 0; i < 3; i++) {
      const cover = coverOf(el);
      if (!cover) return { ok: true };
      let root = cover.closest(OVERLAY_SEL) || cover;
      if (root.contains(el)) root = cover;
      const close = D.queryAll(CLOSE_SEL, root).find((c) => vis(D, c)) || (cover.matches && cover.matches(CLOSE_SEL) ? cover : null);
      if (close) await D.realClick(close);
      else for (const t of [document, cover]) { try { t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })); } catch (e) { } }
      await sleep(500);
    }
    const cover = coverOf(el);
    return cover ? { ok: false, by: (cover.tagName + '.' + (typeof cover.className === 'string' ? cover.className : '')).slice(0, 120) } : { ok: true };
  }

  async function selectModel(ctx, want) {
    const D = ctx.D;
    const target = low(want);
    if (!target) return { ok: false, error: 'No model was named.' };
    const triggerText = () => { const el = D.queryAll('.wms-trigger__text').find((e) => vis(D, e)); return el ? String(el.textContent || '').trim() : ''; };
    if (low(triggerText()) === target) return { ok: true, model: triggerText(), unchanged: true };

    const trigger = D.queryAll('.wms-trigger').find((e) => vis(D, e));
    if (!trigger) return { ok: false, error: 'The model selector was not found on the page.' };

    const options = () => D.queryAll('.wms-list__item[role="option"]').filter((e) => vis(D, e));
    const nameOf = (o) => { const n = o.querySelector('.wms-list__name-text'); return n ? String(n.textContent || '').trim() : ''; };
    const findOpt = () => options().find((o) => low(nameOf(o)) === target);

    let cover = await clearCover(D, trigger);
    let opened = false;
    for (let i = 0; i < 2 && !opened; i++) {
      await D.realClick(trigger);
      opened = !!(await until(() => options().length, 3000, 100));
      if (!opened) cover = await clearCover(D, trigger);   // the click may have hit a pop-up instead
    }
    if (!opened) {
      closeMenus();
      return { ok: false, error: 'The model list did not open' + (cover.ok ? '.' : ' (something covers the selector: ' + cover.by + ').') };
    }

    // Not in the main list: it may be under "Expand more models", which opens on hover.
    let opt = findOpt();
    let sawMore = false;
    for (let attempt = 0; attempt < 3 && !opt; attempt++) {
      const more = D.queryAll('.wms-more-entry').find((e) => vis(D, e));
      if (!more) break;
      sawMore = true;
      const holder = more.closest('.ant-dropdown-trigger') || more;
      if (typeof D.hoverTrusted === 'function') await D.hoverTrusted(holder);   // a real mouse move: hover menus ignore synthetic events
      hover(holder); hover(more);                                              // and the synthetic sequence, for a page without the bridge
      opt = await until(findOpt, 1800, 100);
      if (!opt && attempt === 1) { await D.realClick(more); opt = await until(findOpt, 1500, 100); }   // some builds open it on click
    }
    if (!opt) {
      const seen = options().map(nameOf).filter(Boolean);
      closeMenus();
      return { ok: false, error: 'The AI page has no model called "' + want + '". It offers: ' + (seen.join(', ') || 'nothing visible') +
        (sawMore ? '' : ' (no "Expand more models" entry was found)') + '.' };
    }

    if (typeof D.hoverTrusted === 'function') await D.hoverTrusted(opt);   // travel into the pop-up so it stays open
    await D.realClick(opt);
    let done = await until(() => low(triggerText()) === target, 4000, 100);
    if (!done) { try { opt.click(); } catch (e) { } done = await until(() => low(triggerText()) === target, 3000, 100); }
    if (!done) { closeMenus(); return { ok: false, error: 'The AI page did not switch to "' + want + '".' }; }
    return { ok: true, model: triggerText() };
  }

  adapter.hooks = Object.assign(adapter.hooks || {}, { detectSession, pageInfo, selectModel });
})();

})();

// agent-page/dom-utils.js
// DOM primitives shared by the content script: visibility, ordered selector
// resolution, Markdown conversion, and provider-agnostic code-block extraction.
// No provider knowledge lives here; adapters supply the selector lists.

(function () {
  if (globalThis.__cockpitDomUtils) return;
  globalThis.__cockpitDomUtils = true;

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'SVG', 'svg',
    'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'VIDEO', 'AUDIO'
  ]);

  const NOISE_CLASS =
    /(action|toolbar|feedback|copy-btn|operate|regenerate|like-btn|footer|thinking|thought|reasoning|status-card|tool-status|compare|response-choice|rating|drag|menu-trigger|dropdown|skeleton|code-header|header-wrapper|collapse)/i;

  // The Electron bundle ships a shim whose runtime.id is this exact value.
  // A real Chrome extension has a different id and NO CDP bridge, so it uses
  // clipboard paste + synthetic input instead. Electron keeps the CDP path.
  // Both Electron (shim->main CDP) and the Chrome extension (background CDP)
  // provide a TRUSTED_INPUT backend, so always attempt trusted input and fall
  // back to synthetic/clipboard if the backend is absent or fails.
  const HAS_CDP = !!(globalThis.chrome && globalThis.chrome.runtime &&
    globalThis.chrome.runtime.sendMessage);

  // ---------- visibility / query ----------

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ checkVisibilityCSS: true });
    }
    let p = el;
    while (p && p.nodeType === 1) {
      const s = getComputedStyle(p);
      if (s.display === 'none' || s.visibility === 'hidden') return false;
      p = p.parentElement;
    }
    return true;
  }

  function queryAll(selector, root) {
    try {
      return Array.from((root || document).querySelectorAll(selector));
    } catch (e) {
      return [];
    }
  }

  function firstVisible(selectors, root) {
    for (const sel of (selectors || [])) {
      const hits = queryAll(sel, root).filter(isVisible);
      if (hits.length) return { el: hits[0], all: hits, selector: sel };
    }
    return null;
  }

  function anyVisible(selectors, root) {
    for (const sel of (selectors || [])) {
      if (queryAll(sel, root).some(isVisible)) return { selector: sel };
    }
    return null;
  }

  function outermost(els) {
    return els.filter(e => !els.some(o => o !== e && o.contains(e)));
  }

  function collectVisible(selectors, root) {
    const seen = new Set();
    const out = [];
    for (const sel of (selectors || [])) {
      for (const el of queryAll(sel, root)) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (isVisible(el)) out.push(el);
      }
    }
    return outermost(out);
  }

  // ---------- code blocks ----------

  function stripGutterNumbers(text) {
    const lines = String(text == null ? '' : text).split('\n');
    let i = 0;
    while (i < lines.length && lines[i].trim() === '') i++;
    const start = i;
    let n = 1;
    while (i < lines.length && lines[i].trim() === String(n)) { i++; n++; }
    const consumed = i - start;
    if (consumed >= 2) return { text: lines.slice(i).join('\n'), stripped: consumed };
    return { text: String(text == null ? '' : text), stripped: 0 };
  }

  function findCodeBody(pre, selectors) {
    const headerSelectors = (selectors && selectors.codeHeader) || [];
    const isHeader = (el) => {
      const cls = typeof el.className === 'string' ? el.className : '';
      if (/code-header|header-wrapper|header-actions/i.test(cls)) return true;
      return headerSelectors.some(s => {
        try { return el.matches(s); } catch (e) { return false; }
      });
    };

    const bodies = Array.from(pre.children).filter(k => !isHeader(k));
    if (bodies.length === 1) return bodies[0];
    return null;
  }

  function extractCodeBlock(pre, selectors, overrides) {
    let lang = '';
    const codeEl = pre.querySelector('code');
    if (codeEl) {
      const m = (codeEl.className || '').toString().match(/language-([\w+#.-]+)/);
      if (m) lang = m[1];
    }
    if (!lang) {
      const headerSels = ((selectors && selectors.codeHeader) || []).concat(['[class*="code-header"]']);
      for (const s of headerSels) {
        const hits = queryAll(s, pre);
        for (const h of hits) {
          const t = (h.innerText || h.textContent || '').trim().split('\n')[0].trim();
          if (t && /^[\w+#.-]{1,24}$/.test(t)) { lang = t; break; }
        }
        if (lang) break;
      }
    }

    // Full code recovered from the page's own Copy button (virtualized blocks).
    if (overrides && overrides.has(pre)) {
      return { lang: lang, code: String(overrides.get(pre)).replace(/\s+$/, ''), gutterStripped: 0, usedBody: false };
    }
    const body = findCodeBody(pre, selectors);
    const source = body || pre;
    let raw = '';
    const viewLines = source.querySelector('.view-lines') || source.querySelector('[class*="view-lines"]');
    if (viewLines) {
      let lineEls = Array.from(viewLines.querySelectorAll('.view-line'));
      if (lineEls.length > 0) {
        lineEls.sort((a, b) => {
          let topA = parseFloat(a.style.top);
          let topB = parseFloat(b.style.top);
          if (isNaN(topA)) topA = a.getBoundingClientRect().top;
          if (isNaN(topB)) topB = b.getBoundingClientRect().top;
          return topA - topB;
        });
        raw = lineEls.map(line => (line.textContent || '').replace(/\u00a0/g, ' ')).join('\n');
      }
    }
    // Virtualization fallback: if the editor only renders visible lines, .view-lines
    // is incomplete. textContent/innerText often holds the full model text.
    const fullText = source.innerText || source.textContent || '';
    if (!raw || fullText.length > raw.length + 200) {
      const g = stripGutterNumbers(fullText);
      raw = g.text;
    }

    const g = stripGutterNumbers(raw);
    let text = g.text;
    const tl = text.split('\n');
    if (lang && tl.length && tl[0].trim().toLowerCase() === lang.toLowerCase() && /^[\w+#.-]{1,24}$/.test(tl[0].trim())) {
      text = tl.slice(1).join('\n');
    }

    return { lang: lang, code: text.replace(/\s+$/, ''), gutterStripped: g.stripped, usedBody: !!body };
  }

  // ---------- Markdown conversion ----------

  function toMarkdown(root, options) {
    const selectors = (options && options.selectors) || {};
    const overrides = (options && options.codeOverrides) || null;
    const extraNoise = (selectors.noise && selectors.noise.length)
      ? new RegExp(selectors.noise.join('|'), 'i') : null;
    let out = '';

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) { out += node.textContent; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const el = node;
      if (SKIP_TAGS.has(el.tagName)) return;
      if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return;
      if (el.getAttribute && el.getAttribute('role') === 'button') return;

      const cls = typeof el.className === 'string' ? el.className : '';
      if (NOISE_CLASS.test(cls) || (extraNoise && extraNoise.test(cls))) return;

      if (el.tagName === 'PRE') {
        const block = extractCodeBlock(el, selectors, overrides);
        const cleanCode = block.code.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n');
        out += '\n\n```' + (block.lang || '') + '\n' + cleanCode + '\n```\n\n';
        return;
      }
      if (el.tagName === 'TABLE') {
        const rows = Array.from(el.querySelectorAll('tr')).map(tr =>
          Array.from(tr.children).map(c => (c.textContent || '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()));
        if (rows.length) {
          const width = Math.max(...rows.map(r => r.length));
          const line = (r) => '| ' + r.concat(Array(width - r.length).fill('')).join(' | ') + ' |';
          out += '\n\n' + line(rows[0]) + '\n| ' + Array(width).fill('---').join(' | ') + ' |\n' +
            rows.slice(1).map(line).join('\n') + '\n\n';
        }
        return;
      }
      if (el.tagName === 'BR') { out += '\n'; return; }

      if (el.tagName === 'CODE' && !el.closest('pre')) {
        out += '`' + (el.textContent || '') + '`';
        return;
      }

      const isBlock = /^(DIV|P|SECTION|ARTICLE|LI|UL|OL|TABLE|TR|TD|TH|BLOCKQUOTE|H[1-6])$/.test(el.tagName);
      const heading = el.tagName.match(/^H([1-6])$/);

      if (isBlock) out += '\n';
      if (heading) out += '#'.repeat(Number(heading[1])) + ' ';
      if (el.tagName === 'LI') {
        const par = el.parentElement;
        if (par && par.tagName === 'OL') {
          const start = parseInt(par.getAttribute('start'), 10);
          const idx = Array.from(par.children).filter(c => c.tagName === 'LI').indexOf(el);
          out += ((Number.isFinite(start) ? start : 1) + idx) + '. ';
        } else {
          out += '- ';
        }
      }

      for (const c of el.childNodes) walk(c);

      if (isBlock) out += '\n';
    }

    walk(root);
    return out
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // ---------- composer interaction ----------

  function setNativeValue(el, value) {
    const proto =
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype :
        el instanceof HTMLInputElement ? HTMLInputElement.prototype : null;
    if (proto) {
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) { desc.set.call(el, value); return true; }
    }
    return false;
  }

  // --- CDP Bridge Helper (Timeout-Protected) ---
  // Tries to send an action to the main process for isTrusted:true events.
  // Includes a strict timeout so it NEVER hangs the send loop.
  function trusted(msg, timeoutMs = 1500) {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; resolve({ ok: false, error: 'timeout' }); }
      }, timeoutMs);
      
      try {
        if (globalThis.chrome && globalThis.chrome.runtime && globalThis.chrome.runtime.sendMessage) {
          globalThis.chrome.runtime.sendMessage(Object.assign({ action: 'TRUSTED_INPUT' }, msg), (res) => {
            if (!settled) { settled = true; clearTimeout(timer); resolve(res || { ok: false }); }
          });
        } else {
          if (!settled) { settled = true; clearTimeout(timer); resolve({ ok: false, error: 'no bridge' }); }
        }
      } catch (e) {
        if (!settled) { settled = true; clearTimeout(timer); resolve({ ok: false, error: e.message }); }
      }
    });
  }

  // Resolves when the page's main thread answers a 0 ms timer promptly twice in a row,
  // or after maxMs. Huge prompt inserts leave the page busy, and CDP input waits for it.
  async function waitMainThreadIdle(maxMs) {
    const t0 = Date.now();
    let calm = 0;
    while (Date.now() - t0 < maxMs && calm < 2) {
      const t = performance.now();
      await new Promise((res) => setTimeout(res, 0));
      if (performance.now() - t < 60) calm++; else calm = 0;
    }
    const waited = Date.now() - t0;
    if (waited > 200) console.log('[Prometheus] waited ' + waited + ' ms for the page main thread before clicking');
    return waited;
  }

async function clickTrusted(el) {
    if (!HAS_CDP) return false; // real extension: realClick falls back to synthetic
    if (!el || !el.getBoundingClientRect) return false;
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    
    // Check if the element is within the viewport
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (r.left < 0 || r.left >= vw || r.top < 0 || r.top >= vh) {
      console.warn('[Prometheus] click target outside viewport (rect: ' + Math.round(r.left) + ',' + Math.round(r.top) + 
        ', viewport: ' + vw + 'x' + vh + '). Skipping click.');
      return false;
    }
    
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hitEl = document.elementFromPoint(cx, cy);
    const hitOk = !!hitEl && (hitEl === el || el.contains(hitEl) || hitEl.contains(el));
    console.log('[Prometheus] click target ' + (hitOk ? 'OK' : 'MISSED') + ' at ' + Math.round(cx) + ',' + Math.round(cy) +
      ' rect ' + Math.round(r.left) + ',' + Math.round(r.top) + ',' + Math.round(r.width) + 'x' + Math.round(r.height) +
      ' hit=' + (hitEl ? hitEl.tagName + '.' + String(hitEl.className).slice(0, 60) : 'none'));
    await waitMainThreadIdle(2500);
    const r2 = el.getBoundingClientRect();   // re-measure: the layout may have changed while waiting
    const res = await trusted({
      op: 'click', x: r2.left + r2.width / 2, y: r2.top + r2.height / 2, w: r2.width, h: r2.height,
      deadline: Date.now() + 2500   // the main process refuses to start or press after this
    }, 4500);                       // the page gives up later than the deadline, so a click can't land after the fallback
    if (!(res && res.ok)) console.warn('[Prometheus] trusted click failed:', JSON.stringify(res), 'rect', Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height));
    return !!(res && res.ok);
}

  // Trusted (isTrusted:true) text insertion into the focused field. Caller must verify.
  async function typeTrusted(text) {
    if (!HAS_CDP) return false; // real extension: content-chat uses paste or synthetic typing
    const res = await trusted({ op: 'type', text: String(text), replace: true }, 4000);
    return !!(res && res.ok);
  }

  // Real paste (trusted "paste" event). The caller must have focused the composer. Sites may turn long
  // pastes into an attachment instead of text, so the caller checks the result per provider.
  // Real-extension paste: put the text on the system clipboard, then execCommand('paste').
  // Verified by the paste probe: this yields a TRUSTED paste event, and DeepSeek turns
  // multi-line text into an attachment chip — the human-like behavior we want.
  async function pasteViaClipboard(text) {
    const active = document.activeElement;
    let wrote = false;
    try { await navigator.clipboard.writeText(String(text)); wrote = true; } catch (e) { }
    if (!wrote) {
      // No-gesture fallback: copy via a hidden textarea (clipboardWrite permission).
      const ta = document.createElement('textarea');
      ta.value = String(text);
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      try { wrote = document.execCommand('copy'); } catch (e) { wrote = false; }
      ta.remove();
      if (active && active.focus) { active.focus(); if (active.select) active.select(); }
    }
    if (!wrote) return false;
    try { return !!document.execCommand('paste'); } catch (e) { return false; }
  }

  async function pasteTrusted(text) {
    const res = await trusted({ op: 'paste', text: String(text) }, 4000);
    if (res && res.ok) return true;
    return pasteViaClipboard(text); // no CDP backend: clipboard, then caller falls back
  }

  // Move the real mouse over an element (trusted). Hover menus open on this and can ignore synthetic events.
  async function hoverTrusted(el) {
    if (!HAS_CDP || !el || !el.getBoundingClientRect) return false;
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const a = await trusted({ op: 'move', x: cx - 3, y: cy }, 2500);
    if (!(a && a.ok)) return false;
    const b = await trusted({ op: 'move', x: cx, y: cy }, 2500);
    return !!(b && b.ok);
  }

  async function pressKeyTrusted(key) {
    if (!HAS_CDP) return false; // real extension: pressEnter falls back to synthetic
    const res = await trusted({ op: 'key', key: key });
    return !!(res && res.ok);
  }

  // KEEP SYNTHETIC TYPEINTO: CDP Input.insertText often fails to trigger React/Vue 
  // state updates on complex textareas. Synthetic native setters are much more reliable.
  function typeInto(el, text) {
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      setNativeValue(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', {
        bubbles: true, inputType: 'insertText', data: text
      }));
    }
  }

  async function pressEnter(el) {
    // Try CDP Enter first for isTrusted: true (bypasses bot detection)
    const cdpOk = await pressKeyTrusted('Enter');
    if (cdpOk) return;

    console.warn('[Prometheus] trusted Enter unavailable; using SYNTHETIC Enter (isTrusted:false)');
    // Fallback to synthetic
    const o = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent('keydown', o));
    el.dispatchEvent(new KeyboardEvent('keypress', o));
    el.dispatchEvent(new KeyboardEvent('keyup', o));
  }

  // Full pointer sequence for buttons. Tries CDP first, falls back to synthetic.
  async function realClick(el) {
    if (await clickTrusted(el)) return true;
    
    console.warn('[Prometheus] trusted click unavailable; using SYNTHETIC click (isTrusted:false)');
    // Fallback: Synthetic pointer sequence (isTrusted: false, but guaranteed to fire)
    const r = el.getBoundingClientRect();
    const o = {
      bubbles: true, cancelable: true, composed: true,
      clientX: Math.round(r.left + r.width / 2),
      clientY: Math.round(r.top + r.height / 2),
      button: 0
    };
    const p = { pointerId: 1, pointerType: 'mouse', isPrimary: true };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...o, ...p, buttons: 1 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 1 }));
    el.dispatchEvent(new PointerEvent('pointerup', { ...o, ...p, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mouseup', { ...o, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('click', { ...o, buttons: 0 }));
    return true;
  }

  function isDisabled(el) {
    if (!el) return false;
    return !!el.disabled ||
      el.getAttribute('aria-disabled') === 'true' ||
      /\bdisabled\b/.test(typeof el.className === 'string' ? el.className : '');
  }

  function scoreSendButton(b) {
    let s = 0;
    const al = (b.getAttribute('aria-label') || '').toLowerCase();
    const ti = (b.getAttribute('title') || '').toLowerCase();
    const cls = (typeof b.className === 'string' ? b.className : '').toLowerCase();
    const html = (b.innerHTML || '').toLowerCase();

    if (/send|submit|发送/.test(al)) s += 60;
    if (/send|submit/.test(cls)) s += 45;
    if (/send|submit/.test(ti)) s += 35;
    if (b.type === 'submit') s += 30;
    if (/icon-send|qwpcicon-send|send|arrow-up|paper-plane/.test(html)) s += 25;
    if (isDisabled(b)) s -= 10000;
    return s;
  }

  // ---------- diagnostics ----------

  function describeTree(el, depth) {
    if (!el || depth < 0) return null;
    const kids = Array.from(el.children).slice(0, 6)
      .map(k => describeTree(k, depth - 1))
      .filter(Boolean);
    return {
      tag: el.tagName,
      cls: (typeof el.className === 'string' ? el.className : '').slice(0, 140),
      textLen: (el.innerText || '').length,
      head: (el.innerText || '').split('\n').slice(0, 3).join(' | ').slice(0, 90),
      kids: kids
    };
  }

  globalThis.CockpitDOM = {
    SKIP_TAGS, NOISE_CLASS,
    isVisible, queryAll, firstVisible, anyVisible, collectVisible, outermost,
    stripGutterNumbers, findCodeBody, extractCodeBlock, toMarkdown,
    setNativeValue, typeInto, typeTrusted, pasteTrusted, pressEnter, realClick, hoverTrusted, isDisabled, scoreSendButton,
    describeTree
  };
})();
// agent-page/content-chat.js
// Runs on AI provider tabs. Owns the response-capture state machine.
//
// Design rules:
//  - Every provider detail comes from the adapter; nothing here hardcodes Qwen.
//  - Completion is multi-signal. A single missing selector degrades to a slower
//    path, it does not hang or falsely succeed.
//  - A timeout is reported as `partial`, never as `complete`.
//  - All state is observable: phases are reported, and PROBE_DOM dumps what the
//    resolver actually matched so drift can be diagnosed with evidence.

(() => {
  if (globalThis.__cockpitChatLoaded) return;
  globalThis.__cockpitChatLoaded = true;


  const D = globalThis.CockpitDOM;
  const adapters = globalThis.CockpitAdapters || [];
  const host = location.hostname;
  const adapter = adapters.find(a => a.hostTest && a.hostTest.test(host));

  const log = (...a) => console.log('%c[Prometheus]', 'color:#3b82f6;font-weight:700', ...a);
  const warn = (...a) => console.warn('[Prometheus]', ...a);

  // No adapter => refuse to run. Guessing selectors on an unknown site is how
  // the previous implementation produced silently wrong captures.
  if (!adapter || !D) {
    if (location.protocol === 'about:') return;   // the blank bootstrap page is not a provider
    warn('No adapter for host', host, '- transport inactive on this tab.');
    try {
      chrome.runtime.sendMessage({
        action: 'SESSION_STATE_CHANGED',
        state: 'unavailable',
        reason: 'Unsupported provider host: ' + host,
        phase: 'unsupported'
      });
    } catch (e) { }
    return;
  }

  const S = adapter.selectors || {};
  const TXT = adapter.textSignals || {};

  log('Attached to', host, 'as adapter', adapter.id);

  // ---------- timing ----------
  const POLL_MS = 400;          // evaluation tick
  // One settle window (SETTLE_MS): LLMs pause 2-3s before code blocks; shorter windows truncated replies.
  // Length-limit recovery constants are now defined in the provider's dom-hooks.js
  // and attached to the adapter object (adapter.LL_SEP, adapter.LL_PARTIAL_MAX, etc.)
  const SETTLE_MS = 3000;       // stability needed when relying on signals alone
  const MIN_TURN_MS = 1500;     // never complete faster than this after send
  const FOOTER_SETTLE_MS = 1200; // the page's own "finished" footer is showing and the text has stopped changing
  const AWAIT_FIRST_MS = 180000; // give up waiting for the first token (queues and slow starts exist)
  // How long to wait before giving up and reporting 'partial'. Raised from
  // 5 min to 15 min after a real case where the AI's long code-interpreter
  // run took ~10 min and the 5-min timeout captured the mid-thinking status
  // card instead of the answer. Cancel capture aborts any in-flight wait.
  const MAX_WAIT_MS = 15 * 60 * 1000;
  const HEARTBEAT_MS = 10000;   // re-report idle state so Forge never shows a stale session label
  const IDLE_POLL_MS = 2000;

  // ---------- phases ----------
  const Phase = {
    IDLE: 'idle',
    SENDING: 'sending',
    AWAITING: 'awaiting_first_token',
    STREAMING: 'streaming',
    SETTLING: 'settling',
    NEEDS_INPUT: 'needs_input',
    COMPLETE: 'complete',
    FAILED: 'failed',
    LENGTH_LIMIT: 'length_limit'
  };

  // phase -> Forge-facing session state
  const PHASE_TO_STATE = {
    idle: 'ready',
    sending: 'busy',
    awaiting_first_token: 'busy',
    streaming: 'busy',
    settling: 'busy',
    needs_input: 'needs_input',
    complete: 'ready',
    failed: 'unavailable',
    length_limit: 'unavailable'
  };

  const session = { phase: Phase.IDLE, reason: '' };
  let pending = null;      // { requestId, baselineRoots, baselineText, startedAt }
  let lastText = '';
  let lastChange = 0;
  let injecting = false;   // true while injectPrompt is typing/sending
  let pasteOff = false;            // set when a paste did not land on this page session
  let trustedTypingOff = false;   // set when trusted typing failed or was slow on this page
  let watcher = null;
  let idlePoller = null;
  let lastReportAt = 0;
  let lastReportKey = '';
  let lastProgressAt = 0;
  const PROGRESS_THROTTLE_MS = 1000; // Throttle progress to 1/sec to avoid DOM thrashing

  // ---------- state reporting ----------

  function setPhase(phase, reason) {
    session.phase = phase;
    session.reason = reason || '';
    report();
  }

  function report(force) {
    const state = PHASE_TO_STATE[session.phase] || 'unknown';
    const key = state + '|' + session.reason;
    const now = Date.now();
    if (!force && key === lastReportKey && now - lastReportAt < HEARTBEAT_MS) return;
    lastReportKey = key;
    lastReportAt = now;
    try {
      chrome.runtime.sendMessage({
        action: 'SESSION_STATE_CHANGED',
        state: state,
        reason: session.reason,
        phase: session.phase
      });
    } catch (e) { /* context invalidated */ }
  }

  // ---------- DOM resolution ----------

  function findComposer() {
    const hit = D.firstVisible(S.composer);
    return hit ? hit.el : null;
  }

  function findSendButton() {
    const hit = D.firstVisible(S.sendButton);
    if (hit && !D.isDisabled(hit.el)) return { el: hit.el, via: 'adapter:' + hit.selector };

    // Heuristic fallback: best-scoring enabled button near the composer.
    const composer = findComposer();
    const scope = composer
      ? (composer.closest('form') || composer.parentElement || document.body)
      : document.body;
    let best = null, bestScore = 0;
    for (const b of D.queryAll('button', scope).filter(D.isVisible)) {
      const sc = D.scoreSendButton(b);
      if (sc > bestScore) { best = b; bestScore = sc; }
    }
    if (best && bestScore >= 25) return { el: best, via: 'heuristic(score=' + bestScore + ')' };
    return null;
  }

  function assistantRoots() {
    return D.collectVisible(S.assistantRoot);
  }

  function contentOf(root) {
if (!root) return null;
const hit = D.firstVisible(S.assistantContent, root);
return hit ? hit.el : root;
}
// Qwen can split ONE assistant turn into several .response-message-content
// siblings (native tool-call errors, thinking, then the real answer). Reading
// only the first segment is what hung the capture (F-051). Read them all, in
// document order, and join.
// A segment that holds only a provider notice (adapter.textSignals.noise), e.g. a failed native tool call.
function isNoiseSegment(n) {
const pats = (TXT && TXT.noise) || [];
if (!pats.length) return false;
const t = String((n && (n.innerText || n.textContent)) || '').trim();
return !!t && t.length < 200 && pats.some((re) => re.test(t));
}
function contentNodes(root) {
if (!root) return [];
const nodes = D.collectVisible(S.assistantContent, root);
const real = nodes.filter((n) => !isNoiseSegment(n));
return real.length ? real : (nodes.length ? nodes : [root]);
}
function markdownOf(root, opts) {
const parts = [];
for (const n of contentNodes(root)) {
const md = D.toMarkdown(n, opts || { selectors: S });
if (md && md.trim()) parts.push(md.trim());
}
return parts.join('\n\n');
}
function textOf(root) {
if (!root) return '';
const parts = [];
for (const n of contentNodes(root)) {
const inner = n.innerText || '';
if (inner.trim()) { parts.push(inner); continue; }
const raw = n.textContent || '';
if (raw.trim()) parts.push(raw);
}
if (parts.length) return parts.join('\n');
const rootInner = root.innerText || '';
if (rootInner.trim()) return rootInner;
return root.textContent || '';
}

  function generationSignals() {
    const out = { stop: false, marker: false, locked: false, missingSend: false, any: false, reason: '' };

    if (D.anyVisible(S.stopControl)) out.stop = true;
    if (D.anyVisible(S.generating)) out.marker = true;

    const composer = findComposer();
    if (composer && (composer.disabled || composer.readOnly ||
      composer.getAttribute('aria-disabled') === 'true')) {
      out.locked = true;
    }

    const composerText = !composer ? '' :
      (composer.value !== undefined ? String(composer.value) : String(composer.textContent || ''));
    const composerEmpty = composer && composerText.trim().length === 0;
    if (!composerEmpty) {
      const sendHit = D.firstVisible(S.sendButton);
      if (!sendHit || D.isDisabled(sendHit.el)) {
        out.missingSend = true;
      }
    }

    out.any = out.stop || out.marker || out.locked || out.missingSend;
    out.reason = out.stop ? 'stop control visible'
      : out.marker ? 'generation marker visible'
        : out.locked ? 'composer locked'
          : out.missingSend ? 'send button missing/disabled' : '';
    return out;
  }

  function completionMarker(root) {
    if (!root) return null;
    const hit = D.firstVisible(S.completion, root);
    return hit ? hit.selector : null;
  }

  let lastCmpAt = 0, lastCmp = false;
  function comparisonActive() {
    if (D.anyVisible(S.comparison)) return true;
    const patterns = (TXT && TXT.comparison) || [];
    if (!patterns.length) return false;
    const now = Date.now();
    if (now - lastCmpAt < 3000) return lastCmp;   // body.innerText is expensive
    lastCmpAt = now;
    const body = document.body ? (document.body.innerText || '') : '';
    lastCmp = patterns.some(re => re.test(body));
    return lastCmp;
  }

  // Generic "a human must act" check: visible, large bot-check frames.
  // Small invisible-captcha badges are ignored on purpose.
  function humanCheckReason() {
    try {
      const frames = document.querySelectorAll(
        'iframe[src*="recaptcha/api2/bframe"], iframe[src*="hcaptcha.com"][src*="challenge"], iframe[src*="challenges.cloudflare.com"]'
      );
      for (const f of frames) {
        const r = f.getBoundingClientRect();
        if (D.isVisible(f) && r.width > 200 && r.height > 100) {
          return 'A human check (CAPTCHA) is showing in the AI page';
        }
      }
    } catch (e) { /* never break capture for this */ }
    return '';
  }

  function isStructurallyComplete(text) {
    if (!text || !text.trim()) return false;

    const fences = (text.match(/```/g) || []).length;
    if (fences % 2 !== 0) return false;

    const prose = text.replace(/```[\s\S]*?```/g, '');
    const proseBackticks = (prose.match(/`/g) || []).length;
    if (proseBackticks % 2 !== 0) return false;

    const lines = text.trim().split('\n');
    let lastLine = '';
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i].trim();
      if (l) { lastLine = l.toUpperCase(); break; }
    }

    const structuralHeaders = ['FILES:', 'COMMANDS:', 'FIND/REPLACE:', 'PATCHES:', 'MACHINE BLOCK:', 'VERIFICATION:'];
    for (const h of structuralHeaders) {
      if (lastLine.startsWith(h) || lastLine.endsWith(h) || lastLine === h) return false;
    }

    const upperText = text.toUpperCase();
    const closeIdx = text.lastIndexOf('```');
    const openIdx = closeIdx > 0 ? text.lastIndexOf('```', closeIdx - 1) : -1;
    const lastBlock = openIdx >= 0 ? text.slice(openIdx, closeIdx + 3) : '';
    const looksLikeMachineBlock = /^```json/i.test(lastBlock) && /"status"\s*:/.test(lastBlock);
    const hasMachineBlock = upperText.includes('MACHINE BLOCK:') || looksLikeMachineBlock;
    const hasVerification = upperText.includes('VERIFICATION:');

    if (!hasMachineBlock && !hasVerification) return false;
    return true;
  }

  // A reply that stopped without its closing fence: if the open block's braces balance, close it.
  function repairFences(text) {
    const t = String(text || '');
    if (((t.match(/```/g) || []).length % 2) === 0) return t;
    const body = t.slice(t.lastIndexOf('```') + 3);
    const o = (body.match(/[{[]/g) || []).length, c = (body.match(/[}\]]/g) || []).length;
    return (o > 0 && o === c) ? t.replace(/\s+$/, '') + '\n```' : t;
  }

  function stopWatcher() {
    if (watcher) { clearInterval(watcher); watcher = null; }
  }

  function startWatcher() {
    stopWatcher();
    lastText = '';
    lastChange = Date.now();
    watcher = setInterval(() => {
      try { tick(); }
      catch (e) {
        warn('Watcher error, stopping:', e);
        stopWatcher();
        pending = null;
        setPhase(Phase.FAILED, 'Watcher error: ' + e.message);
        startIdlePolling();
      }
    }, POLL_MS);
  }

  function tick() {
    if (!pending) { stopWatcher(); return; }

    const ctx = {
      D, S, TXT, adapter, pending, session,
      findComposer, assistantRoots, textOf, contentOf,
      log, warn, setPhase, finish, Phase,
      updateLastChange: () => { lastChange = Date.now(); }
    };

    if (adapter.hooks && adapter.hooks.checkInterruptions) {
      const interruption = adapter.hooks.checkInterruptions(ctx);
      if (interruption) {
        return finish(interruption.status, interruption.reason, interruption.data, interruption.how);
      }
    }

    const roots = assistantRoots();
    const root = roots.length ? roots[roots.length - 1] : null;

    // --- ERROR AUTO-RETRY (adapter-driven: errorCard + retryButton) ---
    if (root) {
      const errorHit = D.firstVisible(S.errorCard, root);
      if (errorHit && errorHit.el) {
        const retryHit = D.firstVisible(S.retryButton, errorHit.el);
        const MAX_ERROR_RETRIES = 3;
        const sinceLastRetry = Date.now() - (pending.lastErrorRetryAt || 0);
        if (retryHit && !D.isDisabled(retryHit.el) && sinceLastRetry > 5000) {
          pending.errorRetries = (pending.errorRetries || 0) + 1;
          if (pending.errorRetries > MAX_ERROR_RETRIES) {
            return finish('failed', 'Provider error persisted after ' + MAX_ERROR_RETRIES + ' automatic retries.', '', 'error-retry-cap');
          }
          pending.lastErrorRetryAt = Date.now();
          log('Detected provider error card. Auto-clicking retry (' + pending.errorRetries + '/' + MAX_ERROR_RETRIES + ')...');
          D.realClick(retryHit.el);
          // Reset baseline so we wait for the NEW response
          pending.baselineText = '';
          pending.startedAt = Date.now();
          lastText = '';
          lastChange = Date.now();
          setPhase(Phase.AWAITING, 'Auto-retrying after provider error...');
          return;
        }
      }
    }
    // -----------------------------

    const humanCheck = humanCheckReason();
    if (humanCheck) {
      lastChange = Date.now();
      setPhase(Phase.NEEDS_INPUT, humanCheck);
      if (Date.now() - pending.startedAt > MAX_WAIT_MS) {
        return finish('partial', 'Timed out waiting for the human check.', '');
      }
      return;
    }

    const text = root ? textOf(root) : '';
    const elapsed = Date.now() - pending.startedAt;
    const sig = generationSignals();

    const newTurn = roots.length > pending.baselineRoots ||
      (!!text && text !== pending.baselineText);

    // --- waiting for the model to start ---
    if (session.phase === Phase.AWAITING) {
      if (newTurn || sig.any) {
        lastText = text;
        lastChange = Date.now();
        setPhase(Phase.STREAMING, 'Receiving response');
        return;
      }
      if (elapsed > AWAIT_FIRST_MS) {
        return finish('failed', 'No response began within ' + (AWAIT_FIRST_MS / 1000) + 's.', '');
      }
      return;
    }

    // --- human must choose between candidate responses ---
    if (comparisonActive()) {
      lastChange = Date.now();
      setPhase(Phase.NEEDS_INPUT, 'Waiting for you to choose a response in the chat tab');
      if (elapsed > MAX_WAIT_MS) return finish('partial', 'Timed out waiting for response selection.', text);
      return;
    }

    // --- text still arriving ---
    if (text !== lastText) {
      const grew = text.length > (lastText || '').length;
      lastText = text;
      lastChange = Date.now();
      setPhase(Phase.STREAMING, 'Receiving response');
      // If we had clicked Continue and the click worked, text just grew.
      // Clear the latch so a future Continue button (next chunk boundary)
      // is clickable again.
      if (pending.awaitingContinue && grew) {
        pending.awaitingContinue = false;
        pending.continueClicks = 0; // the last click worked; the cap counts failures in a row
      }

      // §22 Step 1: Throttled streaming progress for the in-app chat UI
      const now = Date.now();
      if (pending && pending.requestId && now - lastProgressAt >= PROGRESS_THROTTLE_MS) {
        lastProgressAt = now;
        const md = markdownOf(root, { selectors: S }) || text;
        try {
          chrome.runtime.sendMessage({
            action: 'RESPONSE_PROGRESS',
            requestId: pending.requestId,
            text: md
          });
        } catch (e) { /* context invalidated */ }
      }
      return;
    }

    // --- Chunked response hook ---
    if (adapter.hooks && adapter.hooks.handleChunking) {
      ctx.currentText = text;
      if (adapter.hooks.handleChunking(ctx)) return;
    }

    const stableFor = Date.now() - lastChange;
    const marker = completionMarker(root);
    const haveNewContent = !!text && text !== pending.baselineText;
    const pastMinimum = elapsed > MIN_TURN_MS;

    const structurallyComplete = isStructurallyComplete(
      (!sig.any && stableFor >= SETTLE_MS * 2) ? repairFences(text) : text);

    // Complete: nothing generating, text settled, structurally sound.
    // A completion marker only changes what is logged.
    // Without a machine block the reply may only be paused (slow generation): wait longer before trusting it.
    const hasMachineBlock = /MACHINE BLOCK:|"status"\s*:/i.test(text);
    const settleNeeded = hasMachineBlock ? SETTLE_MS : SETTLE_MS * 4;
    // Phase B: detect virtualized blocks early and trigger recovery BEFORE the
    // structural check (which fails on truncated text and causes a hang).
    const hasVirtualized = hasVirtualizedCode(root);

    if (hasVirtualized && !pending.recovering && !pending.recoveryDone && stableFor >= SETTLE_MS && !sig.any) {
      pending.recovering = true;
      setPhase(Phase.SETTLING, 'Recovering full code from the page…');
      withTimeout(recoverVirtualizedCode(root), 12000, 'Code recovery').then((overrides) => {
        if (pending) { pending.codeOverrides = overrides; pending.recovering = false; pending.recoveryDone = true; }
      }).catch((e) => {
        warn('Code recovery failed:', e && e.message);
        if (pending) { pending.codeOverrides = new Map(); pending.recovering = false; pending.recoveryDone = true; }
      });
      return;
    }
    if (pending.recovering) return;   // recovery in flight; complete on a later tick

    // Re-build text for the structural check using recovered overrides if available
    let textForCheck = text;
if (pending.codeOverrides && pending.codeOverrides.size > 0) {
const md = markdownOf(root, { selectors: S, codeOverrides: pending.codeOverrides });
if (md) textForCheck = md;
}
    const structurallyCompleteCheck = isStructurallyComplete(textForCheck);

    // A virtualised block only renders its visible lines. Trusting the text is safe
    // ONLY when every such block was recovered in full. Otherwise the reply would be
    // reported complete while a file is silently cut short (F-087).
    const virtualCount = countVirtualized(root);
    const recoveredCount = (pending.codeOverrides && pending.codeOverrides.size) || 0;
    const recoveryComplete = virtualCount > 0 && recoveredCount >= virtualCount;
    const truncatedRisk = virtualCount > 0 && !recoveryComplete;
    const forceComplete = recoveryComplete && stableFor >= SETTLE_MS * 2;

    if (truncatedRisk && pending.recoveryDone && !sig.any && haveNewContent && stableFor >= SETTLE_MS * 2) {
      return finish('partial',
        'A code block on the page is virtualised and only ' + recoveredCount + ' of ' + virtualCount +
        ' block(s) could be recovered in full. The reply may be cut short, so it was NOT reported complete.',
        text, 'virtualised-unrecovered');
    }

    if (!sig.any && haveNewContent && pastMinimum && stableFor >= settleNeeded && !truncatedRisk && (structurallyCompleteCheck || forceComplete)) {
      return finish('complete', '', text, marker ? 'marker:' + marker : 'stability:' + stableFor + 'ms' + (forceComplete && !structurallyCompleteCheck ? ' (virtualized-forced)' : ''));
    }

    // The page's own "finished" footer is showing, nothing is being generated (no Stop control) and the text has
    // settled: trust it, even when the structure check is unhappy (a plain answer with no MACHINE BLOCK, an
    // unclosed fence). Waiting for the 15-minute cap helps nobody.
    const footerDone = !!(S.finalFooter && S.finalFooter.length && root && D.firstVisible(S.finalFooter, root));
    if (footerDone && !sig.stop && !sig.marker && haveNewContent && pastMinimum && !pending.recovering && !truncatedRisk && stableFor >= FOOTER_SETTLE_MS) {
      return finish('complete', '', text, 'page-footer:' + stableFor + 'ms');
    }
    if (elapsed > 30000 && Date.now() - (pending.lastDiagAt || 0) > 30000) {
      pending.lastDiagAt = Date.now();
      log('Still waiting for the reply to finish: ' + JSON.stringify({
        elapsedSec: Math.round(elapsed / 1000), stableSec: Math.round(stableFor / 1000),
        signals: sig.any ? sig.reason : 'none', footer: footerDone, marker: marker || 'none',
        structurallyComplete: structurallyComplete, virtualized: hasVirtualized,
        recovering: !!pending.recovering, recoveryDone: !!pending.recoveryDone, textLen: text.length
      }));
    }

    // If structurally incomplete, DO NOT complete. Keep waiting — but let the
    // MAX_WAIT_MS timeout actually fire once no generation signals remain.
    // Without this, a stalled status card (e.g. "Running code interpreter…
    // Skip") leaves the watcher in SETTLING forever with the timeout check
    // below unreachable.
    if (!structurallyComplete && stableFor >= SETTLE_MS) {
      if (session.phase !== Phase.SETTLING) {
        // Log once per entry into SETTLING so a hung capture is visible in
        // the console. Includes a tail of the current text so we can tell
        // a status card from a partial response.
        log('Entering SETTLING: ' + JSON.stringify({
          elapsedSec: Math.round(elapsed / 1000),
          maxWaitSec: MAX_WAIT_MS / 1000,
          stableSec: Math.round(stableFor / 1000),
          roots: roots.length,
          baselineRoots: pending.baselineRoots,
          textLen: text.length,
          signals: sig.any ? sig.reason : 'none',
          tail: text.slice(-200)
        }));

        // Stuck in SETTLING with NO text: dump the full probe so we can see
        // exactly which selector matched (or didn't). This is the evidence
        // we need to update the adapter when Qwen's DOM drifts.
        if (!text && elapsed > 20000 && !pending.probeDumped) {
          pending.probeDumped = true;
          try { log('PROBE_DOM auto:', buildProbe()); }
          catch (e) { warn('buildProbe failed:', e); }
        }
      }
      // If a new assistant message appeared but no text could be extracted
      // after a full minute, the selectors are almost certainly wrong for
      // this layout. Fail fast instead of sitting for the 15-minute cap.
      if (!text && !sig.any && elapsed > 60000) {
        return finish('failed',
          'A new assistant message appeared but no text could be extracted ' +
          'after ' + Math.round(elapsed / 1000) + 's. Use "Paste AI answer" ' +
          'manually to continue.',
          '', 'extract-empty');
      }
      if (elapsed > MAX_WAIT_MS && !sig.any) {
        return finish('partial',
          'Timed out after ' + (MAX_WAIT_MS / 1000) +
          's (structurally incomplete, no generation signals)', text, 'timeout-incomplete');
      }
      setPhase(Phase.SETTLING, 'Waiting for AI to fulfill structural promises...');
      return;
    }

    if (elapsed > MAX_WAIT_MS) {
      return finish('partial',
        'Timed out after ' + (MAX_WAIT_MS / 1000) +
        's without a confirmed completion signal' +
        (sig.any ? ' (' + sig.reason + ')' : '') + '.', text, 'timeout');
    }

    setPhase(sig.any ? Phase.STREAMING : Phase.SETTLING,
      sig.any ? sig.reason : 'Waiting for the reply to settle');
  }

  function withTimeout(promise, ms, what) {
    let t;
    const timer = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(what + ' timed out after ' + ms + 'ms')), ms); });
    return Promise.race([promise, timer]).finally(() => clearTimeout(t));
  }

  function readClipboard() {
    // Try direct read first. If it fails (e.g. "Document is not focused" in a
    // background tab), fall back to execCommand('paste') into a hidden textarea.
    // This requires the extension to have 'clipboardRead' permission and the
    // page to allow it (often works after a user-gesture click like our Copy button).
    return navigator.clipboard.readText()
      .then((text) => ({ ok: true, text: String(text || '') }))
      .catch((e) => {
        return new Promise((resolve) => {
          const ta = document.createElement('textarea');
          ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
          document.body.appendChild(ta);
          ta.focus();
          let ok = false;
          try { ok = document.execCommand('paste'); } catch (err) { /* ignore */ }
          const text = ta.value;
          ta.remove();
          if (ok && text) resolve({ ok: true, text: String(text || '') });
          else resolve({ ok: false, error: 'paste fallback failed: ' + (e && e.message) });
        });
      });
  }

  function countVirtualized(root) {
    let n = 0;
    for (const content of contentNodes(root)) {
      for (const p of D.queryAll('pre', content)) {
        if (p.querySelector('.view-lines, [class*="view-lines"]')) n++;
      }
    }
    return n;
  }

  function hasVirtualizedCode(root) {
return contentNodes(root).some(content =>
D.queryAll('pre', content).some(p => p.querySelector('.view-lines, [class*="view-lines"]')));
}

  // Recover the FULL code of virtualized blocks via the block's own Copy button
  // (trusted CDP click, works in a hidden tab) + offscreen clipboard read. A guard
  // rejects stale clipboard content so a failed copy can never corrupt the capture.
  async function recoverVirtualizedCode(root) {
    const overrides = new Map();
const pres = [];
for (const content of contentNodes(root)) {
for (const p of D.queryAll('pre', content)) {
if (p.querySelector('.view-lines, [class*="view-lines"]')) pres.push(p);
}
}
    const copySels = S.codeCopyButton || ['button[aria-label="Copy"]'];
    for (const pre of pres) {
      try {
        let btn = null;
        for (const s of copySels) { const hits = D.queryAll(s, pre).filter(D.isVisible); if (hits.length) { btn = hits[0]; break; } }
        if (!btn) { warn('Virtualized block has no Copy button; keeping rendered text'); continue; }
        const rendered = D.extractCodeBlock(pre, S).code || '';
        const probeLine = rendered.split('\n').map(l => l.trim()).filter(l => l.length >= 8).sort((a, b) => b.length - a.length)[0] || '';
        try { btn.scrollIntoView({ block: 'center' }); } catch (e) { }
        await wait(150);
        if (!(await D.realClick(btn))) { warn('Copy click did not land'); continue; }
        await wait(200);
        const r = await readClipboard();
        const full = (r && r.ok && typeof r.text === 'string') ? r.text.replace(/\r\n/g, '\n') : '';
        if (full && (!probeLine || full.includes(probeLine)) && full.length >= rendered.length) {
          overrides.set(pre, full);
          log('Recovered virtualized code block via Copy (' + full.length + ' chars, rendered ' + rendered.length + ')');
        } else {
          warn('Copy recovery rejected (stale/mismatched clipboard); keeping rendered text', JSON.stringify({ ok: r && r.ok, fullLen: full.length, renderedLen: rendered.length }));
        }
      } catch (e) { warn('Code recovery error:', e && e.message); }
    }
    return overrides;
  }

  function finish(captureStatus, reason, rawText, how) {
    stopWatcher();

    const roots = assistantRoots();
    const root = roots.length ? roots[roots.length - 1] : null;

    let text = '';
    let limitExtra = null;

    if (captureStatus === 'length-limit') {
      const partial = root ? (markdownOf(root, { selectors: S }) || '').trim() : '';
      const MAX = adapter.LL_PARTIAL_MAX || 8000;
      limitExtra = {
        partialAnswer: partial ? partial.slice(-MAX) : '',
        thinkingTail: String(rawText || '')
      };
    } else if (root && pending && (roots.length > pending.baselineRoots || textOf(root) !== pending.baselineText)) {
      // Only a NEW reply counts; never hand back the previous turn as this one's text.
      // Extract via DOM walking
      const md = markdownOf(root, { selectors: S, codeOverrides: (pending && pending.codeOverrides) || null });
      if (md && md.trim()) {
        text = md.trim();
        log('Extracted response via DOM walk | length', text.length);
        // Evidence for the lost-fence bug: JSON machine block but no code fence.
        if (/"status"\s*:/.test(text) && text.indexOf('```') === -1) {
          warn('FENCE-LOSS evidence (send this to your AI helper):', JSON.stringify({
            html: String((contentOf(root) || root).innerHTML || '').slice(-2500),
            probe: buildProbe()
          }));
        }
      } else {
        text = String(rawText || '').trim();
      }
    } else {
      text = String(rawText || '').trim();
    }

    if (captureStatus === 'complete') text = repairFences(text);
    // 'length-limit' is a first-class status: we want Forge to see it even
    // if no text was scraped (in which case the reload proceeds without a
    // thinking tail).
    const status = captureStatus === 'length-limit'
      ? 'length-limit'
      : (text ? captureStatus : 'failed');
    const detail = (text || status === 'length-limit')
      ? (reason || '')
      : [reason, 'No assistant text could be extracted.'].filter(Boolean).join(' ');

    // Log enough context to diagnose "captured a status card instead of the
    // response" cases: URL, length, and the last 200 chars of what was
    // captured. The tail is what reveals whether we caught real response
    // text or just a "Running code interpreter… Skip" style status card.
    log('Capture finished:', {
      status,
      how,
      length: text.length,
      reason: detail,
      url: location.href,
      tail: text.slice(-200)
    });

    const requestId = pending ? pending.requestId : null;
    pending = null;

    setPhase(
      status === 'complete' ? Phase.COMPLETE :
        status === 'length-limit' ? Phase.LENGTH_LIMIT :
          Phase.FAILED,
      detail
    );

    try {
      chrome.runtime.sendMessage({
        action: 'RESPONSE_SCRAPED',
        text: text,
        source: adapter.id,
        captureStatus: status,
        captureReason: detail,
        captureHow: how || '',
        requestId: requestId,
        partialAnswer: limitExtra ? limitExtra.partialAnswer : '',
        pageUrl: location.href,
        thinkingTail: limitExtra ? limitExtra.thinkingTail : ''
      });
    } catch (e) { warn('Failed to relay response:', e); }

    startIdlePolling();
  }

  // ---------- idle monitoring ----------

  function startIdlePolling() {
    if (idlePoller) return;
    const evaluate = () => {
      if (pending) return; // watcher owns the state
      const sig = generationSignals();

      // If we see generation signals, check if there's actual content being generated
      // by looking for an incomplete response (no completion markers)
      if (sig.any) {
        const roots = assistantRoots();
        const last = roots.length ? roots[roots.length - 1] : null;
        const hasCompletion = last && completionMarker(last);

        // If there's a completion marker, the response is done despite the signals
        // (false positive from old thinking cards)
        if (hasCompletion) {
          setPhase(Phase.IDLE, '');
        } else {
          setPhase(Phase.STREAMING, sig.reason + ' (not initiated by Prometheus)');
        }
      } else if (humanCheckReason()) {
        setPhase(Phase.NEEDS_INPUT, humanCheckReason());
      } else if (comparisonActive()) {
        setPhase(Phase.NEEDS_INPUT, 'Response selection is pending');
      } else if (!findComposer()) {
        setPhase(Phase.FAILED, 'Composer not found on this tab');
      } else {
        setPhase(Phase.IDLE, '');
      }
    };
    evaluate();
    idlePoller = setInterval(() => { try { evaluate(); } catch (e) { } }, IDLE_POLL_MS);
  }

  function stopIdlePolling() {
    if (idlePoller) { clearInterval(idlePoller); idlePoller = null; }
  }

  // ---------- prompt injection ----------

    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (a, b) => a + Math.random() * (b - a);

  async function waitUntil(fn, timeoutMs, stepMs) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      let v = null;
      try { v = fn(); } catch (e) { }
      if (v) return v;
      await wait(stepMs || 100);
    }
    return null;
  }

  async function injectPrompt(msg, sendResponse) {
    if (injecting) {
      sendResponse({ ok: false, error: 'A prompt is already being sent on this tab.' });
      return;
    }
    injecting = true;
    try { await injectPromptInner(msg, sendResponse); }
    finally { injecting = false; }
  }

  async function injectPromptInner(msg, sendResponse) {
    if (pending) {
      sendResponse({ ok: false, error: 'A capture is already in progress on this tab.' });
      return;
    }

    const composer0 = findComposer();
    if (!composer0) {
      setPhase(Phase.FAILED, 'Composer not found');
      sendResponse({ ok: false, error: 'Could not find the chat input on ' + host });
      return;
    }

    const roots = assistantRoots();
    const baselineRoots = roots.length;
    const baselineText = baselineRoots ? textOf(roots[baselineRoots - 1]) : '';

    stopIdlePolling();
    setPhase(Phase.SENDING, 'Injecting prompt');

    // Any failure must leave the tab clean and answer Forge, or later sends are refused.
    const bail = (why) => {
      warn(why);
      setPhase(Phase.FAILED, why);
      try { sendResponse({ ok: false, error: why }); } catch (e) { }
      startIdlePolling();
    };

    // Qwen replaces the composer element, so always re-find the live one.
    const live = () => findComposer() || composer0;
    const squash = (s) => String(s || '').replace(/\s+/g, '');
    const textIn = (el) => !el ? '' : (el.value !== undefined ? String(el.value) : String(el.textContent || ''));
    const want = squash(msg.prompt).length;
    // Some sites turn a long paste into an attachment chip (adapter.paste describes it, per provider).
    const PA = adapter.paste || {};
    const chipPresent = () => {
      if (PA.attachmentSelectors && D.anyVisible(PA.attachmentSelectors)) return true;
      if (PA.attachmentText) {
        return D.queryAll('button, [role="button"]').some((b) => D.isVisible(b) && PA.attachmentText.test(b.textContent || ''));
      }
      return false;
    };
    let chipUsed = false;
    // Remove leftover attachment chips (from an earlier failed send) so they are not sent with this prompt.
    const clearChips = async () => {
      for (let i = 0; i < 6 && chipPresent(); i++) {
        const btn = D.queryAll('button, [role="button"]').find((b) => D.isVisible(b) && PA.attachmentText && PA.attachmentText.test(b.textContent || ''));
        const root = btn && (PA.chipRoot ? btn.closest(PA.chipRoot) : btn.parentElement);
        if (!root || !PA.removeIconPath) break;
        // The close button has no text. The chip itself also contains the icon, but it has text.
        const close = D.queryAll('[tabindex]', root).find((c) =>
          D.isVisible(c) && !(c.textContent || '').trim() && c.querySelector('path[d^="' + PA.removeIconPath + '"]'));
        if (!close) break;
        await D.realClick(close);
        await wait(350);
      }
    };
    const typedOk = () => chipPresent() || squash(textIn(live())).length >= want * 0.98;

    // 1. Type: robust synthetic injection (CDP Input.insertText often fails to trigger React state)
    try {
      let el = live();
      el.focus();
      await wait(100);

      if (chipPresent()) { await clearChips(); el.focus(); await wait(100); }
      // 1) Real paste (trusted "paste" event, like Ctrl+V). Default for every provider.
      let pasted = false;
      if (adapter.noPaste !== true && !pasteOff) {
        const tp = Date.now();
        try {
          if (el.select) el.select();
          else { const r = document.createRange(); r.selectNodeContents(el); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }
          if (await D.pasteTrusted(msg.prompt)) {
            pasted = !!(await waitUntil(typedOk, 4000, 80));
            chipUsed = pasted && chipPresent();
            if (pasted) await waitUntil(() => { const s = findSendButton(); return s && !D.isDisabled(s.el); }, 3000, 100);
          }
        } catch (e) { /* fall through to typing */ }
        if (pasted) log('Prompt PASTED (trusted) in ' + (Date.now() - tp) + ' ms (' + msg.prompt.length + ' chars, chip=' + chipUsed + ')');
        else { pasteOff = true; warn('Paste did not land; typing instead. Paste disabled for this page session.'); }
      }

      let trustedTyped = false;
      if (!pasted && adapter.noTrustedTyping !== true && !trustedTypingOff) {
        const t0 = Date.now();
        try {
          if (await D.typeTrusted(msg.prompt)) {
            await waitUntil(typedOk, 1500, 50);
            const armed = await waitUntil(() => {
              const s = findSendButton();
              return s && !D.isDisabled(s.el);
            }, 1500, 100);
            trustedTyped = typedOk() && !!armed;
          }
        } catch (e) { /* fall through to synthetic */ }
        const took = Date.now() - t0;
        if (trustedTyped) log('Prompt typed via TRUSTED input in ' + took + ' ms (' + msg.prompt.length + ' chars)');
        else warn('Trusted typing not accepted after ' + took + ' ms; using synthetic typing.');
        if (!trustedTyped || took > 2500) {
          trustedTypingOff = true;
          warn('Trusted typing disabled for this page session.');
        }
      }

      if (pasted || trustedTyped) {
        /* done: nothing more to type */
      } else if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        // Native setter for React/Vue compatibility
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, 'value');
        if (desc && desc.set) desc.set.call(el, msg.prompt);
        else el.value = msg.prompt;
        
        // Dispatch events that frameworks listen to
        el.dispatchEvent(new Event('focus', { bubbles: true }));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        // contenteditable div
        el.innerHTML = ''; // Clear first
        el.textContent = msg.prompt;
        // Dispatch events for contenteditable
        el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText', data: msg.prompt }));
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: msg.prompt }));
      }

      const typed = await waitUntil(typedOk, 2000, 50);
      if (!typed) { 
        bail('The prompt did not appear in the chat box after injection.'); 
        return; 
      }
    } catch (e) {
      bail('Could not type into the chat box: ' + e.message);
      return;
    }

    // 2. Send: robust send button click + Enter fallback
    // D.realClick and D.pressEnter automatically try CDP first (for isTrusted:true events) 
    // and fallback to synthetic if the CDP bridge times out or fails.
    try {
      await wait(jitter(300, 600)); // Let framework state settle
      let send = await waitUntil(() => findSendButton(), 4000, 100);

      const started = () => {
        const s = generationSignals();
        return s.stop || s.marker || assistantRoots().length > baselineRoots;
      };
      const cleared = () => chipUsed ? !chipPresent() : squash(textIn(live())).length === 0;

      let via = 'none';
      let sent = false;
      
      // Attempt 1: Click the send button (CDP with synthetic fallback handled inside D.realClick)
      if (send && !D.isDisabled(send.el)) {
        await D.realClick(send.el);
        via = 'click:' + send.via;
        sent = !!(await waitUntil(() => cleared() || started(), 3000, 100));
      }

      // Attempt 2: If click failed or button missing, try Enter key (CDP with synthetic fallback handled inside D.pressEnter)
      if (!sent) {
        warn('Send button click had no effect or was disabled. Trying Enter key. ' + JSON.stringify({
          sendFound: !!send,
          sendDisabled: send ? D.isDisabled(send.el) : null,
          composerChars: squash(textIn(live())).length
        }));
        const el = live();
        el.focus();
        await wait(100);
        await D.pressEnter(el);
        via = 'enter';
        sent = !!(await waitUntil(() => cleared() || started(), 3000, 100));
      }

      if (!sent) {
        setPhase(Phase.FAILED, 'Send did not go through');
        sendResponse({ ok: false, error: 'The prompt was typed but sending failed (click and Enter both had no effect). Check the AI page.' });
        startIdlePolling();
        return;
      }
      log('Sent via', via);

      pending = {
        requestId: msg.requestId || null,
        baselineRoots: baselineRoots,
        baselineText: baselineText,
        startedAt: Date.now(),
        awaitingContinue: false,
        lastContinueClickAt: 0,
        continueClicks: 0
      };
      setPhase(Phase.AWAITING, 'Waiting for first token');
      startWatcher();
      sendResponse({ ok: true, usedButton: via.indexOf('click') === 0, via: via });
    } catch (e) {
      bail('Send failed: ' + e.message);
    }
  }

  // ---------- diagnostics ----------
  // Dumps what the resolver actually matched. This is how we replace guesses
  // with evidence when a provider changes its DOM.

  function buildProbe() {
    const composer = findComposer();
    const send = findSendButton();
    const roots = assistantRoots();
    const last = roots.length ? roots[roots.length - 1] : null;
    const content = last ? contentOf(last) : null;
    const pres = content ? D.queryAll('pre', content) : [];
    const lastPre = pres.length ? pres[pres.length - 1] : null;

    const whichMatched = (list, root) => {
      const out = [];
      for (const s of (list || [])) {
        const n = D.queryAll(s, root).filter(D.isVisible).length;
        if (n) out.push({ selector: s, visible: n });
      }
      return out;
    };

    let extracted = null;
    if (lastPre) {
      const b = D.extractCodeBlock(lastPre, S);
      extracted = {
        lang: b.lang,
        usedBody: b.usedBody,
        gutterStripped: b.gutterStripped,
        codeLen: b.code.length,
        codeHead: b.code.split('\n').slice(0, 4).join(' | ').slice(0, 160)
      };
    }

    return {
      host: host,
      adapter: adapter.id,
      phase: session.phase,
      reason: session.reason,
      url: location.href,
      composer: composer ? {
        tag: composer.tagName,
        cls: (typeof composer.className === 'string' ? composer.className : '').slice(0, 140),
        placeholder: composer.getAttribute('placeholder') || '',
        disabled: !!composer.disabled,
        readOnly: !!composer.readOnly,
        matchedBy: whichMatched(S.composer)
      } : null,
      sendButton: send ? { via: send.via, cls: (typeof send.el.className === 'string' ? send.el.className : '').slice(0, 140) } : null,
      assistantRoots: {
        count: roots.length,
        matchedBy: whichMatched(S.assistantRoot),
        lastClass: last ? (typeof last.className === 'string' ? last.className : '').slice(0, 160) : null,
        lastTree: last ? D.describeTree(last, 2) : null
      },
      content: content ? {
        cls: (typeof content.className === 'string' ? content.className : '').slice(0, 160),
        matchedBy: whichMatched(S.assistantContent, last),
        textLen: (content.innerText || '').length,
        textHead: (content.innerText || '').slice(0, 200)
      } : null,
      completion: last ? whichMatched(S.completion, last) : [],
      generating: whichMatched(S.generating),
      stopControl: whichMatched(S.stopControl),
      comparison: comparisonActive(),
      signals: generationSignals(),
      codeBlocks: {
        count: pres.length,
        lastStructure: lastPre ? D.describeTree(lastPre, 3) : null,
        lastExtraction: extracted
      }
    };
  }

  // ---------- messaging ----------

  // Single tick entry point. Three unthrottled drivers call it: the service
  // worker's message, the in-page dedicated worker clock, and the page's own
  // interval (which Chrome may clamp). Whichever fires first advances capture.
  globalThis.__prometheusTick = () => {
    if (!pending) return false;
    try { tick(); } catch (e) { warn('tick error:', e); }
    return !!pending;
  };

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;

    if (msg.action === 'PROMETHEUS_TICK') {
      globalThis.__prometheusTick();
      sendResponse({ ok: true, pending: !!pending });
      return;
    }

    if (msg.action === 'INJECT_PROMPT') {
      injectPrompt(msg, sendResponse);
      return true; // async
    }


    if (msg.action === 'CANCEL_CAPTURE') {
      // If the AI is still generating, press its own stop button first.
      try {
        const stopHit = D.firstVisible(S.stopControl);
        if (stopHit && !D.isDisabled(stopHit.el) && !msg.noStop) D.realClick(stopHit.el);
      } catch (e) { warn('Could not press the AI stop button:', e.message); }
      stopWatcher();
      const rid = pending ? pending.requestId : null;
      pending = null;
      setPhase(Phase.IDLE, '');
      try {
        if (!rid) throw new Error('nothing was pending');   // no capture to report on
        chrome.runtime.sendMessage({
          action: 'RESPONSE_SCRAPED', text: '', source: adapter.id,
          captureStatus: 'failed', captureReason: 'Cancelled by user.',
          requestId: rid
        });
      } catch (e) { }
      startIdlePolling();
      sendResponse({ ok: true });
      return;
    }

    if (msg.action === 'SESSION_PROBE') {
      if (!(adapter.hooks && adapter.hooks.detectSession)) {
        sendResponse({ ok: true, supported: false, newSession: false });
        return;
      }
      try {
        const r = adapter.hooks.detectSession({
          D, S, adapter, assistantRoots, findComposer, log, warn,
          project: String(msg.project || '')
        }) || {};
        sendResponse({ ok: true, supported: true, newSession: !!r.newSession, detail: r.detail || '' });
      } catch (e) {
        sendResponse({ ok: false, error: e.message });
      }
      return;
    }

    if (msg.action === 'NEW_CHAT') {
      if (adapter.hooks && adapter.hooks.startNewChat) {
        const ctx = {
          D, S, TXT, adapter, pending, session,
          findComposer, assistantRoots, textOf, contentOf,
          log, warn, setPhase, finish, Phase
        };
        adapter.hooks.startNewChat(ctx).then(sendResponse, (e) => sendResponse({ ok: false, error: e.message }));
      } else {
        sendResponse({ ok: false, error: 'New chat not supported by this provider.' });
      }
      return true; // async
    }

  });

  startIdlePolling();
  // Chat title and model as the AI page shows them (adapter.hooks.pageInfo). Sent only when something changed.
  let lastInfoKey = '';
  function reportPageInfo() {
    if (!(adapter.hooks && adapter.hooks.pageInfo)) return;
    let info = null;
    try { info = adapter.hooks.pageInfo({ D, S, adapter, log, warn }); } catch (e) { return; }
    if (!info) return;
    const msg = { action: 'PAGE_INFO', title: String(info.title || '').slice(0, 120), model: String(info.model || '').slice(0, 80), url: location.href };
    const key = msg.title + '|' + msg.model + '|' + msg.url;
    if (key === lastInfoKey) return;
    lastInfoKey = key;
    try { const p = chrome.runtime.sendMessage(msg); if (p && p.catch) p.catch(() => { }); } catch (e) { }
  }
  setInterval(reportPageInfo, 3000);

  log('Ready. Phase:', session.phase);
})();
// agent-page/dock-manager.js
(() => {
  if (window.top !== window) return;   // run only in the main page, not in iframes
  if (globalThis.__cockpitDockManagerLoaded) return;
  globalThis.__cockpitDockManagerLoaded = true;

  const D = globalThis.CockpitDOM;
  const adapter = (globalThis.CockpitAdapters || []).find(a => a.hostTest && a.hostTest.test(location.hostname));
  if (!D || !adapter || !adapter.dock) return;

  const DOCK = adapter.dock;
  const PROJ = DOCK.project || null;
  const S = adapter.selectors || {};

  const log = (...a) => console.log('%c[Prometheus Dock]', 'color:#10b981;font-weight:700', ...a);
  const warn = (...a) => console.warn('[Prometheus Dock]', ...a);

  const humanSleep = (min, max) => new Promise(r => setTimeout(r, min + Math.random() * (max - min)));
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

  async function waitFor(fn, timeoutMs, stepMs) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      let v = null;
      try { v = fn(); } catch (e) { }
      if (v) return v;
      await sleep(stepMs || 250);
    }
    return null;
  }

  let softFail = false, lastSoftFail = '';
  function report(stage, detail) {
    if (stage === 'failed' && softFail) { lastSoftFail = detail || 'failed'; log('(will retry) ' + detail); return; }
    log(stage + (detail ? ' - ' + detail : ''));
    try {
      const p = chrome.runtime.sendMessage({ action: 'DOCK_PROGRESS', stage: stage, detail: detail || '' });
      if (p && p.catch) p.catch(() => { });
    } catch (e) { }
  }

    async function ensureSidebarOpen() {
    const sidebarExists = await waitFor(() => document.querySelector(DOCK.sidebar), 15000);
    if (!sidebarExists) return false;

    await humanSleep(800, 1500);
    const sidebar = document.querySelector(DOCK.sidebar);
    const isCollapsed = sidebar && (
      (DOCK.sidebarCollapsed || []).some(c => sidebar.classList.contains(c) || sidebar.closest('.' + c))
    );

    if (isCollapsed) {
      const expandBtn = document.querySelector(DOCK.expandButton);
      if (expandBtn) {
        await realClick(expandBtn);
        await humanSleep(1200, 2000);
      }
    }

    const found = await waitFor(() => {
      const listWrapper = document.querySelector(DOCK.projectListWrapper);
      if (listWrapper && listWrapper.classList.contains(DOCK.projectListHidden)) return false;
      const items = document.querySelectorAll(PROJ.itemText);
      if (items.length > 0) {
        const rect = items[0].getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return true;
      }
      return false;
    }, 10000);
    return !!found;
  }

  const isCreateRow = (item) => {
    try { return !!(PROJ.createRow && item.matches(PROJ.createRowSelectorOverride || PROJ.createRow)); } catch (e) { return false; }
  };

  function findProjectItem(name) {
    const want = norm(name);
    const items = document.querySelectorAll(PROJ.item);
    for (const item of items) {
      if (isCreateRow(item)) continue;
      const textEl = item.querySelector(PROJ.itemText);
      if (textEl && norm(textEl.textContent) === want) return item;
    }
    return null;
  }

  function isProjectSelected(name) {
    const want = norm(name);
    const items = document.querySelectorAll(PROJ.item);
    for (const item of items) {
      if (isCreateRow(item)) continue;
      const textEl = item.querySelector(PROJ.itemText);
      const headerEl = item.querySelector(PROJ.itemHeader);
      if (textEl && headerEl && norm(textEl.textContent) === want) {
        return headerEl.classList.contains(PROJ.selectedClass);
      }
    }
    return false;
  }

  // Click like a real user. The events go to the element itself and bubble up to its parents,
  // so it works no matter which parent (row, header, ...) owns the click handler.
  // Only ONE click is sent, so a toggle can not be switched twice.
  async function realClick(el) {
    if (!el) return false;
    // D.clickTrusted is not exported. D.realClick tries a trusted click and falls back to synthetic by itself.
    try { return await D.realClick(el); } catch (e) { }
    // last resort: synthetic sequence below
    const r = el.getBoundingClientRect();
    const base = {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: Math.round(r.left + r.width / 2),
      clientY: Math.round(r.top + r.height / 2),
      button: 0
    };
    const ptr = { pointerId: 1, pointerType: 'mouse', isPrimary: true };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...base, ...ptr, buttons: 1 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...base, buttons: 1, detail: 1 }));
    el.dispatchEvent(new PointerEvent('pointerup', { ...base, ...ptr, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mouseup', { ...base, buttons: 0, detail: 1 }));
    el.dispatchEvent(new MouseEvent('click', { ...base, buttons: 0, detail: 1 }));
    return true;
  }

    // Parts of a project row that can take the click, innermost first
  function clickTargets(row) {
    const list = [
      row.querySelector(PROJ.itemText),
      row.querySelector(PROJ.itemLeft),
      row.querySelector(PROJ.itemHeader),
      row
    ];
    return list.filter((el, i) => el && list.indexOf(el) === i);
  }

  // "New Project" is also a .project-item, so the list can look ready while your real projects
  // are still loading. Say "missing" only after the list has stopped changing for a while.
  async function waitForProjectItem(name, timeoutMs) {
    const start = Date.now();
    let lastCount = -1;
    let stableSince = start;
    while (Date.now() - start < timeoutMs) {
      const item = findProjectItem(name);
      if (item) return item;
      const count = document.querySelectorAll(PROJ.item).length;
      if (count !== lastCount) { lastCount = count; stableSince = Date.now(); }
      else if (Date.now() - start > 6000 && Date.now() - stableSince > 4000) return null;
      await sleep(300);
    }
    return findProjectItem(name);
  }

  function findByText(re, root) {
    const out = [];
    for (const el of D.queryAll('button, [role="button"], a, li, div, span', root || document)) {
      const raw = el.textContent || '';
      if (raw.length > 60) continue;
      if (!re.test(norm(raw))) continue;
      if (D.isVisible(el)) out.push(el);
    }
    out.sort((a, b) => (a.textContent || '').length - (b.textContent || '').length);
    return out[0] || null;
  }

    async function createProject(name) {
    const sidebar = document.querySelector(DOCK.sidebar) || document;
    await humanSleep(500, 1000);
    let trigger = null;
    const createRow = PROJ.createRow ? D.queryAll(PROJ.createRow)[0] : null;
    if (createRow) trigger = createRow.querySelector(PROJ.itemLeft) || createRow.querySelector(PROJ.itemHeader) || createRow;
    const items = trigger ? [] : D.queryAll(PROJ.item);
    for (const item of items) {
      const textEl = item.querySelector(PROJ.itemText);
      if (textEl && (PROJ.createText || /new\s+project/i).test(textEl.textContent)) {
        trigger = item.querySelector(PROJ.itemLeft) || item.querySelector(PROJ.itemHeader) || item;
        break;
      }
    }
    if (!trigger) trigger = findByText(PROJ.createText || /new\s+project/i, sidebar);
    if (!trigger) return false;

    await realClick(trigger);
    await humanSleep(1000, 1800);

    const input = await waitFor(() => {
      for (const sel of (PROJ.nameInput || [])) {
        const hit = D.queryAll(sel).find(el => D.isVisible(el));
        if (hit) return hit;
      }
      return null;
    }, 6000);
    if (!input) return false;

    await humanSleep(300, 600);
    // typeTrusted(text) types into the FOCUSED field: focus it first, then check that the name arrived.
    await realClick(input);
    input.focus();
    await sleep(150);
    let typed = false;
    try { typed = await D.typeTrusted(name); } catch (e) { }
    if (!typed || String(input.value || '').trim() !== name) {
      log('Trusted typing did not fill the name box; using synthetic typing');
      // fallback: synthetic typing
      input.focus();
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      if (nativeSetter) nativeSetter.call(input, name);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    await humanSleep(1000, 2000);

    const confirm = await waitFor(() => {
      const btns = D.queryAll('button');
      for (const b of btns) {
        const text = (b.textContent || '').trim();
        if (/^(create(\s*project)?|confirm|ok)$/i.test(text) && !D.isDisabled(b) && D.isVisible(b)) return b;
      }
      return null;
    }, 5000);

    if (confirm) {
      await humanSleep(200, 500);
      await realClick(confirm);
    } else {
      D.pressEnter(input);
    }
    await humanSleep(1500, 2500);
    return true;
  }

  async function setupOnce(project, force) {
    report('loading', 'Waiting for the chat page to settle');
    const composer = await waitFor(() => D.firstVisible(S.composer), 40000);
    if (!composer) { report('failed', 'Chat input never appeared.'); return; }
    if (!project) { report('ready', 'No project selected in Forge'); return; }
        if (!PROJ) { report('ready', adapter.name + ' has no project automation'); return; }

    await humanSleep(300, 600);
    report('selecting', 'Ensuring sidebar is open');
        if (!(await ensureSidebarOpen())) { report('failed', 'Could not open sidebar.'); return; }
    await humanSleep(200, 400);

    report('selecting', 'Looking for project "' + project + '"');
    let item = await waitForProjectItem(project, 15000);
    if (!item) {
      report('creating', 'Creating project "' + project + '"');
      if (await createProject(project)) item = await waitFor(() => findProjectItem(project), 10000);
      if (!item) { report('failed', 'Could not create or find project.'); return; }
    }

    if (isProjectSelected(project) && !force) {
    report('ready', 'Project "' + project + '" is already open and ready');
    return;
    }
    if (isProjectSelected(project) && force) {
    // New Forge chat while already in this project: re-open it to reach the new-chat landing.
    report('selecting', 'Re-opening project "' + project + '" for a fresh chat');
    const beforeUrl0 = location.href;
    const row0 = findProjectItem(project);
    const target0 = row0 && (row0.querySelector(PROJ.itemText) || row0);
    if (target0) await realClick(target0);
    const fresh = await waitFor(() => location.href !== beforeUrl0 || D.collectVisible(S.assistantRoot).length === 0, 5000, 150);
    if (fresh) report('ready', 'Project "' + project + '" is open and ready');
    else report('failed', 'Re-opening the project did not return to a new chat.');
    return;
    }

        report('selecting', 'Opening project "' + project + '"');
    await humanSleep(150, 300);
    const beforeUrl = location.href;

    // Click each part of the row (innermost first) until the project becomes active
    let selected = false;
    for (let i = 0; i < 4 && !selected; i++) {
      const row = findProjectItem(project);            // look it up again, the list may re-render
      const target = row && clickTargets(row)[i];
      if (!target) break;
      await realClick(target);
      selected = !!(await waitFor(() => isProjectSelected(project) || location.href !== beforeUrl, 3500, 150));
      log('Click attempt ' + (i + 1) + ' on .' + String(target.className).split(' ')[0] + ' -> ' + (selected ? 'worked' : 'no effect'));
    }

    if (!selected) {
      const row = findProjectItem(project) || item;
      const box = row.getBoundingClientRect();
      const covering = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      warn('Project row HTML:', row.outerHTML.slice(0, 1500));
      warn('Element on top of the row:', covering ? covering.outerHTML.slice(0, 300) : null);
      report('failed', 'Clicked the project but it did not become active (details in the page console).');
      return;
    }

        if (!(await waitFor(() => D.firstVisible(S.composer), 15000))) {
      report('failed', 'Project selected, but no chat input appeared.');
      return;
    }
    await humanSleep(200, 400);
    report('ready', 'Project "' + project + '" is open and ready');
  }

  let running = false;
  let want = null;

  async function runSetup(project, force) {
  want = { project: project, force: !!force };
  if (running) return;
    running = true;
    try {
      while (want) {
        const w = want;
        want = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
          softFail = attempt < 3;
          lastSoftFail = '';
          try { await setupOnce(w.project, w.force); }
          catch (e) { report('failed', 'Dock error: ' + e.message); }
          if (!lastSoftFail) break;      // finished, or the final failure was reported
          if (want) break;               // a newer request arrived: run that instead
          report('loading', 'Page still settling, trying again (' + attempt + '/3)');
          await sleep(3000 * attempt);
        }
        softFail = false;
      }
    } finally { running = false; }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.action === 'DOCK_SETUP') {
    runSetup(String(msg.project || ''), !!msg.force);
    sendResponse({ ok: true });
    }
  });

  (async () => {
    try { await chrome.runtime.sendMessage({ action: 'DOCK_HELLO', provider: adapter.id }); } catch (e) { }
  })();
})();
}
if (document.readyState === 'loading') { window.addEventListener('DOMContentLoaded', __prometheusRunContent); } else { __prometheusRunContent(); }
