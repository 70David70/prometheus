//extension/background.js
// Prometheus Chrome driver: WS relay, tab management, CDP trusted input,
// unthrottled capture ticks, and a full throttle-diagnostics subsystem.
const AI_HOSTS = ['chat.qwen.ai'];   // DeepSeek disabled: no hardening, no capture, no automation
const isAiUrl = (u) => { try { const h = new URL(u).hostname; return AI_HOSTS.some(x => h === x || h.endsWith('.' + x)); } catch (e) { return false; } };
const hostOf = (u) => { try { return new URL(u).hostname; } catch (e) { return ''; } };
const providerOf = (u) => { const h = hostOf(u); return h.includes('deepseek') ? 'DeepSeek' : h.includes('qwen') ? 'Qwen' : h || 'AI'; };
const pendingTabAttach = new Map();  // tabId -> agentId, cleared when content script attaches
// Capture-loss detection. Never uses the URL: an in-page navigation keeps the
// content script alive and keeps answering ticks, so it cannot trigger this.
const inflight = new Map();   // tabId -> { requestId, since }
const suspect = new Map();    // tabId -> when the page first stopped confirming
const LOST_GRACE_MS = 3000;

const SW_START = Date.now();
let ws = null;
const send = (m) => { if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(m)); } catch (e) { } } };

// ---------------- diagnostics state ----------------
const DEFAULT_CFG = {
    probeMs: 500, tickMs: 400, workerTicker: true, audioKeepAwake: false,
    focusEmulation: true, keepActive: true, blockDiscard: true,
    hardenSec: 15, running: true
};
let CFG = Object.assign({}, DEFAULT_CFG);
chrome.storage.local.get('diagCfg').then(r => { if (r && r.diagCfg) CFG = Object.assign(CFG, r.diagCfg); }).catch(() => { });

const diag = new Map();   // tabId -> { probe, rtt:[], cdp, capture, events:[] }
const globalEvents = [];
const diagPorts = new Set();
const pendingPing = new Map();

function logEvent(tabId, kind, detail) {
    const e = { t: Date.now(), tabId: tabId || null, kind, detail: String(detail || '') };
    globalEvents.push(e); if (globalEvents.length > 300) globalEvents.shift();
    if (tabId && diag.has(tabId)) {
        const d = diag.get(tabId);
        d.events.push(e); if (d.events.length > 60) d.events.shift();
    }
}
function ensureDiag(tabId) {
    if (!diag.has(tabId)) diag.set(tabId, {
        probe: null, rtt: [], cdp: { attached: false, focus: false, lifecycle: '', lastError: '' },
        capture: { pending: false, lastProgressAt: 0, lastTextLen: 0, phase: '' }, events: []
    });
    return diag.get(tabId);
}
function pushRtt(tabId, ms) {
    const d = ensureDiag(tabId);
    d.rtt.push(ms); if (d.rtt.length > 180) d.rtt.shift();
}
function rttStat(a) {
    if (!a.length) return { avg: 0, max: 0, last: 0, v: [] };
    const sorted = [...a].sort((x, y) => x - y);
    return {
        avg: Math.round(a.reduce((s, x) => s + x, 0) / a.length),
        max: Math.round(sorted[sorted.length - 1]),
        last: Math.round(a[a.length - 1]),
        p95: Math.round(sorted[Math.floor(sorted.length * 0.95)]),
        v: a.map(x => Math.round(x))
    };
}

// ---------------- capture driver ----------------
const capturing = new Set();
let tickTimer = null, hardenTimer = null;

function markSuspect(tabId) {
    // Keep the FIRST timestamp: a reload that re-injects quickly must not
    // reset the clock by switching from 'unreachable' to 'pending:false'.
    if (!suspect.has(tabId)) suspect.set(tabId, Date.now());
}
function checkLost(tabId) {
    const held = inflight.get(tabId);
    if (!held) { suspect.delete(tabId); return; }
    const since = suspect.get(tabId);
    if (!since || Date.now() - since < LOST_GRACE_MS) return;
    inflight.delete(tabId);
    suspect.delete(tabId);
    capturing.delete(tabId);
    ensureDiag(tabId).capture.pending = false;
    logEvent(tabId, 'capture', 'lost: the AI page stopped confirming the capture for ' + LOST_GRACE_MS + 'ms');
    send({
        action: 'RESPONSE_SCRAPED', tabId,
        requestId: held.requestId,
        text: '', source: '', captureStatus: 'failed',
        captureReason: 'The AI page was reloaded or navigated away before the reply finished.',
        captureHow: 'capture-lost'
    });
}

