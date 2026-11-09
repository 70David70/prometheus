// electron/trusted-input.js
// Trusted (isTrusted:true) input for AI views through Chrome DevTools Protocol, plus
// a Chrome-accurate identity (user agent, client hints, language).
// RULE: only Input.* and Emulation.* are used. Never enable Runtime/Debugger/Console,
// because sites detect that.
'use strict';
const os = require('os');
const { clipboard } = require('electron');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);

// Same user agent as the Chromium that Electron really runs, in Chrome's reduced format.
// The grease-brand algorithm below follows Chromium's from memory: compare the result
// against a real Chrome of the same major version before trusting it.
function chromeIdentity() {
  const full = process.versions.chrome || '130.0.0.0';
  const major = parseInt(full.split('.')[0], 10) || 130;
  const ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' +
    major + '.0.0.0 Safari/537.36';

  const chars = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
  const greaseVersions = ['8', '99', '24'];
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const greaseBrand = 'Not' + chars[major % 11] + 'A' + chars[(major + 1) % 11] + 'Brand';
  const gv = greaseVersions[major % 3];
  const order = orders[major % 6];
  const make = (greaseVersion, v) => {
    const list = new Array(3);
    list[order[0]] = { brand: greaseBrand, version: greaseVersion };
    list[order[1]] = { brand: 'Chromium', version: v };
    list[order[2]] = { brand: 'Google Chrome', version: v };
    return list;
  };

  const kernel = (os.release().match(/^\d+(\.\d+){0,2}/) || ['6.0.0'])[0];
  return {
    ua,
    acceptLanguage: 'en-US,en',
    platform: 'Linux x86_64',
    metadata: {
      brands: make(gv, String(major)),
      fullVersionList: make(gv + '.0.0.0', full),
      platform: 'Linux',
      platformVersion: kernel,
      architecture: os.arch() === 'arm64' ? 'arm' : 'x86',
      model: '',
      mobile: false,
      bitness: '64',
      wow64: false
    }
  };
}

// Short curved path with ease-in/out and a little jitter.
function mousePath(from, to) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const dist = Math.hypot(dx, dy) || 1;
  const n = Math.max(6, Math.min(18, Math.round(dist / 25)));
  const nx = -dy / dist, ny = dx / dist;
  const bend = rnd(-0.18, 0.18) * dist;
  const c1 = { x: from.x + dx * 0.3 + nx * bend, y: from.y + dy * 0.3 + ny * bend };
  const c2 = { x: from.x + dx * 0.7 + nx * bend * 0.6, y: from.y + dy * 0.7 + ny * bend * 0.6 };
  const pts = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n, e = t * t * (3 - 2 * t), u = 1 - e;
    let x = u * u * u * from.x + 3 * u * u * e * c1.x + 3 * u * e * e * c2.x + e * e * e * to.x;
    let y = u * u * u * from.y + 3 * u * u * e * c1.y + 3 * u * e * e * c2.y + e * e * e * to.y;
    if (i < n) { x += rnd(-0.7, 0.7); y += rnd(-0.7, 0.7); }
    pts.push({ x: Math.max(1, x), y: Math.max(1, y) });
  }
  return pts;
}

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' }
};

