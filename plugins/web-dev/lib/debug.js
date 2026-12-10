// plugins/web-dev/lib/debug.js
'use strict';
// Phase 3 debugger: auto-trap, auto-capture, auto-resume. A pause is never interactive:
// we grab a bounded "crime-scene report" (reason, frames + source, locals, page snapshot,
// console/network tail), resume within ~1 s, and push the report into the next tool result.
// The extension's 5 s pause watchdog is the backstop if anything here hangs.
const state = require('./state');
const layout = require('./layout');

const AUTOTRAP = process.env.WEBDEV_AUTOTRAP !== '0';
const REPORT_MAX = 20;           // bounded buffer per tab
const FRAMES = 3;                // frames with source context
const LOCAL_FRAMES = 2;          // frames whose locals we dump
const VARS_MAX = 12;
const DEDUPE_MS = 2000;          // repeats within this window collapse into a count
const FLOOD_MAX = 25, FLOOD_WINDOW_MS = 10000;
const CAPTURE_BUDGET_MS = 3500;  // stay well inside the 5 s core watchdog

const dbg = new Map();   // tabId -> d
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cut = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };

function create(tabId) {
  return {
    tabId, trap: 'none', breakpoints: new Map(), reports: [], seq: 0, delivered: 0,
    capture: null, lastCaptureEnd: 0, pauses: [], tripped: null, off: null
  };
}

async function untrip(svc, tabId, d) {
  if (!d.tripped) return;
  try { await svc.send(tabId, 'Debugger.setSkipAllPauses', { skip: false }, 3000); } catch (e) { }
  d.tripped = null; d.pauses = [];
}

async function armTrap(svc, tabId, d, stateName) {
  await svc.send(tabId, 'Debugger.setPauseOnExceptions', { state: stateName }, 5000);
  d.trap = stateName;
  if (stateName !== 'none') await untrip(svc, tabId, d);
}

async function ensure(svc, tabId) {
  tabId = Number(tabId);
  if (dbg.has(tabId)) return dbg.get(tabId);
  const d = create(tabId);
  d.off = svc.subscribe(tabId, (ev) => {   // throws when the tab is not attached: nothing is stored then
    if (ev.method === 'Debugger.paused') onPause(svc, tabId, d, ev.params || {});
  });
  dbg.set(tabId, d);
  try {
    await svc.send(tabId, 'Debugger.enable', {}, 5000);
    if (AUTOTRAP) await armTrap(svc, tabId, d, 'uncaught');
  } catch (e) {
    console.warn('[web-dev] debugger enable failed on tab ' + tabId + ':', e.message);
    try { d.off(); } catch (e2) { }
    dbg.delete(tabId);   // not usable: forget it so the next call retries instead of reporting enabled:true
  }
  return d;
}

function onPause(svc, tabId, d, p) {
  d.pauses.push(Date.now());
  d.pauses = d.pauses.filter((t) => Date.now() - t < FLOOD_WINDOW_MS);
  const frames = Array.isArray(p.callFrames) ? p.callFrames : [];
  const top = frames[0];
  const exc = p.reason === 'exception' ? cut((p.data && (p.data.description || p.data.value)) || 'exception', 600) : '';
  const sig = p.reason + '|' + exc.split('\n')[0] + '|' + (top ? (top.url + ':' + (((top.location && top.location.lineNumber) || 0) + 1)) : '');
  // Flood guard: a throw in a loop must not pause the page forever.
  if (d.pauses.length >= FLOOD_MAX && !d.tripped) {
    d.tripped = d.pauses.length + ' pauses in ' + (FLOOD_WINDOW_MS / 1000) + ' s — pauses skipped until you arm again (web_debug). Likely a throw in a loop.';
    state.note(tabId, 'debugger flood guard: ' + d.tripped);
    svc.send(tabId, 'Debugger.setSkipAllPauses', { skip: true }, 3000).catch(() => { });
  }
  // A repeat of a very recent signature just counts; resume at once.
  const dup = d.reports.find((r) => r.signature === sig && Date.now() - r.lastSeen < DEDUPE_MS);
  if (dup) {
    dup.count++; dup.lastSeen = Date.now();
    svc.send(tabId, 'Debugger.resume', {}, 3000).catch(() => { });
    return;
  }
  if (d.capture) { svc.send(tabId, 'Debugger.resume', {}, 3000).catch(() => { }); return; }
  d.capture = capture(svc, tabId, d, p, sig, exc)
    .catch((e) => { console.warn('[web-dev] debug capture failed:', e.message); })
    .then(() => { d.capture = null; d.lastCaptureEnd = Date.now(); });
}