function startTickLoop() {
    if (tickTimer) return;
    tickTimer = setInterval(() => {
        if (!capturing.size) { clearInterval(tickTimer); tickTimer = null; return; }
        for (const tabId of [...capturing]) {
            const t0 = Date.now();
            try {
                chrome.tabs.sendMessage(tabId, { action: 'PROMETHEUS_TICK' }, (res) => {
                    const held = inflight.get(tabId);
                    if (chrome.runtime.lastError) {
                        if (held) markSuspect(tabId);
                        logEvent(tabId, 'tick', 'unreachable: ' + chrome.runtime.lastError.message);
                        checkLost(tabId);
                        return;
                    }
                    pushRtt(tabId, Date.now() - t0);
                    const d = ensureDiag(tabId);
                    d.capture.pending = !!(res && res.pending);
                    if (res && res.pending === true) suspect.delete(tabId);
                    else if (held) markSuspect(tabId);
                    // Keep ticking while we still hold the requestId, otherwise
                    // the grace period could never elapse.
                    if (res && res.pending === false && !held) capturing.delete(tabId);
                    checkLost(tabId);
                });
            } catch (e) { logEvent(tabId, 'tick', e.message); }
        }
    }, Math.max(150, CFG.tickMs));
}
function restartTickLoop() { if (tickTimer) { clearInterval(tickTimer); tickTimer = null; } if (capturing.size) startTickLoop(); }
function startHardenLoop() {
    if (hardenTimer) clearInterval(hardenTimer);
    hardenTimer = setInterval(async () => {
        for (const tabId of [...capturing]) { try { await hardenTab(tabId, true); } catch (e) { } }
        if (!capturing.size) {
            const tabs = await chrome.tabs.query({}).catch(() => []);
            for (const t of tabs.filter(t => isAiUrl(t.url))) { try { await hardenTab(t.id, true); } catch (e) { } }
        }
    }, Math.max(5, CFG.hardenSec) * 1000);
}

// ---------------- CDP ----------------
const attached = new Set();
chrome.debugger.onDetach.addListener((src, reason) => {
    attached.delete(src.tabId);
    const d = ensureDiag(src.tabId);
    d.cdp.attached = false; d.cdp.lastError = 'detached: ' + (reason || 'unknown');
    logEvent(src.tabId, 'cdp', 'detached (' + (reason || 'unknown') + ')');
});
async function ensureAttached(tabId) {
    const d = ensureDiag(tabId);
    if (attached.has(tabId)) { d.cdp.attached = true; return true; }
    try {
        await chrome.debugger.attach({ tabId }, '1.3');
        attached.add(tabId); d.cdp.attached = true; d.cdp.lastError = '';
        logEvent(tabId, 'cdp', 'attached');
        return true;
    } catch (e) {
        d.cdp.attached = false; d.cdp.lastError = e.message;
        return false;
    }
}
const cdp = (tabId, method, params) => chrome.debugger.sendCommand({ tabId }, method, params);

async function hardenTab(tabId, quiet) {
    const d = ensureDiag(tabId);
    if (CFG.blockDiscard) {
        try { await chrome.tabs.update(tabId, { autoDiscardable: false }); } catch (e) { }
    }
    if (!(await ensureAttached(tabId))) return d.cdp;
    if (CFG.focusEmulation) {
        try { await cdp(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true }); d.cdp.focus = true; }
        catch (e) { d.cdp.focus = false; d.cdp.lastError = e.message; }
    } else {
        try { await cdp(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: false }); d.cdp.focus = false; } catch (e) { }
    }
    if (CFG.keepActive) {
        try { await cdp(tabId, 'Page.enable'); } catch (e) { }
        try { await cdp(tabId, 'Page.setWebLifecycleState', { state: 'active' }); d.cdp.lifecycle = 'active'; }
        catch (e) { d.cdp.lifecycle = 'error'; d.cdp.lastError = e.message; }
    }
    if (!quiet) logEvent(tabId, 'harden', 'focus=' + d.cdp.focus + ' lifecycle=' + d.cdp.lifecycle);
    return d.cdp;
}

async function ensureOffscreen() {
    try {
        if (await chrome.offscreen.hasDocument()) return;
        await chrome.offscreen.createDocument({ url: 'offscreen/offscreen.html', reasons: ['BLOBS'], justification: 'Write the prompt for a trusted paste.' });
    } catch (e) { }
}
async function writeClipboard(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { }
    try { await ensureOffscreen(); const r = await chrome.runtime.sendMessage({ target: 'offscreen', action: 'writeClipboard', text }); return !!(r && r.ok); }
    catch (e) { return false; }
}
async function readClipboard() {
    try { await ensureOffscreen(); const r = await chrome.runtime.sendMessage({ target: 'offscreen', action: 'readClipboard' }); return (r && r.ok) ? { ok: true, text: r.text } : { ok: false, error: (r && r.error) || 'clipboard read failed' }; }
    catch (e) { return { ok: false, error: e.message }; }
}
async function trustedInput(tabId, op) {
    if (!(await ensureAttached(tabId))) return { ok: false, error: 'attach failed' };
    try {
        if (op.op === 'click') {
            await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: op.x, y: op.y, button: 'left', clickCount: 1 });
            await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: op.x, y: op.y, button: 'left', clickCount: 1 });
            return { ok: true };
        }
        if (op.op === 'move') {
            const x = Number(op.x), y = Number(op.y);
            if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 10000 || y > 10000) return { ok: false, error: 'bad coordinates' };
            await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
            return { ok: true };
        }
        if (op.op === 'type') { await cdp(tabId, 'Input.insertText', { text: op.text }); return { ok: true }; }
        if (op.op === 'key') {
            const k = op.key === 'Enter' ? { key: 'Enter', code: 'Enter', vk: 13 } : { key: op.key, code: op.key, vk: 0 };
            await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk });
            await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk });
            return { ok: true };
        }
        if (op.op === 'paste') {
            if (!(await writeClipboard(op.text))) return { ok: false, error: 'clipboard write failed' };
            await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 2 });
            await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 2 });
            return { ok: true };
        }
        return { ok: false, error: 'unknown op' };
    } catch (e) { return { ok: false, error: e.message }; }
}

