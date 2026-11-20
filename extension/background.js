// Prometheus Chrome driver: WS relay, tab management, CDP trusted input,
// unthrottled capture ticks, and a full throttle-diagnostics subsystem.
const AI_HOSTS = ['chat.qwen.ai', 'chat.deepseek.com'];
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
async function trustedInput(tabId, op) {
    if (!(await ensureAttached(tabId))) return { ok: false, error: 'attach failed' };
    try {
        if (op.op === 'click') {
            await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: op.x, y: op.y, button: 'left', clickCount: 1 });
            await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: op.x, y: op.y, button: 'left', clickCount: 1 });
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
            await pushConfigToProbes();
        } catch (e) { }
    };
    ws.onclose = () => { ws = null; logEvent(null, 'bridge', 'socket closed; retrying'); setTimeout(connect, 2000); };
    ws.onerror = () => { };
    ws.onmessage = async (ev) => {
        let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (msg.action === 'WS_HELLO') return;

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

        const cmd = ['INJECT_PROMPT', 'CANCEL_CAPTURE', 'NEW_CHAT', 'SESSION_PROBE', 'DOCK_SETUP'];
        if (cmd.includes(msg.action)) {
            const tabId = msg.tabId || await firstAiTab();
            if (!tabId) { send({ action: 'CMD_RESULT', ok: false, error: 'No AI tab open', requestId: msg.requestId }); return; }
            await hardenTab(tabId, true);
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