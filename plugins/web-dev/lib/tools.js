//plugins/web-dev/lib/tools.js
'use strict';
const state = require('./state');
const layout = require('./layout');
const shots = require('./shots');
const overlay = require('./overlay');
const serve = require('./serve');
const debug = require('./debug');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : d; };
const cut = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };

let hooked = false;
// Auto-present (phase 2.5 step 4): show pages opened by url in their own window.
// On KDE Wayland the new window takes keyboard focus (KWin policy, verified 2026-11-24);
// the user accepted this. WEBDEV_AUTOPRESENT=0 turns it off. Once per tab: re-presenting
// would move the tab into a fresh window on every call.
const AUTOPRESENT = process.env.WEBDEV_AUTOPRESENT !== '0';
const presented = new Map();   // tabId -> windowId
function svcOf(registry) {
  const svc = registry.getService('browser-control');
  if (!svc) throw new Error('The browser-control service is not available. Restart the launcher.');
  if (!hooked) {
    hooked = true;
    state.onAttach((s, id) => overlay.ensureOn(s, id));
    state.onAttach((s, id) => debug.ensure(s, id));
    svc.onSurfaceClosed((id) => { state.drop(id); overlay.drop(id); debug.drop(id); presented.delete(Number(id)); });
  }
  return svc;
}

function pickTab(svc, a) {
  if (a.tabId != null && a.tabId !== '') {
    const id = Number(a.tabId);
    if (!Number.isInteger(id)) throw new Error('tabId must be a number.');
    return id;
  }
  const s = svc.listSurfaces();
  if (s.length === 1) return s[0].tabId;
  if (!s.length) throw new Error('No page is open. Call web_open first.');
  throw new Error('Several pages are open; pass tabId. Open: ' + s.map((x) => x.tabId + ' ' + x.url).join(' | '));
}

async function evalValue(svc, tabId, expression) {
  const r = await svc.send(tabId, 'Runtime.evaluate', { expression, returnByValue: true }, 5000);
  if (r.exceptionDetails) throw new Error('eval failed');
  return r.result ? r.result.value : undefined;
}
async function waitReady(svc, tabId, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await evalValue(svc, tabId, 'document.readyState')) === 'complete') return true; } catch (e) { }
    await sleep(150);
  }
  return false;
}

// ---- phase 2.5: push snapshots in tool results instead of extra fetch turns ----
async function snapshot(svc, tabId) {
  try { return await evalValue(svc, tabId, layout.buildSnapshotExpression()); }
  catch (e) { return { error: cut(e.message, 120) }; }
}
function consoleDigest(st, since) {
  const errs = st.con.filter((e) => e.seq > since && e.level === 'error');
  const failed = st.net.filter((e) => e.seq > since && (e.failed || (e.status != null && e.status >= 400)));
  const lines = errs.slice(0, 3).map((e) => cut(e.text, 160) + (e.loc ? ' @' + e.loc : ''));
  for (const f of failed) { if (lines.length >= 3) break; lines.push(f.method + ' ' + (f.status == null ? 'FAILED' : f.status) + ' ' + f.url); }
  return { consoleErrors: errs.length, failedRequests: failed.length, errorLines: lines, consoleNext: st.conSeq };
}
async function evalExpect(svc, tabId, expression) {
  let r;
  try {
    r = await svc.send(tabId, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, replMode: true, timeout: 3000 }, 6000);
  } catch (e) {
    if (/timed out/i.test(e.message)) { try { await svc.send(tabId, 'Runtime.terminateExecution', {}, 3000); } catch (e2) { } }
    return { passed: false, error: cut(e.message, 200) };
  }
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    return { passed: false, error: cut((d.exception && d.exception.description) || d.text, 200) };
  }
  const v = r.result ? r.result.value : undefined;
  return { passed: !!v, value: cut(typeof v === 'string' ? v : JSON.stringify(v), 200) };
}