// ---------------- model switch (CDP-driven, unthrottled) ----------------
const bgSleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function evalInTab(tabId, expression) {
  const r = await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', { expression, returnByValue: true });
  if (r && r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || 'page eval failed');
  return r && r.result ? r.result.value : undefined;
}
const visPick = (sel) => `Array.from(document.querySelectorAll(${JSON.stringify(sel)})).find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;})`;
async function selectModelViaCdp(tabId, model, sel) {
  if (!(await ensureAttached(tabId))) return { ok: false, error: 'Could not attach to the AI tab. Close DevTools on that tab and try again.' };
  const want = String(model || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!want) return { ok: false, error: 'No model was named.' };
  const readCur = `(()=>{const e=${visPick(sel.triggerText)};return e?e.textContent.replace(/\\s+/g,' ').trim():'';})()`;
  const cur = await evalInTab(tabId, readCur);
  if (String(cur || '').toLowerCase() === want) return { ok: true, model: cur, unchanged: true };
  const opened = await evalInTab(tabId, `(()=>{const t=${visPick(sel.trigger)};if(t)t.click();return !!t;})()`);
  if (!opened) return { ok: false, error: 'The model selector was not found on the page.' };
  await bgSleep(400);
  const readNames = `(()=>Array.from(document.querySelectorAll(${JSON.stringify(sel.option)})).map(o=>{const n=o.querySelector(${JSON.stringify(sel.optionName)});return n?n.textContent.replace(/\\s+/g,' ').trim():'';}))()`;
  let names = (await evalInTab(tabId, readNames)) || [];
  let idx = names.findIndex((n) => String(n).toLowerCase() === want);
  if (idx < 0 && sel.more) {
    await evalInTab(tabId, `(()=>{const m=${visPick(sel.more)};if(m){m.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));m.click();}return !!m;})()`);
    await bgSleep(500);
    names = (await evalInTab(tabId, readNames)) || [];
    idx = names.findIndex((n) => String(n).toLowerCase() === want);
  }
  if (idx < 0) return { ok: false, error: 'The AI page has no model called "' + model + '".' };
  await evalInTab(tabId, `(()=>{const o=Array.from(document.querySelectorAll(${JSON.stringify(sel.option)}))[${idx}];if(o)o.click();return !!o;})()`);
  await bgSleep(400);
  const now = await evalInTab(tabId, readCur);
  if (String(now || '').toLowerCase() !== want) return { ok: false, error: 'The AI page did not switch to "' + model + '".' };
  return { ok: true, model: now };
}

// ---------------- config propagation ----------------
async function pushConfigToProbes() {
    const tabs = await chrome.tabs.query({}).catch(() => []);
    for (const t of tabs.filter(t => isAiUrl(t.url))) {
        try {
            chrome.tabs.sendMessage(t.id, {
                action: 'DIAG_CONFIG',
                config: { probeMs: CFG.probeMs, tickMs: CFG.tickMs, workerTicker: CFG.workerTicker, audioKeepAwake: CFG.audioKeepAwake, running: CFG.running }
            }, () => void chrome.runtime.lastError);
        } catch (e) { }
    }
}
async function setConfig(patch) {
    const before = Object.assign({}, CFG);
    CFG = Object.assign(CFG, patch || {});
    await chrome.storage.local.set({ diagCfg: CFG }).catch(() => { });
    if (before.tickMs !== CFG.tickMs) restartTickLoop();
    if (before.hardenSec !== CFG.hardenSec) startHardenLoop();
    await pushConfigToProbes();
    logEvent(null, 'config', Object.keys(patch || {}).map(k => k + '=' + CFG[k]).join(' '));
    broadcast();
}

// ---------------- snapshot for the dashboard ----------------
async function buildSnapshot() {
    const tabs = await chrome.tabs.query({}).catch(() => []);
    const wins = await chrome.windows.getAll({}).catch(() => []);
    const winById = new Map(wins.map(w => [w.id, w]));
    const ai = tabs.filter(t => isAiUrl(t.url));
    const out = [];
    for (const t of ai) {
        const d = ensureDiag(t.id);
        const w = winById.get(t.windowId);
        out.push({
            tabId: t.id, url: t.url, title: t.title || providerOf(t.url), provider: providerOf(t.url),
            active: !!t.active, discarded: !!t.discarded, audible: !!t.audible,
            autoDiscardable: t.autoDiscardable !== false,
            windowId: t.windowId, windowFocused: !!(w && w.focused), windowState: w ? w.state : 'unknown',
            capturing: capturing.has(t.id),
            cdp: Object.assign({}, d.cdp, { attached: attached.has(t.id) }),
            capture: d.capture,
            rtt: rttStat(d.rtt),
            probe: d.probe,
            events: d.events.slice(-14)
        });
    }
    return {
        action: 'DIAG_SNAPSHOT', ts: Date.now(), config: CFG,
        driver: {
            capturing: [...capturing], tickTimer: !!tickTimer, hardenTimer: !!hardenTimer,
            ws: ws && ws.readyState === 1 ? 'open' : 'closed', uptimeMs: Date.now() - SW_START,
            attached: [...attached]
        },
        tabs: out, events: globalEvents.slice(-120)
    };
}
function broadcast() {
    if (!diagPorts.size) return;
    buildSnapshot().then(snap => {
        const msg = JSON.stringify(snap);
        for (const p of [...diagPorts]) { try { p.postMessage(msg); } catch (e) { diagPorts.delete(p); } }
    }).catch(() => { });
}
setInterval(broadcast, 700);

chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'prometheus-diag') return;
    diagPorts.add(port);
    port.onDisconnect.addListener(() => diagPorts.delete(port));
    port.onMessage.addListener(async (raw) => {
        let m; try { m = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return; }
        if (m.action === 'DIAG_GET') { try { port.postMessage(JSON.stringify(await buildSnapshot())); } catch (e) { } }
        else if (m.action === 'DIAG_SET') await setConfig(m.config || {});
        else if (m.action === 'DIAG_HARDEN') {
            const ids = m.tabId ? [m.tabId] : (await chrome.tabs.query({})).filter(t => isAiUrl(t.url)).map(t => t.id);
            for (const id of ids) await hardenTab(id, false);
            broadcast();
        }
        else if (m.action === 'DIAG_RESET') {
            const ids = m.tabId ? [m.tabId] : [...diag.keys()];
            for (const id of ids) {
                const d = ensureDiag(id); d.rtt = []; d.events = [];
                try { chrome.tabs.sendMessage(id, { action: 'DIAG_RESET' }, () => void chrome.runtime.lastError); } catch (e) { }
            }
            if (!m.tabId) globalEvents.length = 0;
            logEvent(m.tabId || null, 'reset', 'statistics cleared');
            broadcast();
        }
        else if (m.action === 'DIAG_FOCUS_TAB') { try { await chrome.tabs.update(m.tabId, { active: true }); await chrome.windows.update(m.windowId, { focused: true }); } catch (e) { } }
        else if (m.action === 'DIAG_CLOSE_TAB') { try { await chrome.tabs.remove(m.tabId); } catch (e) { } }
        else if (m.action === 'DIAG_OPEN_PROVIDER') {
            const tab = await chrome.tabs.create({ url: m.url, active: false });
            logEvent(tab.id, 'tab', 'opened ' + providerOf(m.url));
            setTimeout(() => hardenTab(tab.id, false), 2500);
            broadcast();
        }
        else if (m.action === 'DIAG_REATTACH') {
            try { await chrome.debugger.detach({ tabId: m.tabId }); } catch (e) { }
            attached.delete(m.tabId);
            await hardenTab(m.tabId, false);
            broadcast();
        }
    });
    buildSnapshot().then(s => { try { port.postMessage(JSON.stringify(s)); } catch (e) { } });
});

