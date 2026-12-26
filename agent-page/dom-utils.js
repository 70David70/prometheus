// agent-page/dom-utils.js
// DOM primitives shared by the content script: visibility, ordered selector
// resolution, Markdown conversion, and provider-agnostic code-block extraction.
// No provider knowledge lives here; adapters supply the selector lists.

(function () {
  if (globalThis.__cockpitDomUtils) return;
  globalThis.__cockpitDomUtils = true;

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'SVG', 'svg',
    'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'VIDEO', 'AUDIO'
  ]);

  const NOISE_CLASS =
    /(action|toolbar|feedback|copy-btn|operate|regenerate|like-btn|footer|thinking|thought|reasoning|status-card|tool-status|compare|response-choice|rating|drag|menu-trigger|dropdown|skeleton|code-header|header-wrapper|collapse)/i;

  // The Electron bundle ships a shim whose runtime.id is this exact value.
  // A real Chrome extension has a different id and NO CDP bridge, so it uses
  // clipboard paste + synthetic input instead. Electron keeps the CDP path.
  // Both Electron (shim->main CDP) and the Chrome extension (background CDP)
  // provide a TRUSTED_INPUT backend, so always attempt trusted input and fall
  // back to synthetic/clipboard if the backend is absent or fails.
  const HAS_CDP = !!(globalThis.chrome && globalThis.chrome.runtime &&
    globalThis.chrome.runtime.sendMessage);

  // ---------- visibility / query ----------

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ checkVisibilityCSS: true });
    }
    let p = el;
    while (p && p.nodeType === 1) {
      const s = getComputedStyle(p);
      if (s.display === 'none' || s.visibility === 'hidden') return false;
      p = p.parentElement;
    }
    return true;
  }

  function queryAll(selector, root) {
    try {
      return Array.from((root || document).querySelectorAll(selector));
    } catch (e) {
      return [];
    }
  }

  function firstVisible(selectors, root) {
    for (const sel of (selectors || [])) {
      const hits = queryAll(sel, root).filter(isVisible);
      if (hits.length) return { el: hits[0], all: hits, selector: sel };
    }
    return null;
  }

  function anyVisible(selectors, root) {
    for (const sel of (selectors || [])) {
      if (queryAll(sel, root).some(isVisible)) return { selector: sel };
    }
    return null;
  }

  function outermost(els) {
    return els.filter(e => !els.some(o => o !== e && o.contains(e)));
  }

  function collectVisible(selectors, root) {
    const seen = new Set();
    const out = [];
    for (const sel of (selectors || [])) {
      for (const el of queryAll(sel, root)) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (isVisible(el)) out.push(el);
      }
    }
    return outermost(out);
  }

  // ---------- code blocks ----------

  function stripGutterNumbers(text) {
    const lines = String(text == null ? '' : text).split('\n');
    let i = 0;
    while (i < lines.length && lines[i].trim() === '') i++;
    const start = i;
    let n = 1;
    while (i < lines.length && lines[i].trim() === String(n)) { i++; n++; }
    const consumed = i - start;
    if (consumed >= 2) return { text: lines.slice(i).join('\n'), stripped: consumed };
    return { text: String(text == null ? '' : text), stripped: 0 };
  }

  function findCodeBody(pre, selectors) {
    const headerSelectors = (selectors && selectors.codeHeader) || [];
    const isHeader = (el) => {
      const cls = typeof el.className === 'string' ? el.className : '';
      if (/code-header|header-wrapper|header-actions/i.test(cls)) return true;
      return headerSelectors.some(s => {
        try { return el.matches(s); } catch (e) { return false; }
      });
    };

    const bodies = Array.from(pre.children).filter(k => !isHeader(k));
    if (bodies.length === 1) return bodies[0];
    return null;
  }

  function extractCodeBlock(pre, selectors, overrides) {
    let lang = '';
    const codeEl = pre.querySelector('code');
    if (codeEl) {
      const m = (codeEl.className || '').toString().match(/language-([\w+#.-]+)/);
      if (m) lang = m[1];
    }
    if (!lang) {
      const headerSels = ((selectors && selectors.codeHeader) || []).concat(['[class*="code-header"]']);
      for (const s of headerSels) {
        const hits = queryAll(s, pre);
        for (const h of hits) {
          const t = (h.innerText || h.textContent || '').trim().split('\n')[0].trim();
          if (t && /^[\w+#.-]{1,24}$/.test(t)) { lang = t; break; }
        }
        if (lang) break;
      }
    }

    // Full code recovered from the page's own Copy button (virtualized blocks).
    if (overrides && overrides.has(pre)) {
      return { lang: lang, code: String(overrides.get(pre)).replace(/\s+$/, ''), gutterStripped: 0, usedBody: false };
    }
    const body = findCodeBody(pre, selectors);
    const source = body || pre;
    let raw = '';
    const viewLines = source.querySelector('.view-lines') || source.querySelector('[class*="view-lines"]');
    if (viewLines) {
      let lineEls = Array.from(viewLines.querySelectorAll('.view-line'));
      if (lineEls.length > 0) {
        lineEls.sort((a, b) => {
          let topA = parseFloat(a.style.top);
          let topB = parseFloat(b.style.top);
          if (isNaN(topA)) topA = a.getBoundingClientRect().top;
          if (isNaN(topB)) topB = b.getBoundingClientRect().top;
          return topA - topB;
        });
        raw = lineEls.map(line => (line.textContent || '').replace(/\u00a0/g, ' ')).join('\n');
      }
    }
    // Virtualization fallback: if the editor only renders visible lines, .view-lines
    // is incomplete. textContent/innerText often holds the full model text.
    const fullText = source.innerText || source.textContent || '';
    if (!raw || fullText.length > raw.length + 200) {
      const g = stripGutterNumbers(fullText);
      raw = g.text;
    }

    const g = stripGutterNumbers(raw);
    let text = g.text;
    const tl = text.split('\n');
    if (lang && tl.length && tl[0].trim().toLowerCase() === lang.toLowerCase() && /^[\w+#.-]{1,24}$/.test(tl[0].trim())) {
      text = tl.slice(1).join('\n');
    }

    return { lang: lang, code: text.replace(/\s+$/, ''), gutterStripped: g.stripped, usedBody: !!body };
  }

  // ---------- Markdown conversion ----------

  function toMarkdown(root, options) {
    const selectors = (options && options.selectors) || {};
    const overrides = (options && options.codeOverrides) || null;
    const extraNoise = (selectors.noise && selectors.noise.length)
      ? new RegExp(selectors.noise.join('|'), 'i') : null;
    let out = '';

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) { out += node.textContent; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const el = node;
      if (SKIP_TAGS.has(el.tagName)) return;
      if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return;
      if (el.getAttribute && el.getAttribute('role') === 'button') return;

      const cls = typeof el.className === 'string' ? el.className : '';
      if (NOISE_CLASS.test(cls) || (extraNoise && extraNoise.test(cls))) return;

      if (el.tagName === 'PRE') {
        const block = extractCodeBlock(el, selectors, overrides);
        const cleanCode = block.code.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n');
        out += '\n\n```' + (block.lang || '') + '\n' + cleanCode + '\n```\n\n';
        return;
      }
      if (el.tagName === 'TABLE') {
        const rows = Array.from(el.querySelectorAll('tr')).map(tr =>
          Array.from(tr.children).map(c => (c.textContent || '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()));
        if (rows.length) {
          const width = Math.max(...rows.map(r => r.length));
          const line = (r) => '| ' + r.concat(Array(width - r.length).fill('')).join(' | ') + ' |';
          out += '\n\n' + line(rows[0]) + '\n| ' + Array(width).fill('---').join(' | ') + ' |\n' +
            rows.slice(1).map(line).join('\n') + '\n\n';
        }
        return;
      }
      if (el.tagName === 'BR') { out += '\n'; return; }

      if (el.tagName === 'CODE' && !el.closest('pre')) {
        out += '`' + (el.textContent || '') + '`';
        return;
      }

      const isBlock = /^(DIV|P|SECTION|ARTICLE|LI|UL|OL|TABLE|TR|TD|TH|BLOCKQUOTE|H[1-6])$/.test(el.tagName);
      const heading = el.tagName.match(/^H([1-6])$/);

      if (isBlock) out += '\n';
      if (heading) out += '#'.repeat(Number(heading[1])) + ' ';
      if (el.tagName === 'LI') {
        const par = el.parentElement;
        if (par && par.tagName === 'OL') {
          const start = parseInt(par.getAttribute('start'), 10);
          const idx = Array.from(par.children).filter(c => c.tagName === 'LI').indexOf(el);
          out += ((Number.isFinite(start) ? start : 1) + idx) + '. ';
        } else {
          out += '- ';
        }
      }

      for (const c of el.childNodes) walk(c);

      if (isBlock) out += '\n';
    }

    walk(root);
    return out
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // ---------- composer interaction ----------

  function setNativeValue(el, value) {
    const proto =
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype :
        el instanceof HTMLInputElement ? HTMLInputElement.prototype : null;
    if (proto) {
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) { desc.set.call(el, value); return true; }
    }
    return false;
  }

  // --- CDP Bridge Helper (Timeout-Protected) ---
  // Tries to send an action to the main process for isTrusted:true events.
  // Includes a strict timeout so it NEVER hangs the send loop.
  function trusted(msg, timeoutMs = 1500) {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; resolve({ ok: false, error: 'timeout' }); }
      }, timeoutMs);
      
      try {
        if (globalThis.chrome && globalThis.chrome.runtime && globalThis.chrome.runtime.sendMessage) {
          globalThis.chrome.runtime.sendMessage(Object.assign({ action: 'TRUSTED_INPUT' }, msg), (res) => {
            if (!settled) { settled = true; clearTimeout(timer); resolve(res || { ok: false }); }
          });
        } else {
          if (!settled) { settled = true; clearTimeout(timer); resolve({ ok: false, error: 'no bridge' }); }
        }
      } catch (e) {
        if (!settled) { settled = true; clearTimeout(timer); resolve({ ok: false, error: e.message }); }
      }
    });
  }

  // Resolves when the page's main thread answers a 0 ms timer promptly twice in a row,
  // or after maxMs. Huge prompt inserts leave the page busy, and CDP input waits for it.
  async function waitMainThreadIdle(maxMs) {
    const t0 = Date.now();
    let calm = 0;
    while (Date.now() - t0 < maxMs && calm < 2) {
      const t = performance.now();
      await new Promise((res) => setTimeout(res, 0));
      if (performance.now() - t < 60) calm++; else calm = 0;
    }
    const waited = Date.now() - t0;
    if (waited > 200) console.log('[Prometheus] waited ' + waited + ' ms for the page main thread before clicking');
    return waited;
  }

async function clickTrusted(el) {
    if (!HAS_CDP) return false; // real extension: realClick falls back to synthetic
    if (!el || !el.getBoundingClientRect) return false;
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    
    // Check if the element is within the viewport
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (r.left < 0 || r.left >= vw || r.top < 0 || r.top >= vh) {
      console.warn('[Prometheus] click target outside viewport (rect: ' + Math.round(r.left) + ',' + Math.round(r.top) + 
        ', viewport: ' + vw + 'x' + vh + '). Skipping click.');
      return false;
    }
    
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hitEl = document.elementFromPoint(cx, cy);
    const hitOk = !!hitEl && (hitEl === el || el.contains(hitEl) || hitEl.contains(el));
    console.log('[Prometheus] click target ' + (hitOk ? 'OK' : 'MISSED') + ' at ' + Math.round(cx) + ',' + Math.round(cy) +
      ' rect ' + Math.round(r.left) + ',' + Math.round(r.top) + ',' + Math.round(r.width) + 'x' + Math.round(r.height) +
      ' hit=' + (hitEl ? hitEl.tagName + '.' + String(hitEl.className).slice(0, 60) : 'none'));
    await waitMainThreadIdle(2500);
    const r2 = el.getBoundingClientRect();   // re-measure: the layout may have changed while waiting
    const res = await trusted({
      op: 'click', x: r2.left + r2.width / 2, y: r2.top + r2.height / 2, w: r2.width, h: r2.height,
      deadline: Date.now() + 2500   // the main process refuses to start or press after this
    }, 4500);                       // the page gives up later than the deadline, so a click can't land after the fallback
    if (!(res && res.ok)) console.warn('[Prometheus] trusted click failed:', JSON.stringify(res), 'rect', Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height));
    return !!(res && res.ok);
}

  // Trusted (isTrusted:true) text insertion into the focused field. Caller must verify.
  async function typeTrusted(text) {
    if (!HAS_CDP) return false; // real extension: content-chat uses paste or synthetic typing
    const res = await trusted({ op: 'type', text: String(text), replace: true }, 4000);
    return !!(res && res.ok);
  }

  // Real paste (trusted "paste" event). The caller must have focused the composer. Sites may turn long
  // pastes into an attachment instead of text, so the caller checks the result per provider.
  // Real-extension paste: put the text on the system clipboard, then execCommand('paste').
  // Verified by the paste probe: this yields a TRUSTED paste event, and DeepSeek turns
  // multi-line text into an attachment chip — the human-like behavior we want.
  async function pasteViaClipboard(text) {
    const active = document.activeElement;
    let wrote = false;
    try { await navigator.clipboard.writeText(String(text)); wrote = true; } catch (e) { }
    if (!wrote) {
      // No-gesture fallback: copy via a hidden textarea (clipboardWrite permission).
      const ta = document.createElement('textarea');
      ta.value = String(text);
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      try { wrote = document.execCommand('copy'); } catch (e) { wrote = false; }
      ta.remove();
      if (active && active.focus) { active.focus(); if (active.select) active.select(); }
    }
    if (!wrote) return false;
    try { return !!document.execCommand('paste'); } catch (e) { return false; }
  }

  async function pasteTrusted(text) {
    const res = await trusted({ op: 'paste', text: String(text) }, 4000);
    if (res && res.ok) return true;
    return pasteViaClipboard(text); // no CDP backend: clipboard, then caller falls back
  }

  // Move the real mouse over an element (trusted). Hover menus open on this and can ignore synthetic events.
  async function hoverTrusted(el) {
    if (!HAS_CDP || !el || !el.getBoundingClientRect) return false;
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const a = await trusted({ op: 'move', x: cx - 3, y: cy }, 2500);
    if (!(a && a.ok)) return false;
    const b = await trusted({ op: 'move', x: cx, y: cy }, 2500);
    return !!(b && b.ok);
  }

  async function pressKeyTrusted(key) {
    if (!HAS_CDP) return false; // real extension: pressEnter falls back to synthetic
    const res = await trusted({ op: 'key', key: key });
    return !!(res && res.ok);
  }

  // KEEP SYNTHETIC TYPEINTO: CDP Input.insertText often fails to trigger React/Vue 
  // state updates on complex textareas. Synthetic native setters are much more reliable.
  function typeInto(el, text) {
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      setNativeValue(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', {
        bubbles: true, inputType: 'insertText', data: text
      }));
    }
  }

  async function pressEnter(el) {
    // Try CDP Enter first for isTrusted: true (bypasses bot detection)
    const cdpOk = await pressKeyTrusted('Enter');
    if (cdpOk) return;

    console.warn('[Prometheus] trusted Enter unavailable; using SYNTHETIC Enter (isTrusted:false)');
    // Fallback to synthetic
    const o = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent('keydown', o));
    el.dispatchEvent(new KeyboardEvent('keypress', o));
    el.dispatchEvent(new KeyboardEvent('keyup', o));
  }

  // Full pointer sequence for buttons. Tries CDP first, falls back to synthetic.
  async function realClick(el) {
    if (await clickTrusted(el)) return true;
    
    console.warn('[Prometheus] trusted click unavailable; using SYNTHETIC click (isTrusted:false)');
    // Fallback: Synthetic pointer sequence (isTrusted: false, but guaranteed to fire)
    const r = el.getBoundingClientRect();
    const o = {
      bubbles: true, cancelable: true, composed: true,
      clientX: Math.round(r.left + r.width / 2),
      clientY: Math.round(r.top + r.height / 2),
      button: 0
    };
    const p = { pointerId: 1, pointerType: 'mouse', isPrimary: true };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...o, ...p, buttons: 1 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 1 }));
    el.dispatchEvent(new PointerEvent('pointerup', { ...o, ...p, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mouseup', { ...o, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('click', { ...o, buttons: 0 }));
    return true;
  }

  function isDisabled(el) {
    if (!el) return false;
    return !!el.disabled ||
      el.getAttribute('aria-disabled') === 'true' ||
      /\bdisabled\b/.test(typeof el.className === 'string' ? el.className : '');
  }

  function scoreSendButton(b) {
    let s = 0;
    const al = (b.getAttribute('aria-label') || '').toLowerCase();
    const ti = (b.getAttribute('title') || '').toLowerCase();
    const cls = (typeof b.className === 'string' ? b.className : '').toLowerCase();
    const html = (b.innerHTML || '').toLowerCase();

    if (/send|submit|发送/.test(al)) s += 60;
    if (/send|submit/.test(cls)) s += 45;
    if (/send|submit/.test(ti)) s += 35;
    if (b.type === 'submit') s += 30;
    if (/icon-send|qwpcicon-send|send|arrow-up|paper-plane/.test(html)) s += 25;
    if (isDisabled(b)) s -= 10000;
    return s;
  }

  // ---------- diagnostics ----------

  function describeTree(el, depth) {
    if (!el || depth < 0) return null;
    const kids = Array.from(el.children).slice(0, 6)
      .map(k => describeTree(k, depth - 1))
      .filter(Boolean);
    return {
      tag: el.tagName,
      cls: (typeof el.className === 'string' ? el.className : '').slice(0, 140),
      textLen: (el.innerText || '').length,
      head: (el.innerText || '').split('\n').slice(0, 3).join(' | ').slice(0, 90),
      kids: kids
    };
  }

  globalThis.CockpitDOM = {
    SKIP_TAGS, NOISE_CLASS,
    isVisible, queryAll, firstVisible, anyVisible, collectVisible, outermost,
    stripGutterNumbers, findCodeBody, extractCodeBlock, toMarkdown,
    setNativeValue, typeInto, typeTrusted, pasteTrusted, pressEnter, realClick, hoverTrusted, isDisabled, scoreSendButton,
    describeTree
  };
})();