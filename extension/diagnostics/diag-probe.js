// Prometheus throttle probe. Measures what Chrome actually does to this tab and
// installs unthrottled tick drivers that keep the capture state machine alive.
(() => {
  if (globalThis.__promDiagProbe) return;
  globalThis.__promDiagProbe = true;

  const CFG = {
    probeMs: 500,
    tickMs: 400,
    workerTicker: true,
    audioKeepAwake: false,
    running: true
  };

  const WIN = 180;
  const series = () => ({ v: [], n: 0, last: 0, min: Infinity, max: 0, sum: 0, late: 0 });
  const S = {
    timer: series(), worker: series(), rtt: series(), zero: series(), channel: series()
  };
  const push = (s, x, lateAt) => {
    if (!Number.isFinite(x)) return;
    s.v.push(x); if (s.v.length > WIN) s.v.shift();
    s.n++; s.last = x; s.sum += x;
    if (x < s.min) s.min = x;
    if (x > s.max) s.max = x;
    if (lateAt && x > lateAt) s.late++;
  };
  const stat = (s) => {
    if (!s.v.length) return { n: s.n, last: 0, avg: 0, p95: 0, max: 0, late: s.late, v: [] };
    const sorted = [...s.v].sort((a, b) => a - b);
    return {
      n: s.n, last: Math.round(s.last), avg: Math.round(s.sum / s.n),
      p95: Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]),
      max: Math.round(s.max), late: s.late, v: s.v.map(x => Math.round(x))
    };
  };

  const events = [];
  const note = (kind, detail) => {
    events.push({ t: Date.now(), kind, detail: String(detail || '') });
    if (events.length > 60) events.shift();
  };

  let frozen = false, frames = 0, fps = 0, lastFpsAt = performance.now();
  let timerHandle = null, lastTimerAt = 0;
  let worker = null, workerOk = false, workerErr = '', lastWorkerAt = 0;
  let audioCtx = null, audioNode = null, audioGain = null;
  const startedAt = Date.now();

  // ---- page timer drift -------------------------------------------------
  function startTimer() {
    if (timerHandle) clearInterval(timerHandle);
    lastTimerAt = performance.now();
    timerHandle = setInterval(() => {
      const now = performance.now();
      push(S.timer, now - lastTimerAt, CFG.probeMs * 1.8);
      lastTimerAt = now;
    }, CFG.probeMs);
  }

  // ---- rAF (expected to stop when hidden; proves rendering suspension) ---
  (function rafLoop() {
    frames++;
    const now = performance.now();
    if (now - lastFpsAt >= 1000) {
      fps = Math.round(frames * 1000 / (now - lastFpsAt));
      frames = 0; lastFpsAt = now;
    }
    requestAnimationFrame(rafLoop);
  })();

  // ---- setTimeout(0) latency + MessageChannel round trip ----------------
  const mc = new MessageChannel();
  let chanSent = 0;
  mc.port1.onmessage = () => { if (chanSent) push(S.channel, performance.now() - chanSent); };
  mc.port1.start();
  setInterval(() => {
    const t0 = performance.now();
    setTimeout(() => push(S.zero, performance.now() - t0), 0);
    chanSent = performance.now();
    try { mc.port2.postMessage(0); } catch (e) { }
  }, 1500);

  // ---- worker ticker (unthrottled clock) --------------------------------
  function stopWorker() {
    if (worker) { try { worker.postMessage({ type: 'stop' }); worker.terminate(); } catch (e) { } }
    worker = null; workerOk = false;
  }
  function startWorker() {
    stopWorker();
    if (!CFG.workerTicker) { workerErr = 'disabled'; return; }
    const url = chrome.runtime.getURL('diagnostics/diag-worker.js');
    try {
      worker = new Worker(url);
    } catch (e) {
      try {
        const src = "let t=null,s=0;onmessage=e=>{const m=e.data||{};if(m.type==='start'){clearInterval(t);t=setInterval(()=>{s++;postMessage({seq:s,t:Date.now()})},Math.max(60,m.ms||400))}else if(m.type==='stop'){clearInterval(t);t=null}}";
        worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      } catch (e2) { workerErr = 'CSP blocked worker'; note('worker', workerErr); return; }
    }
    worker.onmessage = () => {
      const now = performance.now();
      if (lastWorkerAt) push(S.worker, now - lastWorkerAt, CFG.tickMs * 2.2);
      lastWorkerAt = now;
      workerOk = true;
      if (CFG.running && globalThis.__prometheusTick) {
        try { globalThis.__prometheusTick(); } catch (e) { }
      }
    };
    worker.onerror = (e) => { workerOk = false; workerErr = String(e.message || 'worker error'); note('worker', workerErr); };
    lastWorkerAt = 0;
    worker.postMessage({ type: 'start', ms: CFG.tickMs });
    note('worker', 'started @' + CFG.tickMs + 'ms');
  }

  // ---- audio keep-awake (Chrome exempts audible tabs from throttling) ----
  function stopAudio() {
    try { if (audioNode) audioNode.stop(); } catch (e) { }
    try { if (audioCtx) audioCtx.close(); } catch (e) { }
    audioNode = audioCtx = audioGain = null;
  }
  async function startAudio() {
    stopAudio();
    if (!CFG.audioKeepAwake) return;
    try {
      audioCtx = new AudioContext();
      audioNode = audioCtx.createOscillator();
      audioGain = audioCtx.createGain();
      audioNode.frequency.value = 19000;      // near-inaudible, still counts as audible
      audioGain.gain.value = 0.02;
      audioNode.connect(audioGain).connect(audioCtx.destination);
      audioNode.start();
      await audioCtx.resume();
      note('audio', 'keep-awake ' + audioCtx.state);
    } catch (e) { note('audio', 'failed: ' + e.message); }
  }

  // ---- lifecycle signals -------------------------------------------------
  document.addEventListener('visibilitychange', () => note('visibility', document.visibilityState));
  document.addEventListener('freeze', () => { frozen = true; note('lifecycle', 'FROZEN by Chrome'); });
  document.addEventListener('resume', () => { frozen = false; note('lifecycle', 'resumed'); });
  window.addEventListener('focus', () => note('focus', 'focused'));
  window.addEventListener('blur', () => note('focus', 'blurred'));
  window.addEventListener('pagehide', () => note('lifecycle', 'pagehide'));

  function snapshot() {
    return {
      url: location.href,
      visibility: document.visibilityState,
      hasFocus: document.hasFocus(),
      hidden: document.hidden,
      frozen,
      wasDiscarded: !!document.wasDiscarded,
      uptimeMs: Date.now() - startedAt,
      fps,
      workerOk, workerErr,
      audioState: audioCtx ? audioCtx.state : 'off',
      hookPresent: typeof globalThis.__prometheusTick === 'function',
      timer: stat(S.timer), worker: stat(S.worker),
      zero: stat(S.zero), channel: stat(S.channel), rtt: stat(S.rtt),
      events: events.slice(-24),
      cfg: Object.assign({}, CFG)
    };
  }

  let reporting = null;
  function startReporting() {
    if (reporting) clearInterval(reporting);
    reporting = setInterval(() => {
      try { chrome.runtime.sendMessage({ action: 'DIAG_REPORT', payload: snapshot() }); } catch (e) { }
    }, 900);
  }

  function apply(cfg) {
    const restartTimer = cfg.probeMs && cfg.probeMs !== CFG.probeMs;
    const restartWorker = (cfg.tickMs && cfg.tickMs !== CFG.tickMs) ||
      (typeof cfg.workerTicker === 'boolean' && cfg.workerTicker !== CFG.workerTicker);
    const audioChanged = typeof cfg.audioKeepAwake === 'boolean' && cfg.audioKeepAwake !== CFG.audioKeepAwake;
    Object.assign(CFG, cfg || {});
    if (restartTimer) startTimer();
    if (restartWorker) startWorker();
    if (audioChanged) startAudio();
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.action !== 'string') return;
    if (msg.action === 'DIAG_CONFIG') { apply(msg.config || {}); sendResponse({ ok: true, cfg: CFG }); return; }
    if (msg.action === 'DIAG_PING') { sendResponse({ ok: true, t0: msg.t0, now: Date.now() }); return; }
    if (msg.action === 'DIAG_RESET') {
      for (const k of Object.keys(S)) S[k] = series();
      events.length = 0; note('probe', 'statistics reset');
      sendResponse({ ok: true }); return;
    }
    if (msg.action === 'DIAG_SNAPSHOT_REQ') { sendResponse({ ok: true, payload: snapshot() }); return; }
  });

  startTimer();
  startWorker();
  startAudio();
  startReporting();
  note('probe', 'attached');
  try { chrome.runtime.sendMessage({ action: 'DIAG_REPORT', payload: snapshot() }); } catch (e) { }
})();