// ---------------- bridge socket ----------------
function connect() {
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    ws = new WebSocket('ws://127.0.0.1:4321/agent-ws');
    ws.onopen = async () => {
        logEvent(null, 'bridge', 'WebSocket connected');
        try {
            const tabs = await chrome.tabs.query({});
            const ai = tabs.filter(t => isAiUrl(t.url));
            for (const t of ai) { await hardenTab(t.id, true); }
            send({ action: 'EXT_HELLO', tabs: ai.map(t => ({ tabId: t.id, url: t.url })) });
            await cdpHello();
            await pushConfigToProbes();
        } catch (e) { }
    };
    ws.onclose = () => { ws = null; logEvent(null, 'bridge', 'socket closed; retrying'); setTimeout(connect, 2000); };
    ws.onerror = () => { };
    ws.onmessage = async (ev) => {
        let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (msg.action === 'WS_HELLO') return;
        if (typeof msg.action === 'string' && msg.action.indexOf('CDP_') === 0) { handleCdp(msg); return; }

        if (msg.action === 'OPEN_TAB') {
            try {
                const tabs = await chrome.tabs.query({});
                const want = hostOf(msg.url);
                const existing = tabs.find(t => isAiUrl(t.url) && hostOf(t.url) === want);
                const tab = existing || await chrome.tabs.create({ url: msg.url, active: false });
                await hardenTab(tab.id, false);
                await pushConfigToProbes();
                send({ action: 'TAB_OPENED', agentId: msg.agentId, tabId: tab.id, url: existing ? existing.url : msg.url });
                // Wait for content script to attach before allowing DOCK_SETUP
                pendingTabAttach.set(tab.id, msg.agentId);
            } catch (e) { send({ action: 'TAB_OPEN_FAILED', agentId: msg.agentId, error: e.message }); }
            return;
        }
        if (msg.action === 'CLOSE_TAB') { capturing.delete(msg.tabId); inflight.delete(msg.tabId); suspect.delete(msg.tabId); try { await chrome.tabs.remove(msg.tabId); } catch (e) { } return; }

        if (msg.action === 'NAVIGATE_TAB') {
            const tabId = Number(msg.tabId);
            const reply = (ok, extra) => send(Object.assign({ action: 'CMD_RESULT', ok, requestId: msg.requestId, tabId }, extra));
            try {
                const u = new URL(String(msg.url));
                if (u.protocol !== 'https:' || !isAiUrl(u.href)) return reply(false, { error: 'Refused: not an AI chat page.' });
                const tab = await chrome.tabs.get(tabId);
                if (!isAiUrl(tab.url)) return reply(false, { error: 'That tab is not an AI chat page.' });
                if (inflight.has(tabId)) return reply(false, { error: 'A reply is still being captured on that tab.' });
                if ((tab.url || '') === u.href) return reply(true, { finalUrl: tab.url });   // already there: no reload
                const loaded = waitTabComplete(tabId, 30000);   // listen BEFORE navigating
                await chrome.tabs.update(tabId, { url: u.href });
                return reply(true, { finalUrl: await loaded });
            } catch (e) { return reply(false, { error: e && e.message ? e.message : 'Could not open the chat.' }); }
        }

        if (msg.action === 'SELECT_MODEL') {
      const tabId = msg.tabId || await firstAiTab();
      const done = (res) => send(Object.assign({ action: 'CMD_RESULT', tabId, requestId: msg.requestId }, res));
      if (!tabId) return done({ ok: false, error: 'No AI tab open' });
      if (!msg.select) return done({ ok: false, error: 'This provider cannot switch models.' });
      try { done(await selectModelViaCdp(tabId, msg.model, msg.select)); }
      catch (e) { done({ ok: false, error: e && e.message ? e.message : 'Model switch failed' }); }
      return;
    }
    const cmd = ['INJECT_PROMPT', 'CANCEL_CAPTURE', 'NEW_CHAT', 'SESSION_PROBE', 'DOCK_SETUP'];
        if (cmd.includes(msg.action)) {
            const tabId = msg.tabId || await firstAiTab();
            if (!tabId) { send({ action: 'CMD_RESULT', ok: false, error: 'No AI tab open', requestId: msg.requestId }); return; }
            await hardenTab(tabId, true);
            if (msg.action === 'CANCEL_CAPTURE') { inflight.delete(tabId); suspect.delete(tabId); }   // a cancelled capture must not later be reported as lost
            if (msg.action === 'INJECT_PROMPT') {
                capturing.add(tabId); ensureDiag(tabId).capture.pending = true;
                inflight.set(tabId, { requestId: msg.requestId || null, since: Date.now() });
                suspect.delete(tabId);
                startTickLoop(); startHardenLoop();
                logEvent(tabId, 'capture', 'prompt dispatched');
            }
            chrome.tabs.sendMessage(tabId, msg, (res) => {
                const failed = chrome.runtime.lastError || (res && res.ok === false);
                if (failed && msg.action === 'INJECT_PROMPT') {
                    // No capture was ever started, so stop watching for one.
                    inflight.delete(tabId); suspect.delete(tabId); capturing.delete(tabId);
                }
                if (chrome.runtime.lastError) { send({ action: 'CMD_RESULT', ok: false, error: chrome.runtime.lastError.message, requestId: msg.requestId, tabId }); return; }
                send(Object.assign({ action: 'CMD_RESULT', tabId, requestId: msg.requestId }, res || { ok: true }));
            });
        }
    };
}
// Resolves with the tab's final URL once it finishes loading (or after ms, whichever comes first).
function waitTabComplete(tabId, ms) {
    return new Promise((resolve) => {
        let done = false;
        const finish = async () => {
            if (done) return;
            done = true;
            chrome.tabs.onUpdated.removeListener(listener);
            clearTimeout(timer);
            try { const t = await chrome.tabs.get(tabId); resolve(t.url || ''); } catch (e) { resolve(''); }
        };
        const listener = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
        const timer = setTimeout(finish, ms);
        chrome.tabs.onUpdated.addListener(listener);
    });
}
async function firstAiTab() { const tabs = await chrome.tabs.query({}); const t = tabs.find(t => isAiUrl(t.url)); return t ? t.id : null; }

// ---------------- content-script traffic ----------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.action !== 'string') return;

    if (msg.action === 'DIAG_REPORT' && sender.tab) {
        const d = ensureDiag(sender.tab.id);
        const prev = d.probe;
        d.probe = msg.payload;
        if (prev && prev.visibility !== msg.payload.visibility) logEvent(sender.tab.id, 'visibility', msg.payload.visibility);
        if (!prev || prev.frozen !== msg.payload.frozen) { if (msg.payload.frozen) logEvent(sender.tab.id, 'lifecycle', 'tab FROZEN'); }
        sendResponse({ ok: true });
        return;
    }
    if (msg.action === 'TRUSTED_INPUT' && sender.tab) { trustedInput(sender.tab.id, msg).then(sendResponse); return true; }
    if (msg.action === 'READ_CLIPBOARD') { readClipboard().then(sendResponse); return true; }

    if (sender.tab) {
  const d = ensureDiag(sender.tab.id);
  if (msg.action === 'RESPONSE_PROGRESS') { d.capture.lastProgressAt = Date.now(); d.capture.lastTextLen = (msg.text || '').length; }
  if (msg.action === 'RESPONSE_SCRAPED') {
    capturing.delete(sender.tab.id);
    inflight.delete(sender.tab.id);
    suspect.delete(sender.tab.id);
    d.capture.pending = false;
    logEvent(sender.tab.id, 'capture', 'finished: ' + msg.captureStatus + ' (' + (msg.text || '').length + ' chars)');
  }
  if (msg.action === 'SESSION_STATE_CHANGED') d.capture.phase = msg.phase || '';
  // Mark tab as attached when content script sends its first message
  if (pendingTabAttach.has(sender.tab.id)) {
    pendingTabAttach.delete(sender.tab.id);
    logEvent(sender.tab.id, 'content', 'script attached');
  }
  send(Object.assign({ tabId: sender.tab.id }, msg));
}
    sendResponse({ ok: true });
    return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
    attached.delete(tabId); capturing.delete(tabId); diag.delete(tabId);
    inflight.delete(tabId); suspect.delete(tabId);
    logEvent(tabId, 'tab', 'closed'); send({ action: 'TAB_CLOSED', tabId });
});
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.status === 'complete' && isAiUrl(tab.url)) {
        hardenTab(tabId, true).then(() => pushConfigToProbes());
        logEvent(tabId, 'tab', 'loaded');
    }
    if (typeof info.discarded === 'boolean') logEvent(tabId, 'lifecycle', 'discarded=' + info.discarded);
    if (typeof info.autoDiscardable === 'boolean') logEvent(tabId, 'lifecycle', 'autoDiscardable=' + info.autoDiscardable);
});