async function webOpen(svc, a) {
  let tabId, isNew = false;
  if (a.dir && !a.url) {
    const fs = require('fs');
    let realDir;
    try { realDir = fs.realpathSync(String(a.dir)); } catch (e) { throw new Error('dir does not exist: ' + a.dir); }
    const entry = serve.entries().find(e => e.dir === realDir);
    if (!entry) throw new Error('This folder is not currently served. Call web_serve first, or pass a full url.');
    a.url = entry.url;
  }
  const viaUrl = !(a.tabId != null && a.tabId !== '');   // auto-present only pages we open, never a tab the user attached
  if (a.tabId != null && a.tabId !== '') tabId = Number(a.tabId);
  else if (a.url) {
    const c = svc.checkUrl(a.url);
    if (!c.ok) throw new Error('Refused: ' + c.reason);
    const same = svc.listSurfaces().find((s) => s.url === String(a.url));
    if (same) tabId = same.tabId; else { tabId = (await svc.open(a.url)).tabId; isNew = true; }
  } else throw new Error('Pass url (open a page) or tabId (attach to a tab that is already open).');
  if (!Number.isInteger(tabId)) throw new Error('tabId must be a number.');
  const st = await state.ensure(svc, tabId);
  if (isNew) {
    // Attaching happens after loading starts, so reload once to capture the whole network log.
    await sleep(400);
    state.clear(st);
    await svc.send(tabId, 'Page.reload', { ignoreCache: true }, 10000);
    await sleep(300);
  }
  const ready = await waitReady(svc, tabId, 8000);
  // Auto-present BEFORE the snapshot so the snapshot describes the window the user sees.
  let presentInfo = {};
  if (AUTOPRESENT && viaUrl) {
    if (presented.has(tabId)) {
      presentInfo = { presented: true, windowId: presented.get(tabId), presentNote: 'already in its own window' };
    } else {
      try {
        const pr = await svc.present(tabId, {});
        presented.set(tabId, pr && pr.windowId);
        presentInfo = { presented: true, windowId: pr && pr.windowId };
        await sleep(300);   // let the page reflow to the new window size
      } catch (e) { presentInfo = { presented: false, presentError: cut(e.message, 160) }; }
    }
  }
  let info = {};
  try { info = JSON.parse(await evalValue(svc, tabId, 'JSON.stringify({t:document.title,u:location.href})')); } catch (e) { }
  const snap = await snapshot(svc, tabId);
  const out = Object.assign({ tabId, url: info.u || '', title: info.t || '', ready, reloadedOnce: isNew, snapshot: snap }, presentInfo, consoleDigest(st, 0), await debug.digest(svc, tabId));
  if (snap && snap.textChars < 20 && snap.media === 0 && snap.controls === 0) {
    out.warning = 'PAGE LOOKS EMPTY: no visible text, media or controls. Likely a script error, wrong URL, or the app was not built/served. Check errorLines before testing.';
  }
  return out;
}

async function webTabs(svc) {
  const attached = new Set(svc.listSurfaces().map((s) => s.tabId));
  return (await svc.listTabs()).map((t) => ({ tabId: t.tabId, url: t.url, title: cut(t.title, 60), attached: attached.has(t.tabId) }));
}

async function webConsole(svc, a) {
  const tabId = pickTab(svc, a);
  const st = await state.ensure(svc, tabId);
  const since = Number(a.since) || 0;
  const limit = clamp(a.limit, 1, 200, 50);
  const rank = { debug: 0, log: 1, info: 1, warn: 2, error: 3 };
  const min = a.level === 'error' ? 3 : a.level === 'warn' ? 2 : 0;
  const hit = st.con.filter((e) => e.seq > since && (rank[e.level] === undefined ? 1 : rank[e.level]) >= min);
  const page = hit.slice(0, limit);
  return {
    tabId,
    next: hit.length > limit ? page[page.length - 1].seq : st.conSeq,   // pass this as `since` next time
    count: page.length, more: hit.length > limit, dropped: st.conDropped,
    lines: page.map((e) => e.seq + ' ' + e.level.toUpperCase() + ' ' + e.text + (e.loc ? '  @' + e.loc : ''))
  };
}

async function webNetwork(svc, a) {
  const tabId = pickTab(svc, a);
  const st = await state.ensure(svc, tabId);
  const since = Number(a.since) || 0;
  const limit = clamp(a.limit, 1, 200, 50);
  const all = String(a.only) === 'all';
  const hit = st.net.filter((e) => e.seq > since && (all || e.failed || (e.status != null && e.status >= 400)));
  const page = hit.slice(0, limit);
  return {
    tabId,
    next: hit.length > limit ? page[page.length - 1].seq : st.netSeq,
    count: page.length, more: hit.length > limit,
    lines: page.map((e) => e.seq + ' ' + e.method + ' ' + (e.status == null ? '…' : e.status) + ' ' + (e.type || '-') + ' ' + e.url +
      (e.failed ? '  FAILED: ' + e.error : ''))
  };
}

