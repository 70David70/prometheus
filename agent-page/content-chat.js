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