// ---------------- generic browser control (CDP_*) ----------------
// A CDP proxy for the server's browser-control service. It knows nothing about any plugin.
// Dev tabs NEVER get AI hardening (no focus emulation, no lifecycle forcing).
// Safety here is a second layer: the server enforces the same rules first.
const devSurfaces = new Set();   // tabs attached for plugins
const devOpened = new Set();     // tabs we opened (the only ones CDP_CLOSE may close)
const devQueues = new Map();     // tabId -> { events, dropped, timer }
const devPaused = new Map();     // tabId -> watchdog timer (a dev tab must never stay paused)
const DEV_PAUSE_MAX_MS = 5000;   // hard backstop: auto-resume any pause the plugin did not end
const devFetchPaused = new Map();   // tabId -> Map(requestId -> timer): a paused request must never hang the page
const DEV_FETCH_MAX_MS = 5000;   // hard backstop: auto-continue any Fetch pause the plugin did not end
const DEV_LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const DEV_BRIDGE_PORT = '4321';  // Forge itself must never become a surface
const DEV_BATCH_MS = 200, DEV_BATCH_MAX = 50, DEV_QUEUE_MAX = 400, DEV_EVENT_MAX_CHARS = 100000;
const DEV_DENY = /^(Storage|DOMStorage|IndexedDB|CacheStorage|Target|Browser|SystemInfo|IO|Security)\.|^Network\.\w*Cookie|^DOM\.setFileInputFiles$|^Page\.(getCookies|setDownloadBehavior|close|crash)$/;

function devUrlOk(raw) {
    try {
        const u = new URL(String(raw));
        return u.protocol === 'http:' && DEV_LOOPBACK.has(u.hostname) &&
            (u.port || '80') !== DEV_BRIDGE_PORT && !isAiUrl(u.href);
    } catch (e) { return false; }
}

function devFetchDone(tabId, requestId) {
    const m = devFetchPaused.get(tabId);
    if (!m || requestId == null) return;
    const t = m.get(requestId);
    if (t) { clearTimeout(t); m.delete(requestId); }
    if (!m.size) devFetchPaused.delete(tabId);
}
function devFetchClear(tabId) {
    const m = devFetchPaused.get(tabId);
    if (!m) return;
    for (const t of m.values()) clearTimeout(t);
    devFetchPaused.delete(tabId);
}
function devClear(tabId) {
    const q = devQueues.get(tabId);
    if (q && q.timer) clearTimeout(q.timer);
    devQueues.delete(tabId);
    const pt = devPaused.get(tabId);
    if (pt) { clearTimeout(pt); devPaused.delete(tabId); }
    devFetchClear(tabId);
}

function devFlush(tabId) {
    const q = devQueues.get(tabId);
    if (!q) return;
    if (q.timer) { clearTimeout(q.timer); q.timer = null; }
    if (!q.events.length && !q.dropped) return;
    const batch = q.events.splice(0, DEV_BATCH_MAX);
    if (q.dropped) { batch.unshift({ method: 'Prometheus.eventsDropped', params: { count: q.dropped } }); q.dropped = 0; }
    send({ action: 'CDP_EVENT', tabId, events: batch });
    if (q.events.length) q.timer = setTimeout(() => devFlush(tabId), DEV_BATCH_MS);
}

function devDropSurface(tabId, reason, detachDebugger) {
    if (!devSurfaces.delete(tabId)) return;
    devClear(tabId);
    attached.delete(tabId);
    if (detachDebugger) { chrome.debugger.detach({ tabId }).catch(() => { }); }
    logEvent(tabId, 'devsurface', 'closed: ' + reason);
    send({ action: 'CDP_SURFACE_CLOSED', tabId, reason });
}