async function webLayout(svc, a) {
  const tabId = pickTab(svc, a);
  await state.ensure(svc, tabId);
  const mode = ['outline', 'a11y', 'styles'].includes(a.mode) ? a.mode : 'outline';
  const expression = layout.buildExpression({
    selector: String(a.selector || 'body'), depth: clamp(a.depth, 0, 12, 4), maxNodes: clamp(a.maxNodes, 5, 300, 120), mode
  });
  const r = await svc.send(tabId, 'Runtime.evaluate', { expression, returnByValue: true, timeout: 5000 }, 9000);
  if (r.exceptionDetails) throw new Error('Layout script failed: ' + cut(JSON.stringify(r.exceptionDetails), 200));
  const v = r.result && r.result.value;
  if (!v) throw new Error('No layout result.');
  if (v.error) throw new Error(v.error);
  return Object.assign({ tabId, mode }, v);
}

async function webEval(svc, a) {
  const tabId = pickTab(svc, a);
  await state.ensure(svc, tabId);
  if (!a.expression) throw new Error('Pass expression.');
  const ms = clamp(a.timeoutMs, 500, 15000, 5000);
  let r;
  try {
    r = await svc.send(tabId, 'Runtime.evaluate', {
      expression: String(a.expression), returnByValue: true, awaitPromise: true, replMode: true, userGesture: true, timeout: ms
    }, ms + 3000);
  } catch (e) {
    if (/timed out/i.test(e.message)) { try { await svc.send(tabId, 'Runtime.terminateExecution', {}, 3000); } catch (e2) { } }
    return { ok: false, error: cut(e.message, 400) + (/timed out/i.test(e.message) ? ' (script terminated; reload the page if it stays stuck)' : '') };
  }
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    return { ok: false, error: cut((d.exception && d.exception.description) || d.text, 600) };
  }
  const res = r.result || {};
  let value = res.value !== undefined ? (typeof res.value === 'string' ? res.value : JSON.stringify(res.value)) : (res.type === 'undefined' ? 'undefined' : (res.description || res.type));
  return Object.assign({ ok: true, type: res.type, value: cut(value, 4000) }, await debug.digest(svc, tabId));
}

async function webScreenshot(svc, a) {
  const tabId = pickTab(svc, a);
  await state.ensure(svc, tabId);
  let r;
  try { r = await svc.send(tabId, 'Page.captureScreenshot', { format: 'png' }, 12000); }
  catch (e) { throw new Error(e.message + (/timed out/i.test(e.message) ? ' Background tabs can fail to render; try web_present first.' : '')); }
  const buf = Buffer.from(r.data || '', 'base64');
  if (!buf.length) throw new Error('The page returned an empty screenshot.');
  return { tabId, file: shots.save(tabId, buf), bytes: buf.length, note: 'Saved for the user; the AI chat cannot view images.' };
}

async function webPresent(svc, a) {
  const tabId = pickTab(svc, a);
  await state.ensure(svc, tabId);
  const r = await svc.present(tabId, { width: a.width, height: a.height });
  return { tabId, windowId: r && r.windowId, note: 'The page is now in its own window. On Wayland the position may be ignored; drag it beside Forge once.' };
}

async function webClose(svc, a) {
  const tabId = pickTab(svc, a);
  try { await overlay.remove(svc, tabId); } catch (e) { }
  try { await svc.close(tabId); return { tabId, closed: true }; }
  catch (e) { await svc.detach(tabId, 'closed by tool'); return { tabId, closed: false, detached: true, note: 'This tab was not opened by Prometheus, so it was only detached.' }; }
}

async function webReload(svc, a) {
  const tabId = pickTab(svc, a);
  const st = await state.ensure(svc, tabId);
  state.clear(st);   // the logs start fresh for the new load
  await svc.send(tabId, 'Page.reload', { ignoreCache: a.hard === true }, 10000);
  await sleep(300);
  const ready = await waitReady(svc, tabId, 8000);
  return Object.assign({ tabId, ready, note: 'Console and network logs were cleared before the reload.' }, await debug.digest(svc, tabId));
}