async function capture(svc, tabId, d, p, sig, exc) {
  const start = Date.now();
  const frames = (p.callFrames || []).slice(0, FRAMES);
  const report = {
    seq: ++d.seq, t: Date.now(), reason: p.reason || 'other', count: 1, lastSeen: Date.now(),
    signature: sig, exception: exc || undefined, hitBreakpoints: p.hitBreakpoints || [],
    frames: [], locals: []
  };
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const loc = f.location || {};
    const entry = { fn: f.functionName || '(anonymous)', url: f.url || '', line: ((loc.lineNumber || 0) + 1) };
    if (Date.now() - start < CAPTURE_BUDGET_MS && loc.scriptId) {
      try {
        const src = await svc.send(tabId, 'Debugger.getScriptSource', { scriptId: loc.scriptId }, 1500);
        const lines = String(src.scriptSource || '').split('\n');
        const ln = loc.lineNumber || 0;
        entry.source = lines.slice(Math.max(0, ln - 1), ln + 2).map((t, j) => {
          const no = Math.max(0, ln - 1) + j + 1;
          return (no === entry.line ? '>' : ' ') + no + ' ' + cut(t.trim(), 160);
        });
      } catch (e) { }
    }
    report.frames.push(entry);
    if (i < LOCAL_FRAMES && Date.now() - start < CAPTURE_BUDGET_MS) {
      const vars = {};
      // local = function vars/params; block = let/const in loops & blocks; closure = captured
      // outer vars; catch = the bound error. Skip global/script/module (huge, noisy).
      const WANT = { local: 1, block: 1, closure: 1, catch: 1 };
      for (const sc of (f.scopeChain || [])) {
        if (!WANT[sc.type] || !sc.object || !sc.object.objectId) continue;
        if (Object.keys(vars).length >= VARS_MAX || Date.now() - start >= CAPTURE_BUDGET_MS) break;
        try {
          const r = await svc.send(tabId, 'Runtime.getProperties', { objectId: sc.object.objectId, ownProperties: true }, 1500);
          for (const pr of (r.result || [])) {
            if (Object.keys(vars).length >= VARS_MAX) break;
            const v = pr.value || {};
            vars[pr.name] = cut(v.value !== undefined ? (typeof v.value === 'string' ? v.value : JSON.stringify(v.value)) : (v.description || v.type || ''), 100);
          }
        } catch (e) { }
      }
      if (Object.keys(vars).length) report.locals.push({ frame: i, vars });
    }
  }
  // Always resume, even if everything above failed. The core watchdog is the last resort.
  try { await svc.send(tabId, 'Debugger.resume', {}, 3000); } catch (e) { }
  // Post-resume context: page snapshot + recent console errors / failed requests.
  try {
    const r = await svc.send(tabId, 'Runtime.evaluate', { expression: layout.buildSnapshotExpression(), returnByValue: true }, 3000);
    if (!r.exceptionDetails && r.result) report.snapshot = r.result.value;
  } catch (e) { }
  const st = state.get(tabId);
  if (st) {
    report.consoleTail = st.con.filter((e) => e.level === 'error').slice(-3).map((e) => cut(e.text, 160) + (e.loc ? ' @' + e.loc : ''));
    report.failedRequests = st.net.filter((e) => e.failed || (e.status != null && e.status >= 400)).slice(-3).map((e) => e.method + ' ' + (e.status == null ? 'FAILED' : e.status) + ' ' + e.url);
  }
  d.reports.push(report);
  if (d.reports.length > REPORT_MAX) d.reports.shift();
  state.note(tabId, 'debugger: ' + (report.exception ? report.exception.split('\n')[0] : 'paused (' + report.reason + ')') + ' — report #' + report.seq + ' captured, page resumed');
}