chrome.debugger.onEvent.addListener((src, method, params) => {
    const tabId = src.tabId;
    if (!devSurfaces.has(tabId)) return;   // AI tabs and everything else: ignored

    // Pause watchdog (phase 3): a dev tab must never stay paused. Whatever armed the
    // pause (plugin, a debugger; statement, an exception trap) gets DEV_PAUSE_MAX_MS to
    // resume it; after that the extension resumes it itself. Keep the FIRST timer so a
    // second pause event cannot extend the hold.
    if (method === 'Debugger.paused') {
        if (!devPaused.has(tabId)) {
            devPaused.set(tabId, setTimeout(() => {
                devPaused.delete(tabId);
                chrome.debugger.sendCommand({ tabId }, 'Debugger.resume', {}).catch(() => { });
                logEvent(tabId, 'devsurface', 'pause watchdog: auto-resumed after ' + DEV_PAUSE_MAX_MS + 'ms');
            }, DEV_PAUSE_MAX_MS));
        }
    } else if (method === 'Debugger.resumed') {
        const pt = devPaused.get(tabId);
        if (pt) { clearTimeout(pt); devPaused.delete(tabId); }
    }
    // Fetch watchdog (phase 8): a paused request must never hang the page. Whatever armed
    // the pause gets DEV_FETCH_MAX_MS to fulfill/fail/continue it; after that the extension
    // continues it itself. Cleared when the plugin's Fetch command lands (see CDP_SEND).
    if (method === 'Fetch.requestPaused' && params && params.requestId) {
        let m = devFetchPaused.get(tabId);
        if (!m) { m = new Map(); devFetchPaused.set(tabId, m); }
        const rid = params.requestId;
        if (!m.has(rid)) {
            m.set(rid, setTimeout(() => {
                m.delete(rid);
                chrome.debugger.sendCommand({ tabId }, 'Fetch.continueRequest', { requestId: rid }).catch(() => { });
                logEvent(tabId, 'devsurface', 'fetch watchdog: auto-continued a request after ' + DEV_FETCH_MAX_MS + 'ms');
            }, DEV_FETCH_MAX_MS));
        }
    }
    // scriptParsed fires for EVERY script on enable and on every load: pure flood here.
    // Sources are fetched on demand with Debugger.getScriptSource, so drop it.
    if (method === 'Debugger.scriptParsed') return;

    // Leaving the allowed origins ends the session at once (the server checks too).
    if (method === 'Page.frameNavigated' && params && params.frame && !params.frame.parentId) {
        const u = params.frame.url;
        if (u && u !== 'about:blank' && !devUrlOk(u)) { devDropSurface(tabId, 'navigated outside the allowlist', true); return; }
    }

    let p = params;
    if (method !== 'Page.screencastFrame') {
        try {
            const n = JSON.stringify(params || {}).length;
            if (n > DEV_EVENT_MAX_CHARS) p = { truncated: true, chars: n };
        } catch (e) { p = { truncated: true }; }
    }
    let q = devQueues.get(tabId);
    if (!q) { q = { events: [], dropped: 0, timer: null }; devQueues.set(tabId, q); }
    if (q.events.length >= DEV_QUEUE_MAX) { q.events.shift(); q.dropped++; }
    q.events.push({ method, params: p });
    // Debugger.paused and Fetch.requestPaused flush at once so the plugin can act inside
    // the watchdog window; a delayed pause event would hang the page or the request.
    if (q.events.length >= DEV_BATCH_MAX || method === 'Page.frameNavigated' || method === 'Debugger.paused' || method === 'Fetch.requestPaused') devFlush(tabId);
    else if (!q.timer) q.timer = setTimeout(() => devFlush(tabId), DEV_BATCH_MS);
});

chrome.debugger.onDetach.addListener((src, reason) => {
    if (devSurfaces.has(src.tabId)) devDropSurface(src.tabId, 'debugger detached: ' + (reason || 'unknown'), false);
});

chrome.tabs.onRemoved.addListener((tabId) => {
    if (devSurfaces.has(tabId)) devDropSurface(tabId, 'tab-removed', false);
    devOpened.delete(tabId);
});

