'use strict';
const $ = (id) => document.getElementById(id);
const fmtMs = (n) => n >= 1000 ? (n / 1000).toFixed(2) + ' s' : Math.round(n) + ' ms';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

let SNAP = null, port = null, logFilter = 'all';
const UI = { smooth: 0.35, window: 120, focus: 'all', sound: true };
const charts = new Map();
const shown = new Map();

// ---------- audio: only fires on events you can see in the log ----------
let actx = null;
function beep(kind) {
  if (!UI.sound) return;
  try {
    actx = actx || new AudioContext();
    if (actx.state === 'suspended') actx.resume();
    const t = actx.currentTime;
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(kind === 'bad' ? 320 : 660, t);
    o.frequency.exponentialRampToValueAtTime(kind === 'bad' ? 180 : 880, t + 0.16);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(g).connect(actx.destination);
    o.start(t); o.stop(t + 0.26);
  } catch (e) { }
}
let seenEvents = new Set();
function alertOnNewEvents(events) {
  for (const e of events) {
    const key = e.t + '|' + e.kind + '|' + e.detail;
    if (seenEvents.has(key)) continue;
    seenEvents.add(key);
    if (seenEvents.size > 600) seenEvents = new Set([...seenEvents].slice(-300));
    if (/FROZEN|DISCARDED|detached|unreachable/.test(e.detail)) beep('bad');
  }
}

// ---------- transport ----------
function connect() {
  port = chrome.runtime.connect({ name: 'prometheus-diag' });
  port.onMessage.addListener((raw) => {
    let m; try { m = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return; }
    if (m.action === 'DIAG_SNAPSHOT') { SNAP = m; alertOnNewEvents(m.events || []); render(); }
  });
  port.onDisconnect.addListener(() => { port = null; setTimeout(connect, 900); });
  ask('DIAG_GET');
}
function ask(action, extra) {
  if (!port) return;
  try { port.postMessage(JSON.stringify(Object.assign({ action }, extra || {}))); } catch (e) { }
}
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 1900);
}

