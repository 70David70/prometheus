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