async function webOverlay(svc, a) {
  const tabId = pickTab(svc, a);
  await state.ensure(svc, tabId);
  const action = ['on', 'off', 'status', 'test'].includes(a.action) ? a.action : 'status';
  if (action === 'off') { await overlay.turnOff(svc, tabId); return { tabId, enabled: false }; }
  if (action === 'on') {
    const cfg = await overlay.setConfig(svc, tabId, { highlight: a.highlight, cursor: a.cursor });
    return { tabId, enabled: !!cfg, highlight: cfg && cfg.highlight, cursor: cfg && cfg.cursor };
  }
  if (action === 'test') {
    const sel = JSON.stringify(String(a.selector || 'body'));
    const pt = JSON.parse(await evalValue(svc, tabId,
      '(function(){var e=document.querySelector(' + sel + ');if(!e)return "null";var r=e.getBoundingClientRect();' +
      'return JSON.stringify({x:Math.round(r.left+r.width/2),y:Math.round(Math.min(Math.max(r.top+r.height/2,12),innerHeight-12))});})()'));
    if (!pt) throw new Error('No element matches ' + a.selector);
    await overlay.point(svc, tabId, pt.x, pt.y);
    return { tabId, pointedAt: pt, note: 'Only visible if the page is in a visible window (web_present).' };
  }
  return Object.assign({ tabId }, overlay.status(tabId));
}

