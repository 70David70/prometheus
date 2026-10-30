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
  const FAST_SETTLE_MS = 3000;  // LLMs pause for 2-3s before code blocks; 800ms causes premature truncation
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
    FAILED: 'failed'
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
    failed: 'unavailable'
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

  function assistantRoots() {
    return D.collectVisible(S.assistantRoot);
  }

  function contentOf(root) {
    if (!root) return null;
    const hit = D.firstVisible(S.assistantContent, root);
    return hit ? hit.el : root;
  }

  function textOf(root) {
    const c = contentOf(root);
    return c ? (c.innerText || '') : '';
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
    if (!text || !text.trim()) return false;

    // 1. Triple backticks must be balanced (no half-finished code blocks)
    const fences = (text.match(/```/g) || []).length;
    if (fences % 2 !== 0) return false;

    // 2. Inline backticks must be balanced (e.g., `catsay` vs `catsay)
    // Count inline backticks in PROSE only. Code inside fences legitimately contains
    // lone backticks (regex literals, template strings).
    const prose = text.replace(/```[\s\S]*?```/g, '');
    if (((prose.match(/`/g) || []).length) % 2 !== 0) return false;

    // 3. Trailing Structural Headers (AI paused right after writing a header)
    const lines = text.trim().split('\n');
    let lastLine = '';
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i].trim();
      if (l) { lastLine = l.toUpperCase(); break; }
    }

    const structuralHeaders = ['FILES:', 'COMMANDS:', 'FIND/REPLACE:', 'PATCHES:', 'MACHINE BLOCK:', 'VERIFICATION:'];
    for (const h of structuralHeaders) {
      if (lastLine.startsWith(h) || lastLine.endsWith(h) || lastLine === h) {
        return false;
      }
    }

    // 4. THE GOLDEN RULE: The Prometheus Contract
    // The prompt strictly requires a MACHINE BLOCK or VERIFICATION section at the end.
    // If the text doesn't contain these, the AI is still generating the middle sections.
    // This prevents the watcher from completing when the AI pauses between text paragraphs and code blocks.
    const upperText = text.toUpperCase();
    // A bare ```json fence is not enough (a package.json file block would satisfy it).
    // Accept the header, or a last fence that is json and carries a "status" key.
    const closeIdx = text.lastIndexOf('```');
    const openIdx = closeIdx > 0 ? text.lastIndexOf('```', closeIdx - 1) : -1;
    const lastBlock = openIdx >= 0 ? text.slice(openIdx, closeIdx + 3) : '';
    const looksLikeMachineBlock = /^```json/i.test(lastBlock) && /"status"\s*:/.test(lastBlock);
    const hasMachineBlock = upperText.includes('MACHINE BLOCK:') || looksLikeMachineBlock;
    const hasVerification = upperText.includes('VERIFICATION:');

    if (!hasMachineBlock && !hasVerification) return false;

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

    function tick() {
    if (!pending) { stopWatcher(); return; }

    const roots = assistantRoots();
    const root = roots.length ? roots[roots.length - 1] : null;

    // --- QWEN ERROR AUTO-RETRY ---
    if (root) {
      const errorHit = D.firstVisible(S.errorCard, root);
      if (errorHit && errorHit.el) {
        const retryHit = D.firstVisible(S.retryButton, errorHit.el);
        if (retryHit && !D.isDisabled(retryHit.el)) {
          log('Detected Qwen connection error. Auto-clicking Regenerate...');
          retryHit.el.click();
          // Reset baseline so we wait for the NEW response
          pending.baselineText = '';
          pending.startedAt = Date.now();
          lastText = '';
          lastChange = Date.now();
          setPhase(Phase.AWAITING, 'Auto-retrying after Qwen error...');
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
      lastText = text;
      lastChange = Date.now();
      setPhase(Phase.STREAMING, 'Receiving response');
      return;
    }

    const stableFor = Date.now() - lastChange;
    const marker = completionMarker(root);
    const haveNewContent = !!text && text !== pending.baselineText;
    const pastMinimum = elapsed > MIN_TURN_MS;

    const structurallyComplete = isStructurallyComplete(text);

    // Strong path: completion marker present, nothing generating, text settled, structurally sound.
    if (marker && !sig.any && haveNewContent && pastMinimum && stableFor >= FAST_SETTLE_MS && structurallyComplete) {
      return finish('complete', '', text, 'marker:' + marker);
    }

    // Weak path: no completion marker available, so require a longer quiet window + structural soundness.
    if (!sig.any && haveNewContent && pastMinimum && stableFor >= SETTLE_MS && structurallyComplete) {
      return finish('complete', '', text, 'stability:' + stableFor + 'ms');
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
          textLen: text.length,
          signals: sig.any ? sig.reason : 'none',
          tail: text.slice(-120)
        }));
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

    if (root) {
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

    const status = text ? captureStatus : 'failed';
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

    setPhase(status === 'complete' ? Phase.COMPLETE : Phase.FAILED, detail);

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
          startedAt: Date.now()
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

    if (msg.action === 'GET_PHASE') {
      sendResponse({ ok: true, phase: session.phase, reason: session.reason });
      return;
    }
  });

    startIdlePolling();
  log('Ready. Phase:', session.phase);
})();