// ---------- sparkline ----------
class Spark {
  constructor(canvas, color, unit) {
    this.c = canvas; this.ctx = canvas.getContext('2d');
    this.color = color; this.unit = unit; this.vals = []; this.disp = []; this.expect = 0;
    this.resize();
  }
  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.c.clientWidth || 260, h = this.c.clientHeight || 74;
    if (this.c.width !== Math.round(w * dpr) || this.c.height !== Math.round(h * dpr)) {
      this.c.width = Math.round(w * dpr); this.c.height = Math.round(h * dpr);
    }
    this.w = w; this.h = h; this.dpr = dpr;
  }
  set(vals, expect) {
    this.vals = vals.slice(-UI.window);
    this.expect = expect || 0;
    while (this.disp.length < this.vals.length) this.disp.push(this.vals[this.disp.length]);
    this.disp.length = this.vals.length;
  }
  draw() {
    this.resize();
    const g = this.ctx, w = this.w, h = this.h;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const pad = 4, ih = h - pad * 2;
    const n = this.vals.length;
    const peak = Math.max(this.expect * 1.6, ...this.vals, 1);
    for (let i = 0; i < n; i++) this.disp[i] += (this.vals[i] - this.disp[i]) * (1 - UI.smooth);

    g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 1;
    for (let i = 1; i < 4; i++) { const y = pad + ih * i / 4; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }

    if (this.expect > 0) {
      const y = pad + ih - (this.expect / peak) * ih;
      g.strokeStyle = 'rgba(255,176,32,.55)'; g.setLineDash([4, 4]); g.lineWidth = 1;
      g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.setLineDash([]);
    }
    if (n < 2) {
      g.fillStyle = 'rgba(154,146,176,.6)'; g.font = '11px ui-sans-serif,system-ui';
      g.fillText('collecting samples…', 8, h / 2 + 4);
      return;
    }
    const X = (i) => (i / (n - 1)) * w;
    const Y = (v) => pad + ih - (clamp(v, 0, peak) / peak) * ih;

    const grad = g.createLinearGradient(0, pad, 0, h);
    grad.addColorStop(0, this.color + '55'); grad.addColorStop(1, this.color + '00');
    g.beginPath(); g.moveTo(0, h);
    for (let i = 0; i < n; i++) g.lineTo(X(i), Y(this.disp[i]));
    g.lineTo(w, h); g.closePath(); g.fillStyle = grad; g.fill();

    g.beginPath();
    for (let i = 0; i < n; i++) { const x = X(i), y = Y(this.disp[i]); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.strokeStyle = this.color; g.lineWidth = 1.9; g.lineJoin = 'round';
    g.shadowColor = this.color; g.shadowBlur = 8; g.stroke(); g.shadowBlur = 0;

    const lx = X(n - 1), ly = Y(this.disp[n - 1]);
    g.beginPath(); g.arc(lx, ly, 3.1, 0, Math.PI * 2); g.fillStyle = this.color; g.fill();
    g.fillStyle = 'rgba(246,239,230,.75)'; g.font = '10px ui-monospace,monospace';
    g.fillText(Math.round(peak) + this.unit, 4, 11);
  }
}
function loop() {
  for (const s of charts.values()) s.draw();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
window.addEventListener('resize', () => { for (const s of charts.values()) s.resize(); });

// ---------- rendering ----------
function chip(el, cls, text) { el.className = 'chip ' + cls; el.querySelector('span').textContent = text; }

function verdictFor(t) {
  const p = t.probe;
  if (!p) return { cls: 'warn', title: 'Probe not reporting yet', body: 'The content script has not sent a sample. If the tab was just opened, give it a second; if it stays silent the page is frozen or the extension needs a reload.' };
  const throttled = p.timer.p95 > Math.max(900, p.cfg.probeMs * 2);
  const workerGood = p.workerOk && p.worker.n > 2 && p.worker.avg < Math.max(1200, p.cfg.tickMs * 3);
  const extGood = t.rtt.n === undefined ? (t.rtt.v.length > 0) : t.rtt.v.length > 0;
  if (p.frozen || t.discarded) return { cls: 'bad', title: 'Chrome froze or discarded this tab', body: 'The document was suspended. Keep lifecycle active and block discard are the counters for this; harden the tab and it resumes.' };
  if (throttled && (workerGood || extGood)) return { cls: 'good', title: 'Page timers are throttled — capture is still driven', body: 'Chrome clamped the page\u2019s own setInterval, which is exactly what broke the old design. The worker clock and the service-worker tick are unthrottled and continue to advance the capture state machine.' };
  if (throttled) return { cls: 'bad', title: 'Throttled with no live driver', body: 'Page timers are clamped and neither the worker clock nor the extension tick is advancing. Enable the worker clock, harden the tab, and check that the capture tick is running.' };
  if (p.visibility === 'hidden') return { cls: 'good', title: 'Hidden and unthrottled', body: 'The tab is in the background but its timers still run on schedule. Anti-throttle flags plus lifecycle hardening are working.' };
  return { cls: 'good', title: 'Foreground and healthy', body: 'The tab is visible and timers are on schedule. Hide it or hover another tab to watch the throttling counters react.' };
}

function metric(label, value, sub, cls) {
  const d = document.createElement('div'); d.className = 'm ' + (cls || '');
  const l = document.createElement('label'); l.textContent = label;
  const b = document.createElement('b'); b.textContent = value;
  const s = document.createElement('small'); s.textContent = sub || '';
  d.append(l, b, s); return d;
}
function badge(text, cls) { const s = document.createElement('span'); s.className = 'b ' + (cls || ''); s.textContent = text; return s; }

function render() {
  if (!SNAP) return;
  const d = SNAP.driver;
  chip($('chipBridge'), d.ws === 'open' ? 'ok' : 'bad', 'bridge ' + d.ws);
  chip($('chipDriver'), d.tickTimer ? 'ok' : 'warn', d.tickTimer ? 'ticking ' + d.capturing.length : 'idle');
  chip($('chipTabs'), SNAP.tabs.length ? 'ok' : 'warn', SNAP.tabs.length + ' AI tab' + (SNAP.tabs.length === 1 ? '' : 's'));
  chip($('chipUptime'), 'ok', 'sw ' + fmtMs(d.uptimeMs));

  const sel = $('cFocusTab');
  const want = ['all'].concat(SNAP.tabs.map(t => String(t.tabId)));
  if (sel.options.length !== want.length || [...sel.options].some((o, i) => o.value !== want[i])) {
    const keep = UI.focus;
    sel.textContent = '';
    const o = document.createElement('option'); o.value = 'all'; o.textContent = 'All AI tabs'; sel.appendChild(o);
    for (const t of SNAP.tabs) { const x = document.createElement('option'); x.value = String(t.tabId); x.textContent = t.provider + ' · tab ' + t.tabId; sel.appendChild(x); }
    sel.value = want.includes(keep) ? keep : 'all'; UI.focus = sel.value;
  }

  const list = UI.focus === 'all' ? SNAP.tabs : SNAP.tabs.filter(t => String(t.tabId) === UI.focus);
  $('empty').style.display = SNAP.tabs.length ? 'none' : '';
  $('cards').style.display = list.length ? '' : 'none';

  const worst = list.find(t => t.probe && (t.probe.frozen || t.discarded)) ||
    list.find(t => t.probe && t.probe.timer.p95 > Math.max(900, t.probe.cfg.probeMs * 2)) || list[0];
  const v = worst ? verdictFor(worst) : { cls: 'warn', title: 'Waiting for the first AI tab', body: 'Open a provider below. The probe attaches automatically and starts measuring what Chrome does to the tab.' };
  $('verdict').className = 'verdict ' + (v.cls === 'good' ? 'good' : v.cls === 'bad' ? 'bad' : '');
  $('verdictTitle').textContent = v.title;
  $('verdictBody').textContent = v.body;
  const bars = $('verdictBars'); bars.textContent = '';
  const add = (k, val) => { const s = document.createElement('span'); s.className = 'vbar'; s.innerHTML = k + ' <b></b>'; s.querySelector('b').textContent = val; bars.appendChild(s); };
  add('tick rate', SNAP.config.tickMs + ' ms');
  add('worker clock', SNAP.config.workerTicker ? 'on' : 'off');
  add('audio keep-awake', SNAP.config.audioKeepAwake ? 'on' : 'off');
  add('focus emulation', SNAP.config.focusEmulation ? 'on' : 'off');
  add('lifecycle', SNAP.config.keepActive ? 'active' : 'default');
  add('discard block', SNAP.config.blockDiscard ? 'on' : 'off');

  const host = $('cards');
  const live = new Set(list.map(t => t.tabId));
  for (const el of [...host.children]) if (!live.has(Number(el.dataset.tab))) { el.remove(); for (const k of [...charts.keys()]) if (k.startsWith(el.dataset.tab + ':')) charts.delete(k); }

  for (const t of list) {
    let card = host.querySelector('[data-tab="' + t.tabId + '"]');
    if (!card) {
      card = document.createElement('article'); card.className = 'card'; card.dataset.tab = t.tabId;
      card.innerHTML =
        '<div class="chead"><span class="pdot"></span><div class="ctitle"><b></b><span></span></div><div class="badges"></div><div class="cactions">' +
        '<button data-a="harden">Harden</button><button data-a="reattach">Re-attach</button><button data-a="focus">Show tab</button><button data-a="reset">Reset</button><button data-a="close">Close</button>' +
        '</div></div><div class="metrics"></div><div class="charts">' +
        '<div class="chart"><h4>Page timer interval <em class="e1">—</em></h4><canvas class="k1"></canvas></div>' +
        '<div class="chart"><h4>Extension tick round-trip <em class="e2">—</em></h4><canvas class="k2"></canvas></div>' +
        '<div class="chart"><h4>Worker clock interval <em class="e3">—</em></h4><canvas class="k3"></canvas></div>' +
        '</div><div class="cverdict"></div>';
      host.appendChild(card);
      card.querySelectorAll('button[data-a]').forEach(b => b.addEventListener('click', () => {
        const a = b.dataset.a;
        if (a === 'harden') { ask('DIAG_HARDEN', { tabId: t.tabId }); toast('Hardening tab ' + t.tabId); }
        if (a === 'reattach') { ask('DIAG_REATTACH', { tabId: t.tabId }); toast('Re-attaching debugger'); }
        if (a === 'focus') ask('DIAG_FOCUS_TAB', { tabId: t.tabId, windowId: t.windowId });
        if (a === 'reset') { ask('DIAG_RESET', { tabId: t.tabId }); toast('Statistics reset'); }
        if (a === 'close') { if (confirm('Close AI tab ' + t.tabId + '?')) ask('DIAG_CLOSE_TAB', { tabId: t.tabId }); }
      }));
      charts.set(t.tabId + ':1', new Spark(card.querySelector('.k1'), '#ff6b2c', 'ms'));
      charts.set(t.tabId + ':2', new Spark(card.querySelector('.k2'), '#22d3ee', 'ms'));
      charts.set(t.tabId + ':3', new Spark(card.querySelector('.k3'), '#a3e635', 'ms'));
    }
    card.querySelector('.pdot').className = 'pdot' + (t.provider === 'DeepSeek' ? ' ds' : '');
    card.querySelector('.ctitle b').textContent = t.provider + ' · tab ' + t.tabId;
    card.querySelector('.ctitle span').textContent = t.url;

    const bd = card.querySelector('.badges'); bd.textContent = '';
    const p = t.probe;
    bd.appendChild(badge(p ? p.visibility : 'no probe', p && p.visibility === 'visible' ? 'ok' : 'warn'));
    bd.appendChild(badge(p && p.hasFocus ? 'focused' : 'blurred', p && p.hasFocus ? 'ok' : ''));
    bd.appendChild(badge('win ' + t.windowState, t.windowState === 'minimized' ? 'warn' : ''));
    if (t.discarded) bd.appendChild(badge('discarded', 'bad'));
    if (p && p.frozen) bd.appendChild(badge('frozen', 'bad'));
    if (t.audible) bd.appendChild(badge('audible', 'info'));
    bd.appendChild(badge(t.cdp.attached ? 'cdp on' : 'cdp off', t.cdp.attached ? 'ok' : 'bad'));
    bd.appendChild(badge(t.capturing ? 'capturing' : 'idle', t.capturing ? 'info' : ''));
    bd.appendChild(badge(t.autoDiscardable ? 'discardable' : 'pinned', t.autoDiscardable ? 'warn' : 'ok'));

    const m = card.querySelector('.metrics'); m.textContent = '';
    if (p) {
      const latePct = p.timer.n ? Math.round(p.timer.late / p.timer.n * 100) : 0;
      m.appendChild(metric('Timer p95', fmtMs(p.timer.p95), 'target ' + p.cfg.probeMs + ' ms', p.timer.p95 > p.cfg.probeMs * 2 ? 'bad' : 'good'));
      m.appendChild(metric('Worst gap', fmtMs(p.timer.max), latePct + '% late', p.timer.max > 5000 ? 'bad' : p.timer.max > 1500 ? 'warn' : 'good'));
      m.appendChild(metric('Worker clock', p.workerOk ? fmtMs(p.worker.avg || 0) : 'off', p.workerOk ? p.worker.n + ' beats' : (p.workerErr || 'disabled'), p.workerOk ? 'good' : 'warn'));
      m.appendChild(metric('Ext tick RTT', t.rtt.v.length ? fmtMs(t.rtt.avg) : '—', t.rtt.v.length ? 'max ' + fmtMs(t.rtt.max) : 'no capture yet', 'info'));
      m.appendChild(metric('rAF', p.fps + ' fps', p.fps === 0 ? 'rendering suspended' : 'painting', p.fps === 0 ? 'warn' : 'good'));
      m.appendChild(metric('setTimeout(0)', fmtMs(p.zero.avg || 0), 'main-thread delay', (p.zero.avg || 0) > 250 ? 'warn' : 'good'));
      m.appendChild(metric('Channel RTT', fmtMs(p.channel.avg || 0), 'postMessage path', 'info'));
      m.appendChild(metric('Reply chars', String(t.capture.lastTextLen || 0), t.capture.lastProgressAt ? 'last ' + fmtMs(Date.now() - t.capture.lastProgressAt) + ' ago' : 'no stream yet', t.capture.pending ? 'info' : ''));
      m.appendChild(metric('Audio', p.audioState, p.audioState === 'running' ? 'throttle exempt' : 'not playing', p.audioState === 'running' ? 'good' : ''));
      m.appendChild(metric('Hook', p.hookPresent ? 'present' : 'missing', p.hookPresent ? 'tick reachable' : 'rebuild bundle', p.hookPresent ? 'good' : 'bad'));

      charts.get(t.tabId + ':1').set(p.timer.v, p.cfg.probeMs);
      charts.get(t.tabId + ':2').set(t.rtt.v, SNAP.config.tickMs);
      charts.get(t.tabId + ':3').set(p.worker.v, p.cfg.tickMs);
      card.querySelector('.e1').textContent = fmtMs(p.timer.last || 0);
      card.querySelector('.e2').textContent = t.rtt.v.length ? fmtMs(t.rtt.last) : '—';
      card.querySelector('.e3').textContent = p.workerOk ? fmtMs(p.worker.last || 0) : 'off';
      const cv = verdictFor(t);
      card.querySelector('.cverdict').innerHTML = '<b></b> ';
      card.querySelector('.cverdict b').textContent = cv.title + '.';
      card.querySelector('.cverdict').append(document.createTextNode(' ' + cv.body));
      if (t.cdp.lastError) card.querySelector('.cverdict').append(document.createTextNode(' CDP: ' + t.cdp.lastError));
    } else {
      m.appendChild(metric('Probe', 'silent', 'waiting for first report', 'warn'));
    }
  }

  const log = $('log');
  const evs = (SNAP.events || []).filter(e => logFilter === 'all' || e.kind === logFilter).slice(-90).reverse();
  log.textContent = '';
  if (!evs.length) { const p = document.createElement('div'); p.className = 'logempty'; p.textContent = 'No events in this filter yet.'; log.appendChild(p); }
  for (const e of evs) {
    const row = document.createElement('div'); row.className = 'le ' + e.kind;
    const tm = document.createElement('time'); tm.textContent = new Date(e.t).toLocaleTimeString([], { hour12: false });
    const k = document.createElement('span'); k.className = 'k'; k.textContent = e.kind;
    const dd = document.createElement('span'); dd.className = 'd'; dd.textContent = (e.tabId ? '[' + e.tabId + '] ' : '') + e.detail;
    row.append(tm, k, dd); log.appendChild(row);
  }
}

// ---------- controls ----------
function bindRange(id, out, key, fmt, apply) {
  const el = $(id);
  el.addEventListener('input', () => {
    const v = Number(el.value);
    $(out).textContent = fmt(v);
    if (apply) apply(v); else ask('DIAG_SET', { config: { [key]: v } });
  });
}
bindRange('cProbe', 'vProbe', 'probeMs', v => v + ' ms');
bindRange('cTick', 'vTick', 'tickMs', v => v + ' ms');
bindRange('cHarden', 'vHarden', 'hardenSec', v => v + ' s');
bindRange('cSmooth', 'vSmooth', null, v => v.toFixed(2), v => { UI.smooth = v; });
bindRange('cWindow', 'vWindow', null, v => String(v), v => { UI.window = v; });
$('cFocusTab').addEventListener('change', e => { UI.focus = e.target.value; render(); });

function bindSwitch(id, key) {
  $(id).addEventListener('change', e => ask('DIAG_SET', { config: { [key]: e.target.checked } }));
}
bindSwitch('cWorker', 'workerTicker');
bindSwitch('cAudio', 'audioKeepAwake');
bindSwitch('cFocus', 'focusEmulation');
bindSwitch('cActive', 'keepActive');
bindSwitch('cDiscard', 'blockDiscard');
bindSwitch('cRunning', 'running');

let cfgSynced = false;
function syncControls() {
  if (!SNAP || cfgSynced) return;
  const c = SNAP.config;
  $('cProbe').value = c.probeMs; $('vProbe').textContent = c.probeMs + ' ms';
  $('cTick').value = c.tickMs; $('vTick').textContent = c.tickMs + ' ms';
  $('cHarden').value = c.hardenSec; $('vHarden').textContent = c.hardenSec + ' s';
  $('cWorker').checked = c.workerTicker; $('cAudio').checked = c.audioKeepAwake;
  $('cFocus').checked = c.focusEmulation; $('cActive').checked = c.keepActive;
  $('cDiscard').checked = c.blockDiscard; $('cRunning').checked = c.running;
  cfgSynced = true;
}
setInterval(syncControls, 400);

$('btnHardenAll').addEventListener('click', () => { ask('DIAG_HARDEN', {}); toast('Hardening every AI tab'); });
$('btnReset').addEventListener('click', () => { ask('DIAG_RESET', {}); toast('Statistics reset'); });
$('btnClearLog').addEventListener('click', () => { ask('DIAG_RESET', {}); seenEvents.clear(); toast('Event log cleared'); });
$('btnSound').addEventListener('click', () => {
  UI.sound = !UI.sound;
  $('soundIcon').textContent = UI.sound ? '🔊' : '🔇';
  $('soundLabel').textContent = UI.sound ? 'Sound on' : 'Muted';
  if (UI.sound) beep('ok');
});
$('btnExport').addEventListener('click', () => {
  if (!SNAP) return;
  const blob = new Blob([JSON.stringify(SNAP, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'prometheus-throttle-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Snapshot exported');
});
$('btnCopy').addEventListener('click', async () => {
  if (!SNAP) return;
  const lines = ['Prometheus throttle report · ' + new Date().toLocaleString(),
    'Bridge: ' + SNAP.driver.ws + ' · ticking: ' + SNAP.driver.tickTimer + ' · service worker up ' + fmtMs(SNAP.driver.uptimeMs), ''];
  for (const t of SNAP.tabs) {
    const p = t.probe;
    lines.push(t.provider + ' tab ' + t.tabId + ' — ' + t.url);
    lines.push('  visibility=' + (p ? p.visibility : '?') + ' focus=' + (p ? p.hasFocus : '?') + ' window=' + t.windowState +
      ' frozen=' + (p ? p.frozen : '?') + ' discarded=' + t.discarded + ' audible=' + t.audible);
    lines.push('  cdp attached=' + t.cdp.attached + ' focus=' + t.cdp.focus + ' lifecycle=' + t.cdp.lifecycle + (t.cdp.lastError ? ' err=' + t.cdp.lastError : ''));
    if (p) {
      lines.push('  page timer avg=' + p.timer.avg + 'ms p95=' + p.timer.p95 + 'ms max=' + p.timer.max + 'ms late=' + p.timer.late + '/' + p.timer.n + ' (target ' + p.cfg.probeMs + 'ms)');
      lines.push('  worker clock ok=' + p.workerOk + ' avg=' + p.worker.avg + 'ms beats=' + p.worker.n + (p.workerErr ? ' err=' + p.workerErr : ''));
      lines.push('  rAF=' + p.fps + 'fps setTimeout0=' + p.zero.avg + 'ms channel=' + p.channel.avg + 'ms audio=' + p.audioState);
    }
    lines.push('  extension tick rtt avg=' + t.rtt.avg + 'ms max=' + t.rtt.max + 'ms samples=' + t.rtt.v.length);
    lines.push('  verdict: ' + verdictFor(t).title, '');
  }
  lines.push('Recent events:');
  for (const e of (SNAP.events || []).slice(-25)) lines.push('  ' + new Date(e.t).toLocaleTimeString() + ' [' + (e.tabId || '-') + '] ' + e.kind + ': ' + e.detail);
  try { await navigator.clipboard.writeText(lines.join('\n')); toast('Report copied'); }
  catch (e) { toast('Clipboard blocked — use Export JSON'); }
});
document.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => {
  ask('DIAG_OPEN_PROVIDER', { url: b.dataset.open }); toast('Opening ' + b.textContent.replace('Open ', ''));
}));
$('logFilters').addEventListener('click', e => {
  const b = e.target.closest('.lf'); if (!b) return;
  logFilter = b.dataset.f;
  document.querySelectorAll('.lf').forEach(x => x.classList.toggle('active', x === b));
  render();
});
document.addEventListener('keydown', e => {
  if (e.target.matches('input,select,textarea')) return;
  if (e.key === 'h') { ask('DIAG_HARDEN', {}); toast('Hardening every AI tab'); }
  if (e.key === 'e') $('btnExport').click();
  if (e.key === ' ') { e.preventDefault(); $('cRunning').checked = !$('cRunning').checked; ask('DIAG_SET', { config: { running: $('cRunning').checked } }); }
});

connect();