// ---- phase 2: interaction, waiting, viewport ----
const KEYMAP = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13 }, Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 }, Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  Delete: { key: 'Delete', code: 'Delete', vk: 46 }, ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 }, ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 }, Home: { key: 'Home', code: 'Home', vk: 36 },
  End: { key: 'End', code: 'End', vk: 35 }, Space: { key: ' ', code: 'Space', vk: 32 }
};
async function targetPoint(svc, tabId, selector) {
  const expr = '(function(){var e=document.querySelector(' + JSON.stringify(String(selector)) + ');if(!e)return null;' +
    'e.scrollIntoView({block:"center",inline:"center"});var r=e.getBoundingClientRect();' +
    'return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),w:Math.round(r.width),h:Math.round(r.height)};})()';
  const r = await svc.send(tabId, 'Runtime.evaluate', { expression: expr, returnByValue: true }, 5000);
  if (r.exceptionDetails) throw new Error('Bad selector: ' + cut(JSON.stringify(r.exceptionDetails), 160));
  const v = r.result && r.result.value;
  if (!v) throw new Error('No element matches ' + selector);
  return v;
}
async function mouse(svc, tabId, type, x, y, extra) {
  await svc.send(tabId, 'Input.dispatchMouseEvent', Object.assign({ type, x, y }, extra || {}), 5000);
}
async function key(svc, tabId, k, type, modifiers) {
  await svc.send(tabId, 'Input.dispatchKeyEvent', { type, key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers: modifiers || 0 }, 5000);
}
async function webAct(svc, a) {
  const tabId = pickTab(svc, a);
  const st = await state.ensure(svc, tabId);
  const action = String(a.action || '');
  if (['click', 'type', 'press', 'scroll', 'hover'].indexOf(action) === -1) throw new Error('action must be click|type|press|scroll|hover.');
  const since = st.conSeq;
  let out;
  if (action === 'press') {
    const k = KEYMAP[a.key];
    if (!k) throw new Error('Unsupported key "' + a.key + '". Use: ' + Object.keys(KEYMAP).join(', ') + '.');
    await key(svc, tabId, k, 'rawKeyDown'); await key(svc, tabId, k, 'keyUp');
    out = { tabId, action, key: a.key };
  } else if (action === 'scroll') {
    await mouse(svc, tabId, 'mouseWheel', Number(a.x) || 200, Number(a.y) || 200, { deltaX: Number(a.dx) || 0, deltaY: Number(a.dy) || 0 });
    out = { tabId, action, dx: Number(a.dx) || 0, dy: Number(a.dy) || 0 };
  } else {
    if (!a.selector) throw new Error('Pass selector for ' + action + '.');
    const pt = await targetPoint(svc, tabId, a.selector);
    await overlay.point(svc, tabId, pt.x, pt.y);   // visible glide + ripple before the action
    if (action === 'hover') { await mouse(svc, tabId, 'mouseMoved', pt.x, pt.y); out = { tabId, action, selector: a.selector, at: pt }; }
    else if (action === 'click') {
      await mouse(svc, tabId, 'mousePressed', pt.x, pt.y, { button: 'left', clickCount: 1 });
      await mouse(svc, tabId, 'mouseReleased', pt.x, pt.y, { button: 'left', clickCount: 1 });
      out = { tabId, action, selector: a.selector, at: pt };
    } else {
      if (typeof a.text !== 'string') throw new Error('Pass text to type.');
      await mouse(svc, tabId, 'mousePressed', pt.x, pt.y, { button: 'left', clickCount: 1 });
      await mouse(svc, tabId, 'mouseReleased', pt.x, pt.y, { button: 'left', clickCount: 1 });
      await sleep(80);
      if (a.clear) {
        await svc.send(tabId, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2, commands: ['selectAll'] }, 5000);
        await key(svc, tabId, { key: 'a', code: 'KeyA', vk: 65 }, 'keyUp', 2);
        await key(svc, tabId, KEYMAP.Backspace, 'rawKeyDown'); await key(svc, tabId, KEYMAP.Backspace, 'keyUp');
      }
      await svc.send(tabId, 'Input.insertText', { text: a.text }, 5000);
      out = { tabId, action, selector: a.selector, typed: a.text.length };
    }
  }
  await sleep(450);   // let handlers run and batched events arrive before observing
  const dbg = await debug.digest(svc, tabId);   // waits for any pause capture to finish first
  out.after = Object.assign(await snapshot(svc, tabId), consoleDigest(st, since), dbg);
  if (a.expect != null && String(a.expect).trim()) out.expect = await evalExpect(svc, tabId, String(a.expect));
  return out;
}
async function webWaitFor(svc, a) {
  const tabId = pickTab(svc, a);
  await state.ensure(svc, tabId);
  const ms = clamp(a.timeoutMs, 500, 30000, 8000);
  const end = Date.now() + ms;
  const mode = a.selector ? 'selector' : a.text ? 'text' : 'ready';
  const expr = mode === 'selector' ? '!!document.querySelector(' + JSON.stringify(String(a.selector)) + ')'
    : mode === 'text' ? '!!(document.body && document.body.innerText.includes(' + JSON.stringify(String(a.text)) + '))'
    : 'document.readyState === "complete"';
  while (Date.now() < end) {
    try { if (await evalValue(svc, tabId, expr)) return { tabId, satisfied: true, mode }; } catch (e) { }
    await sleep(200);
  }
  return { tabId, satisfied: false, mode, timedOut: true };
}
async function webViewport(svc, a) {
  const tabId = pickTab(svc, a);
  await state.ensure(svc, tabId);
  if (a.reset) {
    await svc.send(tabId, 'Emulation.clearDeviceMetricsOverride', {}, 5000);
    await sleep(250);
    return { tabId, reset: true, snapshot: await snapshot(svc, tabId) };
  }
  const width = clamp(a.width, 320, 3840, 390), height = clamp(a.height, 480, 2160, 844), mobile = a.mobile === true;
  await svc.send(tabId, 'Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile }, 5000);
  const end = Date.now() + 1200;   // emulation applies asynchronously; poll briefly, never longer
  let snap = await snapshot(svc, tabId);
  while (snap && snap.layout && snap.layout.w !== width && Date.now() < end) { await sleep(120); snap = await snapshot(svc, tabId); }
  const out = { tabId, width, height, mobile, snapshot: snap };
  out.note = (snap && snap.layout && snap.layout.w !== width)
    ? 'Layout width is ' + snap.layout.w + ', not ' + width + ': the page may lack <meta name="viewport" content="width=device-width,initial-scale=1"> (mobile falls back to 980px) or use a fixed min-width.'
    : 'Layout/overflow snapshot included — call web_layout only for element detail. reset:true restores.';
  return out;
}

// ---- phase 3: debugger (pauses are auto-captured reports, never interactive) ----
async function webDebug(svc, a) {
  const tabId = pickTab(svc, a);
  await state.ensure(svc, tabId);
  const d = await debug.ensure(svc, tabId);
  const action = ['status', 'trap', 'breakpoint', 'clear', 'resume'].includes(a.action) ? a.action : 'status';
  const out = { tabId, action };
  if (action === 'trap') {
    const st = ['uncaught', 'all', 'none'].includes(a.state) ? a.state : 'uncaught';
    await debug.armTrap(svc, tabId, d, st);
    out.note = st === 'none' ? 'Exception trap disarmed.' : 'Pauses are auto-captured and auto-resumed; reports arrive in tool results.';
  } else if (action === 'breakpoint') {
    const list = Array.isArray(a.breakpoints) && a.breakpoints.length ? a.breakpoints : [{ url: a.url, line: a.line }];
    out.armed = [];
    for (const bp of list) out.armed.push(await debug.armBreakpoint(svc, tabId, d, bp));
    out.note = 'Breakpoint hits are auto-captured and auto-resumed (log-and-continue). Reports arrive in tool results.';
  } else if (action === 'clear') {
    out.removed = await debug.clear(svc, tabId, d, a.breakpointId ? String(a.breakpointId) : null);
  } else if (action === 'resume') {
    out.resumed = await debug.resume(svc, tabId);
  }
  return Object.assign(out, debug.status(tabId), await debug.digest(svc, tabId));
}
async function webDebugWait(svc, a) {
  const tabId = pickTab(svc, a);
  await state.ensure(svc, tabId);
  await debug.ensure(svc, tabId);
  const ms = clamp(a.timeoutMs, 500, 30000, 8000);
  const r = await debug.wait(svc, tabId, ms);
  const out = Object.assign({ tabId }, r, debug.status(tabId));
  if (r.timedOut) {
    const st = state.get(tabId);
    out.consoleTail = st ? st.con.slice(-5).map((e) => e.level + ' ' + e.text) : [];
    out.note = 'No pause happened. Check the trap/breakpoint with web_debug status; the page may simply not reach that code.';
  }
  return out;
}

function register(registry) {
  const reg = (name, description, properties, handler, readOnly) => registry.registerTool('web-dev', {
    name, description, parameters: { type: 'object', properties },
    annotations: { readOnlyHint: !!readOnly }
  }, async (args) => handler(svcOf(registry), args || {}));

  const tabId = { type: 'number', description: 'Page id from web_tabs/web_open. Optional when only one page is open.' };
  const since = { type: 'number', description: 'Cursor: pass the "next" value of the previous call to get only new entries.' };

  reg('web_tabs', 'List the localhost pages that can be inspected (tabId, url, title, attached).', {}, webTabs, true);
  reg('web_open', 'Open a localhost page. Pass url (http://...) OR dir (an absolute path already served by web_serve) OR tabId. Pages opened by url/dir are auto-presented in their own window (once per tab; takes keyboard focus on Wayland; WEBDEV_AUTOPRESENT=0 disables), so you do not need web_present just to show it. Returns tabId PLUS a first snapshot (nodes, text length, console errors, failed requests, overflow) and an empty-page warning — do NOT call web_console/web_layout just to confirm the page loaded. Batch web_serve and web_open in ONE reply by passing the dir to both; stop only if a result surprises you.',
    { url: { type: 'string' }, dir: { type: 'string', description: 'Absolute path of a folder already served by web_serve.' }, tabId: { type: 'number', description: 'Attach to this existing tab instead of opening a new one.' } }, webOpen);  reg('web_console', 'Read the page console: logs, warnings, errors, uncaught exceptions, CSP/CORS messages. Cursor-based.',
    { tabId, since, level: { type: 'string', enum: ['all', 'warn', 'error'] }, limit: { type: 'number' } }, webConsole, true);
  reg('web_network', 'Read network requests of the page. Default only failed (status 400+ or blocked).',
    { tabId, since, only: { type: 'string', enum: ['failed', 'all'] }, limit: { type: 'number' } }, webNetwork, true);
  reg('web_layout', 'Text outline of the page: tag, role, position and size (viewport pixels), text, flags like past-right-edge. mode a11y lists controls missing names/alt; mode styles adds computed styles.',
    { tabId, selector: { type: 'string', description: 'CSS selector of the root (default body).' }, depth: { type: 'number' }, maxNodes: { type: 'number' }, mode: { type: 'string', enum: ['outline', 'a11y', 'styles'] } }, webLayout, true);
  reg('web_eval', 'Run JavaScript in the page and return the result (top-level await works). Use for reading state or small checks.',
    { tabId, expression: { type: 'string' }, timeoutMs: { type: 'number' } }, webEval);
  reg('web_screenshot', 'Save a PNG screenshot of the page to disk for the user. Returns the file location.', { tabId }, webScreenshot);
  reg('web_present', 'Move the page into its own window so the user can watch it beside Forge.',
    { tabId, width: { type: 'number' }, height: { type: 'number' } }, webPresent);
  reg('web_close', 'Close a page opened by web_open (or just stop inspecting one the user opened).', { tabId }, webClose);
  reg('web_reload', 'Reload the page (use when the dev server has no hot reload). Clears the console/network logs first.',
    { tabId, hard: { type: 'boolean', description: 'Bypass the cache.' } }, webReload);
  reg('web_overlay', 'Visual layer the user watches: green highlights on changed page parts and an action cursor. on/off/status, or test (points the cursor at a selector).',
    { tabId, action: { type: 'string', enum: ['on', 'off', 'status', 'test'] }, highlight: { type: 'boolean' }, cursor: { type: 'boolean' }, selector: { type: 'string' } }, webOverlay);
  reg('web_act', 'Interact with the page to TEST behavior: click, type, press, scroll, hover. NOT for building (build by writing files). Returns a post-action snapshot: activeElement, body classes and NEW console errors. Pass expect (a JS expression that must be truthy) to act-and-assert in ONE call. Batch the whole test sequence — act, expect, viewport, layout — in ONE reply; stop only if a result surprises you.',
    { tabId, action: { type: 'string', enum: ['click', 'type', 'press', 'scroll', 'hover'] }, selector: { type: 'string', description: 'CSS selector of the target (click/type/hover).' }, text: { type: 'string', description: 'Text to type.' }, clear: { type: 'boolean', description: 'Clear the field before typing.' }, key: { type: 'string', description: 'Key for press: Enter, Tab, Escape, Backspace, Delete, ArrowUp/Down/Left/Right, Home, End, Space.' }, dx: { type: 'number' }, dy: { type: 'number' }, expect: { type: 'string', description: 'Optional JS expression checked after the action; must evaluate truthy, e.g. document.querySelector("#out").textContent.includes("Saved")' } }, webAct);
  reg('web_wait_for', 'Wait until a selector exists, text appears, or the page is ready. Bounded timeout; returns satisfied true/false.',
    { tabId, selector: { type: 'string' }, text: { type: 'string' }, timeoutMs: { type: 'number' } }, webWaitFor, true);
  reg('web_viewport', 'Emulate a device viewport (e.g. mobile 390x844) to test responsive layout. Returns the layout/overflow snapshot directly — call web_layout only for element detail. reset:true restores.',
    { tabId, width: { type: 'number' }, height: { type: 'number' }, mobile: { type: 'boolean' }, reset: { type: 'boolean' } }, webViewport);
  reg('web_debug', 'Debugger for the page: arm an exception trap or breakpoints, status, clear, resume. Pauses are NEVER interactive: each pause is auto-captured (reason, stack frames with source, local variables, page snapshot, console/network tail) and auto-resumed within ~1 s; the report is pushed into the next tool result, so you usually do NOT need this tool at all — uncaught exceptions are trapped automatically on open. Use it for breakpoints on logic bugs (url + line, or a breakpoints array to arm several in ONE call), or to re-arm after the flood guard trips. Every result includes current status and any new reports.',
    { tabId, action: { type: 'string', enum: ['status', 'trap', 'breakpoint', 'clear', 'resume'] }, state: { type: 'string', enum: ['uncaught', 'all', 'none'], description: 'For trap. Default uncaught.' }, url: { type: 'string', description: 'Breakpoint: exact script URL (e.g. http://127.0.0.1:4323/app.js).' }, line: { type: 'number', description: 'Breakpoint: 1-based line number.' }, breakpoints: { type: 'array', description: 'Arm several at once: [{url, line}, ...].' }, breakpointId: { type: 'string', description: 'For clear: one breakpoint id (default: all).' } }, webDebug);
  reg('web_debug_wait', 'Wait for the NEXT auto-captured pause report (returns immediately if one is already buffered). Only needed for delayed pauses (e.g. a setTimeout throw) that no other tool result has delivered yet. Bounded timeout; on timeout returns the console tail instead of nothing.',
    { tabId, timeoutMs: { type: 'number' } }, webDebugWait, true);
}

module.exports = { register };