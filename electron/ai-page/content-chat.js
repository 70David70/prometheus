// electron/ai-page/content-chat.js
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
  // Length-limit recovery packs "partial answer + LL_SEP + thinking tail" into one text.
  // LL_SEP must be identical to LL_SEP in forge/js/main.js.
  const LL_SEP = '\n\n@@PROMETHEUS_THINKING@@\n\n';
  const LL_PARTIAL_MAX = 8000;   // chars of the partial answer kept
  const LL_THINK_MAX = 15000;    // chars of the thinking tail kept
  const SETTLE_MS = 3000;       // stability needed when relying on signals alone
  const MIN_TURN_MS = 1500;     // never complete faster than this after send
  const AWAIT_FIRST_MS = 60000; // give up waiting for the first token
    // How long to wait before giving up and reporting 'partial'. Raised from
  // 5 min to 15 min after a real case where the AI's long code-interpreter
  // run took ~10 min and the 5-min timeout captured the mid-thinking status
  // card instead of the answer. Cancel capture aborts any in-flight wait.
  const MAX_WAIT_MS = 15 * 60 * 1000;
  const HEARTBEAT_MS = 10000;   // re-report idle state so a restarted SW recovers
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
  let watcher = null;
  let idlePoller = null;
    let lastReportAt = 0;
  let lastReportKey = '';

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

  // DeepSeek splits very long responses and shows a "Continue" button when
  // it pauses. The adapter lists candidate selectors; we filter each match by
  // its visible text so we never click some other neutral-outlined button
  // that happens to share a class. Returns the clickable element, or null.
  function findContinueButton() {
    const list = (S.continueButton || []);
    for (const sel of list) {
      for (const el of D.queryAll(sel)) {
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (text === 'continue' && D.isVisible(el)) return el;
      }
    }
    return null;
  }

  // Evidence for "why did the click not work": what is really under the button?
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

  // Provider-agnostic: only runs if the adapter defines BOTH lengthLimitText
  // (a regex) and selectors.lengthLimitToast (where the notice may appear).
  // Only SHORT elements are tested, so the AI's own text (or our prompts that
  // talk about length limits) can never trigger it.
  function findLengthLimitNotice() {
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

    // Provider-agnostic: runs only if the adapter lists selectors.newChatButton.
  // If adapter.newChatIconPath is set, the button must contain an SVG path
  // that starts with it (icon-only buttons have no text to match).
  function findNewChatButton() {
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

  // Click "New chat" and wait until the page shows an empty conversation.
  async function startNewChat() {
    if (pending) return { ok: false, error: 'A capture is in progress on this tab.' };
    const btn = findNewChatButton();
    if (!btn) {
      return { ok: false, error: 'New chat button not found (is the sidebar collapsed?).' };
    }
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const isFresh = () => !!findComposer() && assistantRoots().length === 0;

    log('Clicking New chat', { cls: (typeof btn.className === 'string' ? btn.className : '').slice(0, 100) });
    try { (D.realClick || ((e) => e.click()))(btn); } catch (e) { warn('New chat click failed:', e); }
    for (let i = 0; i < 10; i++) {          // ~3 s
      await wait(300);
      if (isFresh()) { await wait(800); return { ok: true }; }
    }
    // The pointer sequence was ignored: try a plain click once.
    try { btn.click(); } catch (e) { warn('New chat plain click failed:', e); }
    for (let i = 0; i < 20; i++) {          // ~6 s
      await wait(300);
      if (isFresh()) { await wait(800); return { ok: true }; }
    }
    return { ok: false, error: 'Clicked New chat but the page still shows the old conversation.' };
  }

  function assistantRoots() {
    return D.collectVisible(S.assistantRoot);
  }

  function contentOf(root) {
    if (!root) return null;
    const hit = D.firstVisible(S.assistantContent, root);
    return hit ? hit.el : root;
  }

  function textOf(root) {
    if (!root) return '';
    const c = contentOf(root) || root;
    // innerText respects CSS visibility. If the element (or an ancestor)
    // is display:none at this instant, innerText returns ''. textContent
    // still holds the raw text. Prefer innerText when it has content so
    // we keep the "only visible text" behaviour, fall back otherwise.
    const inner = c.innerText || '';
    if (inner.trim()) return inner;
    const raw = c.textContent || '';
    if (raw.trim()) return raw;
    if (c !== root) {
      const rootInner = root.innerText || '';
      if (rootInner.trim()) return rootInner;
      return root.textContent || '';
    }
    return '';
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

    // FIX: Only consider the send button missing/disabled as a generation signal
    // if the composer actually has text in it. When the chat is empty, Qwen
    // intentionally disables the send button, which is normal idle state.
    const composerEmpty = composer && (!composer.value || composer.value.trim().length === 0);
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

  function comparisonActive() {
    if (D.anyVisible(S.comparison)) return true;
    const patterns = (TXT && TXT.comparison) || [];
    const body = document.body ? (document.body.innerText || '') : '';
    return patterns.some(re => re.test(body));
  }

  // ---------- STRUCTURAL PROMISE ALGORITHM ----------
  // Shifts completion detection from "time-based guessing" to "contract verification".
    function isStructurallyComplete(text) {
    if (!text || !text.trim()) {
      console.log('[Prometheus Structural] FAILED: empty text');
      return false;
    }

    // 1. Triple backticks must be balanced
    const fences = (text.match(/```/g) || []).length;
    if (fences % 2 !== 0) {
      console.log('[Prometheus Structural] FAILED: odd fences', { fences, textTail: text.slice(-150) });
      return false;
    }

    // 2. Inline backticks must be balanced in prose
    const prose = text.replace(/```[\s\S]*?```/g, '');
    const proseBackticks = (prose.match(/`/g) || []).length;
    if (proseBackticks % 2 !== 0) {
      console.log('[Prometheus Structural] FAILED: odd inline backticks', { proseBackticks, proseTail: prose.slice(-150) });
      return false;
    }

    // 3. Trailing Structural Headers
    const lines = text.trim().split('\n');
    let lastLine = '';
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i].trim();
      if (l) { lastLine = l.toUpperCase(); break; }
    }

    const structuralHeaders = ['FILES:', 'COMMANDS:', 'FIND/REPLACE:', 'PATCHES:', 'MACHINE BLOCK:', 'VERIFICATION:'];
    for (const h of structuralHeaders) {
      if (lastLine.startsWith(h) || lastLine.endsWith(h) || lastLine === h) {
        console.log('[Prometheus Structural] FAILED: last line is header', { lastLine, matched: h });
        return false;
      }
    }

    // 4. THE GOLDEN RULE
    const upperText = text.toUpperCase();
    const closeIdx = text.lastIndexOf('```');
    const openIdx = closeIdx > 0 ? text.lastIndexOf('```', closeIdx - 1) : -1;
    const lastBlock = openIdx >= 0 ? text.slice(openIdx, closeIdx + 3) : '';
    const looksLikeMachineBlock = /^```json/i.test(lastBlock) && /"status"\s*:/.test(lastBlock);
    const hasMachineBlock = upperText.includes('MACHINE BLOCK:') || looksLikeMachineBlock;
    const hasVerification = upperText.includes('VERIFICATION:');

    if (!hasMachineBlock && !hasVerification) {
      console.log('[Prometheus Structural] FAILED: no MACHINE BLOCK or VERIFICATION', { 
        hasMachineBlock, 
        hasVerification,
        lastBlockPreview: lastBlock.slice(0, 100),
        upperTextTail: upperText.slice(-200)
      });
      return false;
    }

    console.log('[Prometheus Structural] PASSED', { 
      fences, 
      proseBackticks, 
      lastLine, 
      hasMachineBlock, 
      hasVerification 
    });
    return true;
  }
  // --------------------------------------------------
  // ---------- watcher lifecycle ----------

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
        // Never let one exception leave a timer running forever.
        warn('Watcher error, stopping:', e);
        stopWatcher();
        pending = null;
        setPhase(Phase.FAILED, 'Watcher error: ' + e.message);
        startIdlePolling();
      }
    }, POLL_MS);
  }

    // Called when the length-limit toast is detected. Returns the last
    // ~2500 characters of the current thinking panel (trimmed to a line
    // boundary so we don't start mid-sentence). Empty string if the thinking
    // panel cannot be found.
    function scrapeThinkingTail() {
      if (!S.thinkingContent) return '';
      for (const sel of S.thinkingContent) {
        const els = D.queryAll(sel);
        if (!els.length) continue;
        // Take the LAST matching element — the most recent turn.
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

    function tick() {
    if (!pending) { stopWatcher(); return; }

    // Length-limit detection. DeepSeek shows a "Length limit reached" toast
    // when the response exceeds the context window. We capture the thinking
    // tail for Forge to include in the reload prompt, then stop cleanly.
    const limitNotice = findLengthLimitNotice();
    if (limitNotice) {
      const tail = scrapeThinkingTail();
      log('Length limit notice: "' + limitNotice.slice(0, 120) + '". Capturing thinking tail (' + tail.length + ' chars).');
      return finish('length-limit', 'Chat length limit reached.', tail, 'length-limit');
    }

    const roots = assistantRoots();
    const root = roots.length ? roots[roots.length - 1] : null;

    // --- ERROR AUTO-RETRY (adapter-driven: errorCard + retryButton) ---
    if (root) {
      const errorHit = D.firstVisible(S.errorCard, root);
      if (errorHit && errorHit.el) {
        const retryHit = D.firstVisible(S.retryButton, errorHit.el);
        if (retryHit && !D.isDisabled(retryHit.el)) {
          log('Detected provider error card. Auto-clicking retry...');
          retryHit.el.click();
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
      return;
    }

    // --- Chunked response (DeepSeek): auto-click the Continue button ---
    // Adapters without a continueButton selector skip this entirely.
    if (S.continueButton && S.continueButton.length) {
      const MAX_FAILED_CLICKS = 5;   // clicks in a row with no new text
      const RETRY_AFTER_MS = 3000;
      const contBtn = findContinueButton();

      if (contBtn) {
        const clicks = pending.continueClicks || 0;
        const sinceClick = Date.now() - (pending.lastContinueClickAt || 0);

        if (clicks >= MAX_FAILED_CLICKS) {
          return finish('partial',
            'The Continue button did not respond after ' + clicks + ' clicks.',
            text, 'continue-stuck');
        }
        if (!pending.awaitingContinue || sinceClick > RETRY_AFTER_MS) {
          log('Clicking Continue (#' + (clicks + 1) + ')', continueDiag(contBtn));
          try { D.realClick(contBtn); } catch (e) { warn('Continue click failed:', e); }
          pending.awaitingContinue = true;
          pending.lastContinueClickAt = Date.now();
          pending.continueClicks = clicks + 1;
          lastChange = Date.now();
          setPhase(Phase.STREAMING, 'Continue clicked (#' + (clicks + 1) + ')');
          return;
        }
        setPhase(Phase.SETTLING, 'Continue pending...');
        return;
      }

      if (pending.awaitingContinue) {
        // Button gone after our click: it was accepted. Text growth (above)
        // clears the latch. If nothing grows within 15s, let normal
        // completion logic decide instead of waiting forever.
        if (Date.now() - (pending.lastContinueClickAt || 0) < 15000) {
          setPhase(Phase.SETTLING, 'Continue accepted, awaiting more text...');
          return;
        }
        pending.awaitingContinue = false;
      }
    }

    const stableFor = Date.now() - lastChange;
    const marker = completionMarker(root);
    const haveNewContent = !!text && text !== pending.baselineText;
    const pastMinimum = elapsed > MIN_TURN_MS;

    const structurallyComplete = isStructurallyComplete(text);

    // Complete: nothing generating, text settled, structurally sound.
    // A completion marker only changes what is logged.
    if (!sig.any && haveNewContent && pastMinimum && stableFor >= SETTLE_MS && structurallyComplete) {
      return finish('complete', '', text, marker ? 'marker:' + marker : 'stability:' + stableFor + 'ms');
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
      sig.any ? sig.reason : 'stabilising ' + stableFor + 'ms');
  }

  function finish(captureStatus, reason, rawText, how) {
    stopWatcher();

    const roots = assistantRoots();
    const root = roots.length ? roots[roots.length - 1] : null;

    let text = '';

    if (captureStatus === 'length-limit') {
      // rawText is the THINKING tail. Keep it apart from the partial answer
      // (the old code overwrote it with the answer, so the tail was lost).
      const partial = root ? (D.toMarkdown(contentOf(root), { selectors: S }) || '').trim() : '';
      text = (partial ? partial.slice(-LL_PARTIAL_MAX) : '') + LL_SEP + String(rawText || '');
    } else if (root) {
      // Extract via DOM walking (Monaco virtualization handled inside D.extractCodeBlock)
      const md = D.toMarkdown(contentOf(root), { selectors: S });
      if (md && md.trim()) {
        text = md.trim();
        log('Extracted response via DOM walk | length', text.length);
      } else {
        text = String(rawText || '').trim();
      }
    } else {
      text = String(rawText || '').trim();
    }

    // 'length-limit' is a first-class status: we want Forge to see it even
    // if no text was scraped (in which case the reload proceeds without a
    // thinking tail).
    const status = captureStatus === 'length-limit'
      ? 'length-limit'
      : (text ? captureStatus : 'failed');
    const detail = text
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
        requestId: requestId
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

  function injectPrompt(msg, sendResponse) {
    if (pending) {
      sendResponse({ ok: false, error: 'A capture is already in progress on this tab.' });
      return;
    }

    const composer = findComposer();
    if (!composer) {
      setPhase(Phase.FAILED, 'Composer not found');
      sendResponse({ ok: false, error: 'Could not find the chat input on ' + host });
      return;
    }

    const roots = assistantRoots();
    const baselineRoots = roots.length;
    const baselineText = baselineRoots ? textOf(roots[baselineRoots - 1]) : '';

    stopIdlePolling();
    setPhase(Phase.SENDING, 'Injecting prompt');
    D.typeInto(composer, msg.prompt);

    setTimeout(() => {
      const send = findSendButton();
      if (send) { send.el.click(); log('Send clicked via', send.via); }
      else { warn('No send button; falling back to Enter.'); D.pressEnter(composer); }

      setTimeout(() => {
                // The page may swap the input box when the route changes (for example when a
        // project page turns into a new chat). The element we typed into is then
        // detached and still holds our text, so check the box that is on screen now.
        const liveComposer = composer.isConnected ? composer : findComposer();
        const remaining = liveComposer
          ? (liveComposer.value || liveComposer.textContent || '').trim()
          : '';
        if (remaining.length > 0) {
          setPhase(Phase.FAILED, 'Composer did not clear after send');
          sendResponse({
            ok: false,
            error: 'Typed the prompt but the composer did not clear. Verify in the chat tab whether it sent.'
          });
          startIdlePolling();
          return;
        }

                pending = {
          requestId: msg.requestId || null,
          baselineRoots: baselineRoots,
          baselineText: baselineText,
          startedAt: Date.now(),
          // DeepSeek chunking state. Ignored by providers without a
          // continueButton selector, but declared explicitly here so the
          // shape of `pending` is documented in one place.
          awaitingContinue: false,
          lastContinueClickAt: 0,
          continueClicks: 0
        };
        setPhase(Phase.AWAITING, 'Waiting for first token');
        startWatcher();
        sendResponse({ ok: true, usedButton: !!send, via: send ? send.via : 'enter' });
      }, 1500);
    }, 300);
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

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;

    if (msg.action === 'WAKE_UP') {
      // This message receipt itself wakes the tab from suspension.
      // Force a re-evaluation of the DOM state.
      if (pending) {
        try { tick(); } catch (e) { }
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.action === 'INJECT_PROMPT') {
      injectPrompt(msg, sendResponse);
      return true; // async
    }

    if (msg.action === 'PROBE_DOM') {
      let rep;
      try { rep = buildProbe(); }
      catch (e) { sendResponse({ ok: false, error: e.message }); return; }
      sendResponse({ ok: true, report: rep });
      return;
    }

        if (msg.action === 'CANCEL_CAPTURE') {
      stopWatcher();
      const rid = pending ? pending.requestId : null;
      pending = null;
      setPhase(Phase.IDLE, '');
      try {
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

    if (msg.action === 'NEW_CHAT') {
      startNewChat().then(sendResponse, (e) => sendResponse({ ok: false, error: e.message }));
      return true; // async
    }

    if (msg.action === 'GET_PHASE') {
      sendResponse({ ok: true, phase: session.phase, reason: session.reason });
      return;
    }
  });

    startIdlePolling();
  log('Ready. Phase:', session.phase);
})();