async function handleCdp(msg) {
    const reply = (ok, data) => send({
        action: 'CDP_RESULT', requestId: msg.requestId, ok,
        result: ok ? data : undefined, error: ok ? undefined : String(data)
    });
    try {
        const tabId = Number(msg.tabId);

        if (msg.action === 'CDP_TABS') {
            const tabs = await chrome.tabs.query({});
            return reply(true, tabs.map((t) => {
                const u = t.url || t.pendingUrl || '';
                return { tabId: t.id, url: t.url || '', pendingUrl: t.pendingUrl || '', windowId: t.windowId, title: devUrlOk(u) ? (t.title || '') : '' };
            }));
        }

        if (msg.action === 'CDP_OPEN') {
            if (!devUrlOk(msg.url)) return reply(false, 'Refused: not an allowed dev page.');
            const tab = await chrome.tabs.create({ url: String(msg.url), active: false });
            try { await chrome.tabs.update(tab.id, { autoDiscardable: false }); } catch (e) { }
            devOpened.add(tab.id);
            logEvent(tab.id, 'devsurface', 'opened ' + msg.url);
            return reply(true, { tabId: tab.id });
        }

        if (msg.action === 'CDP_ATTACH') {
            const tab = await chrome.tabs.get(tabId);
            const url = tab.url || tab.pendingUrl || '';
            const fresh = devOpened.has(tabId) && (!url || url === 'about:blank');
            if (!fresh && !devUrlOk(url)) return reply(false, 'Refused: this tab is not an allowed dev page.');
            if (devSurfaces.has(tabId)) return reply(true, { already: true });
            try { await chrome.tabs.update(tabId, { autoDiscardable: false }); } catch (e) { }
            if (!(await ensureAttached(tabId))) {
                return reply(false, 'Could not attach the debugger. Close DevTools on that tab and try again. (' + ensureDiag(tabId).cdp.lastError + ')');
            }
            devSurfaces.add(tabId);
            logEvent(tabId, 'devsurface', 'attached');
            return reply(true, { attached: true });
        }

        if (msg.action === 'CDP_SEND') {
            if (!devSurfaces.has(tabId)) return reply(false, 'Tab ' + tabId + ' is not an attached dev surface.');
            const method = String(msg.method || '');
            if (!/^[A-Z][A-Za-z]+\.[A-Za-z]+$/.test(method) || DEV_DENY.test(method)) return reply(false, 'CDP method refused: ' + method);
            if (method === 'Page.navigate' && !devUrlOk(msg.params && msg.params.url)) return reply(false, 'Refused: navigation target is not allowed.');
            const r = await chrome.debugger.sendCommand({ tabId }, method, msg.params || {});
            // The plugin ended this Fetch pause (or all of them): disarm the watchdog.
            if (method === 'Fetch.disable') devFetchClear(tabId);
            else if (method === 'Fetch.continueRequest' || method === 'Fetch.fulfillRequest' || method === 'Fetch.failRequest') {
                devFetchDone(tabId, msg.params && msg.params.requestId);
            }
            return reply(true, r === undefined ? {} : r);
        }

        if (msg.action === 'CDP_DETACH') {
            devSurfaces.delete(tabId);
            devClear(tabId);
            attached.delete(tabId);
            try { await chrome.debugger.detach({ tabId }); } catch (e) { }
            return reply(true, { detached: true });
        }

        if (msg.action === 'CDP_CLOSE') {
            if (!devOpened.has(tabId)) return reply(false, 'Only tabs opened by Prometheus can be closed.');
            devOpened.delete(tabId);
            try { await chrome.tabs.remove(tabId); } catch (e) { }
            return reply(true, { closed: true });
        }

        if (msg.action === 'CDP_PRESENT') {
            if (!devSurfaces.has(tabId)) return reply(false, 'Tab ' + tabId + ' is not an attached dev surface.');
            const w = Math.min(Math.max(Number(msg.width) || 720, 320), 3000);
            const h = Math.min(Math.max(Number(msg.height) || 900, 240), 3000);
            const win = await chrome.windows.create({ tabId, type: 'normal', focused: false, width: w, height: h });
            return reply(true, { windowId: win.id });
        }

        return reply(false, 'Unknown action ' + msg.action);
    } catch (e) {
        return reply(false, e && e.message ? e.message : 'CDP command failed');
    }
}

// On (re)connect: clean up debugger sessions left behind by an earlier service worker life,
// then tell the server which surfaces we still hold so both sides agree.
async function cdpHello() {
    try {
        const targets = await chrome.debugger.getTargets();
        for (const t of targets) {
            if (t.type !== 'page' || !t.attached || t.tabId == null) continue;
            if (devSurfaces.has(t.tabId) || attached.has(t.tabId) || isAiUrl(t.url)) continue;
            try { await chrome.debugger.detach({ tabId: t.tabId }); } catch (e) { }   // fails harmlessly if it is not ours
        }
    } catch (e) { }
    send({ action: 'CDP_HELLO', surfaces: [...devSurfaces] });
}

// ---------------- entry points ----------------
async function openDiagnostics() {
    const url = chrome.runtime.getURL('diagnostics/diagnostics.html');
    const tabs = await chrome.tabs.query({});
    const found = tabs.find(t => t.url && t.url.startsWith(url));
    if (found) { await chrome.tabs.update(found.id, { active: true }); await chrome.windows.update(found.windowId, { focused: true }); return; }
    await chrome.tabs.create({ url, active: true });
}
chrome.action.onClicked.addListener(openDiagnostics);

const TEST_PROMPT = ['Reply with exactly this shape and nothing else:', 'SUMMARY: chrome driver probe ok', 'MACHINE BLOCK:', '```json', '{"status":"READY","next_action":"chrome driver probe"}', '```', 'Do not run anything.'].join('\n');
chrome.commands.onCommand.addListener(async (command) => {
    if (command === 'open-diagnostics') { openDiagnostics(); return; }
    if (command !== 'send-test-prompt') return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;
    await hardenTab(tab.id, false);
    capturing.add(tab.id); startTickLoop(); startHardenLoop();
    chrome.tabs.sendMessage(tab.id, { action: 'INJECT_PROMPT', prompt: TEST_PROMPT, requestId: 'probe_' + Date.now() }, (res) => {
        console.log('[ext-bg] hotkey result', res, chrome.runtime.lastError && chrome.runtime.lastError.message);
    });
});

chrome.alarms.create('prometheus-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(async (a) => {
    if (a.name !== 'prometheus-keepalive') return;
    if (!ws || ws.readyState !== 1) connect();
    if (capturing.size) { startTickLoop(); }
    const tabs = await chrome.tabs.query({}).catch(() => []);
    for (const t of tabs.filter(t => isAiUrl(t.url))) await hardenTab(t.id, true);
});
chrome.runtime.onStartup.addListener(() => { connect(); startHardenLoop(); });
chrome.runtime.onInstalled.addListener(() => { connect(); startHardenLoop(); });
connect();
startHardenLoop();