function createTrustedInput() {
  const attached = new Set();     // webContents ids with a live CDP session
  const lastPos = new Map();      // webContents id -> last mouse position
  const queues = new Map();       // webContents id -> promise chain (ops never interleave)
  const DEBUG = !!process.env.PROMETHEUS_INPUT_DEBUG;
  const identity = chromeIdentity();

  const send = (wc, method, params) => wc.debugger.sendCommand(method, params || {});

    async function attach(wc) {
    if (!wc || wc.isDestroyed()) throw new Error('view already destroyed');
    const t0 = Date.now();
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    attached.add(wc.id);
    wc.debugger.on('detach', (_e, reason) => {
      attached.delete(wc.id);
      console.warn('[trusted-input] debugger detached:', reason);
    });
    // Each command is tried on its own, so one failure does not undo the others.
    const tryCmd = async (method, params) => {
      try { await send(wc, method, params); return true; }
      catch (e) { console.warn('[trusted-input] ' + method + ' failed:', e.message); return false; }
    };
    // The page believes it has focus even when the window is in the background.
    await tryCmd('Emulation.setFocusEmulationEnabled', { enabled: true });
    
    // FIX: Override visibility state to prevent framework throttling in background tabs.
    // This forces React/Vue to process state updates and accept Input events even when
    // the Electron view is occluded by the Forge UI.
    const visibilityScript = `
      (function() {
        try {
          Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
          Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
          // Stop providers from detecting the visibility change event
          document.addEventListener('visibilitychange', (e) => e.stopImmediatePropagation(), true);
          window.addEventListener('blur', (e) => { if (e.target === window) e.stopImmediatePropagation(); }, true);
          window.addEventListener('focus', (e) => { if (e.target === window) e.stopImmediatePropagation(); }, true);
        } catch(e) {}
      })();
    `;
    // OFF by default: it adds detectable own-properties on document, runs in every frame,
    // and main.js already keeps every view visible. Re-enable with PROMETHEUS_VISIBILITY_HACK=1.
    if (process.env.PROMETHEUS_VISIBILITY_HACK === '1') {
      await tryCmd('Page.addScriptToEvaluateOnNewDocument', { source: visibilityScript });
      wc.executeJavaScript(visibilityScript).catch(() => {});
    }
    // Client hints, UA and language agree with each other and with the HTTP headers.
    await tryCmd('Emulation.setUserAgentOverride', {
      userAgent: identity.ua,
      acceptLanguage: identity.acceptLanguage,
      platform: identity.platform,
      userAgentMetadata: identity.metadata
    });
    console.log('[trusted-input] identity + focus set in ' + (Date.now() - t0) + ' ms');
  }

  function detach(wc) {
    attached.delete(wc.id);
    lastPos.delete(wc.id);
    queues.delete(wc.id);
    try { if (!wc.isDestroyed() && wc.debugger.isAttached()) wc.debugger.detach(); } catch (e) { }
  }

  const mouse = (wc, type, x, y, extra) =>
    send(wc, 'Input.dispatchMouseEvent', Object.assign(
      { type, x, y, button: 'none', buttons: 0, pointerType: 'mouse' }, extra || {}));

  async function click(wc, p) {
    const w = Number(p.w) || 0, h = Number(p.h) || 0;
    const tx = Math.max(1, Number(p.x) + (w > 8 ? rnd(-w * 0.25, w * 0.25) : 0));
    const ty = Math.max(1, Number(p.y) + (h > 8 ? rnd(-h * 0.25, h * 0.25) : 0));
    const from = lastPos.get(wc.id) || { x: tx + rnd(-300, 300), y: ty + rnd(80, 260) };
    const tMove = Date.now();
    const path = mousePath(from, { x: tx, y: ty });
    for (let i = 0; i < path.length; i++) {
      await mouse(wc, 'mouseMoved', path[i].x, path[i].y);
      await sleep(rnd(6, 16));
      // Slow event acknowledgements: jump straight to the target instead of walking the rest.
      if (Date.now() - tMove > 500 && i < path.length - 1) {
        console.warn('[trusted-input] mouse moves are slow (' + (Date.now() - tMove) + ' ms for ' + (i + 1) + '/' + path.length + '); skipping the rest of the path');
        await mouse(wc, 'mouseMoved', tx, ty);
        break;
      }
    }
    console.log('[trusted-input] mouse path took ' + (Date.now() - tMove) + ' ms');
   await sleep(rnd(20, 60));
    if (p.deadline && Date.now() > p.deadline) throw new Error('expired before press');
    await mouse(wc, 'mousePressed', tx, ty, { button: 'left', buttons: 1, clickCount: 1 });
    await sleep(rnd(30, 80));
    await mouse(wc, 'mouseReleased', tx, ty, { button: 'left', buttons: 0, clickCount: 1 });
    lastPos.set(wc.id, { x: tx, y: ty });
  }

  async function key(wc, name) {
    const k = KEYS[name];
    if (!k) throw new Error('Unsupported key: ' + name);
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
    await send(wc, 'Input.dispatchKeyEvent', Object.assign({ type: 'keyDown', text: k.text }, base));
    await sleep(rnd(30, 80));
    await send(wc, 'Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
  }

  async function selectAll(wc) {
    const ctl = { key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17 };
    const a = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 2 };
    await send(wc, 'Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown', modifiers: 2 }, ctl));
    await send(wc, 'Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown', commands: ['selectAll'] }, a));
    await sleep(rnd(20, 50));
    await send(wc, 'Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, a));
    await send(wc, 'Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, ctl));
  }

  // Inserts text into the focused field as trusted input. No clipboard is touched
  // (on Wayland a clipboard write from a background window can silently fail).
  async function type(wc, text, replace) {
    if (replace) { await selectAll(wc); await sleep(rnd(15, 40)); } // Faster select-all
    await send(wc, 'Input.insertText', { text });
  }

  // A real paste: the text goes on the system clipboard and the page receives a genuine, trusted
  // "paste" event (like Ctrl+V). The user's clipboard is restored afterwards.
  async function paste(wc, text) {
    let prev = null;
    try { prev = clipboard.readText(); } catch (e) { }
    clipboard.writeText(text);
    try {
      await sleep(rnd(40, 90));
      wc.paste();
      await sleep(rnd(120, 260));
    } finally {
      setTimeout(() => { try { if (prev !== null) clipboard.writeText(prev); } catch (e) { } }, 2000);
    }
  }

  function enqueue(wc, fn) {
    const prev = queues.get(wc.id) || Promise.resolve();
    const next = prev.catch(() => { }).then(fn);
    queues.set(wc.id, next);
    return next;
  }

  // Called from ipcMain.handle('transport:input'). Only views that attached are served.
  function handle(wc, p) {
    if (!wc || wc.isDestroyed() || !attached.has(wc.id)) {
      return Promise.resolve({ ok: false, error: 'view is not attached for trusted input' });
    }
    if (!p || typeof p.op !== 'string') return Promise.resolve({ ok: false, error: 'bad request' });
    return enqueue(wc, async () => {
      try {
        if (DEBUG) console.log('[trusted-input]', p.op, p.op === 'type' ? '(' + String(p.text || '').length + ' chars)' : '');
        if (p.op === 'click') {
          if (!Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.y))) throw new Error('bad coordinates');
          if (p.deadline && Date.now() > p.deadline) throw new Error('expired before start');
          const tClick = Date.now();
          await click(wc, p);
          if (Date.now() - tClick > 1500) console.warn('[trusted-input] click took ' + (Date.now() - tClick) + ' ms (page was slow to process input)');
        } else if (p.op === 'type') {
          if (typeof p.text !== 'string' || p.text.length > 1000000) throw new Error('bad text');
          await type(wc, p.text, p.replace !== false);
        } else if (p.op === 'paste') {
          if (typeof p.text !== 'string' || !p.text.length || p.text.length > 1000000) throw new Error('bad text');
          await paste(wc, p.text);
        } else if (p.op === 'key') {
          await key(wc, String(p.key));
        } else {
          throw new Error('unknown op ' + p.op);
        }
        return { ok: true };
      } catch (e) {
        console.warn('[trusted-input] ' + p.op + ' failed:', e.message);
        return { ok: false, error: e.message };
      }
    });
  }

  return { attach, detach, handle, identity };
}

module.exports = { createTrustedInput, chromeIdentity };