// Wait for any in-flight capture, then a short grace so the exception's console event lands.
async function digest(svc, tabId) {
  tabId = Number(tabId);
  const d = dbg.get(tabId);
  if (!d) return {};
  const end = Date.now() + 3000;
  while (d.capture && Date.now() < end) await sleep(60);
  if (d.lastCaptureEnd && Date.now() - d.lastCaptureEnd < 400) await sleep(250);
  const fresh = d.reports.filter((r) => r.seq > d.delivered);
  if (!fresh.length) return {};
  const take = fresh.slice(0, 2);
  d.delivered = take[take.length - 1].seq;
  const out = { debugReports: take };
  if (fresh.length > take.length) out.debugMore = fresh.length - take.length;
  return out;
}

async function wait(svc, tabId, ms) {
  tabId = Number(tabId);
  const d = dbg.get(tabId);
  if (!d) return { reports: [], timedOut: true };
  const end = Date.now() + ms;
  for (;;) {
    const fresh = d.reports.filter((r) => r.seq > d.delivered);
    if (fresh.length) {
      const take = fresh.slice(0, 3);
      d.delivered = take[take.length - 1].seq;
      return { reports: take, more: Math.max(0, fresh.length - take.length) };
    }
    if (Date.now() >= end) return { reports: [], timedOut: true };
    await sleep(150);
  }
}

function status(tabId) {
  const d = dbg.get(Number(tabId));
  if (!d) return { enabled: false };
  return {
    enabled: true, trap: d.trap, tripped: d.tripped || undefined,
    breakpoints: [...d.breakpoints.values()],
    pending: d.reports.filter((r) => r.seq > d.delivered).length
  };
}

async function armBreakpoint(svc, tabId, d, bp) {
  const url = String((bp && bp.url) || '');
  const line = Number(bp && bp.line);
  if (!url || !Number.isInteger(line) || line < 1) throw new Error('Each breakpoint needs url and line (1-based).');
  const r = await svc.send(tabId, 'Debugger.setBreakpointByUrl', { url, lineNumber: line - 1 }, 5000);
  const entry = { id: r.breakpointId, url, line, locations: (r.locations || []).map((l) => ({ line: ((l.lineNumber || 0) + 1) })) };
  d.breakpoints.set(r.breakpointId, entry);
  await untrip(svc, tabId, d);
  return entry;
}

async function clear(svc, tabId, d, id) {
  const ids = id ? [id] : [...d.breakpoints.keys()];
  let removed = 0;
  for (const bid of ids) {
    try { await svc.send(tabId, 'Debugger.removeBreakpoint', { breakpointId: bid }, 3000); removed++; } catch (e) { }
    d.breakpoints.delete(bid);
  }
  if (!id) { try { await armTrap(svc, tabId, d, 'none'); } catch (e) { } }
  return removed;
}

async function resume(svc, tabId) {
  try { await svc.send(tabId, 'Debugger.resume', {}, 3000); return true; } catch (e) { return false; }
}

function drop(tabId) {
  const d = dbg.get(Number(tabId));
  if (!d) return;
  if (d.off) { try { d.off(); } catch (e) { } }
  dbg.delete(Number(tabId));
}

module.exports = { ensure, digest, wait, status, armTrap, armBreakpoint, clear, resume, drop };