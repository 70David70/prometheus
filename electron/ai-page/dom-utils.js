// electron/ai-page/dom-utils.js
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

  // Chrome we never want in the transcript. Deliberately a substring test, so it
  // also catches provider-prefixed variants (qwen-chat-tool-status-card, etc.).
  const NOISE_CLASS =
    /(action|toolbar|feedback|copy-btn|operate|regenerate|like-btn|footer|thinking|thought|reasoning|status-card|tool-status|compare|response-choice|rating|drag|menu-trigger|dropdown|skeleton|code-header|header-wrapper|collapse)/i;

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

  // First selector that yields at least one visible match.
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

  // Drop elements nested inside other matched elements. Keeps one entry per
  // message even when several selectors in the list overlap.
  function outermost(els) {
    return els.filter(e => !els.some(o => o !== e && o.contains(e)));
  }

  // Union across a selector list, deduped, visible-only, outermost-only.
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

  // Qwen (and similar) render a numeric gutter. innerText therefore yields
  // "1\n2\n...\n44\n<real code>". Strip a leading run of ascending integers.
  // Conservative by design: requires at least 2 consecutive integers starting
  // at 1, so legitimate source lines are never removed.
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

  // Find the element holding the actual code, skipping the header row.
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
    // Zero or multiple body children: use the whole <pre>.
    //
    // The old "return bodies[bodies.length - 1]" assumed the code was a single
    // child and any additional children were chrome. That holds for Qwen
    // (<pre><header/><code/></pre>) but not for DeepSeek, which splits a
    // single code block into many sibling <span> children during syntax
    // highlighting (<pre><span/><span/>...<span/></pre>). Picking the last
    // span captures only the last fragment, truncating the block. Returning
    // null makes extractCodeBlock() fall back to pre.innerText / pre.textContent,
    // which see all the fragments at once.
    //
    // The only case this could regress is a provider whose <pre> contains
    // BOTH a header child AND multiple content children — in that case the
    // header text would leak into the extracted code. No such provider exists
    // today (Qwen's header always pairs with exactly one content child).
    return null;
  }


  // --- UPDATED: Extract code block with Monaco virtualization bypass ---
  function extractCodeBlock(pre, selectors) {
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

    // --- MONACO VIRTUALIZATION FIX ---
    const monacoEl = pre.querySelector('.monaco-editor') || pre.closest('.qwen-markdown-code');
    if (monacoEl) {
      // Monaco Global API (Fallback - works if Monaco is exposed to window)
      if (typeof window.monaco !== 'undefined' && window.monaco.editor) {
        const uriStr = monacoEl.getAttribute('data-uri');
        if (uriStr) {
          try {
            const uri = window.monaco.Uri.parse(uriStr);
            const model = window.monaco.editor.getModel(uri);
            if (model) {
              const modelText = model.getValue();
              if (modelText && modelText.length > 10) {
                return { lang: lang, code: modelText.replace(/\s+$/, ''), gutterStripped: 0, usedBody: true };
              }
            }
          } catch (e) { }
        }
      }
    }

    // Fallback to DOM walking (will be truncated if virtualized and methods above fail)
    const body = findCodeBody(pre, selectors);
    const source = body || pre;
    let raw = '';
    const viewLines = source.querySelector('.view-lines') || source.querySelector('[class*="view-lines"]');
    if (viewLines) {
      let lineEls = Array.from(viewLines.querySelectorAll('.view-line'));
      if (lineEls.length > 0) {
        // BULLETPROOF SORT: Monaco recycles DOM nodes. We MUST sort by visual position.
        lineEls.sort((a, b) => {
          let topA = parseFloat(a.style.top);
          let topB = parseFloat(b.style.top);
          // Fallback to bounding rect if inline style is missing/NaN
          if (isNaN(topA)) topA = a.getBoundingClientRect().top;
          if (isNaN(topB)) topB = b.getBoundingClientRect().top;
          return topA - topB;
        });
        raw = lineEls.map(line => (line.textContent || '').replace(/\u00a0/g, ' ')).join('\n');
      }
    }
    if (!raw) raw = source.innerText || source.textContent || '';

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
    // Provider-specific chrome comes from the adapter (selectors.noise), not from NOISE_CLASS.
    const extraNoise = (selectors.noise && selectors.noise.length)
      ? new RegExp(selectors.noise.join('|'), 'i') : null;
    let out = '';

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) { out += node.textContent; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const el = node;
      if (SKIP_TAGS.has(el.tagName)) return;
      if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return;
      // Skip elements flagged as buttons via ARIA. SKIP_TAGS already covers
      // real <button> tags, but many chat UIs use <div role="button"> for
      // icon buttons (Copy/Download/Read aloud/etc.). Those are always chrome,
      // never content. Skipping them here removes their text from the capture
      // without affecting any provider's actual reply text.
      if (el.getAttribute && el.getAttribute('role') === 'button') return;

      const cls = typeof el.className === 'string' ? el.className : '';
      if (NOISE_CLASS.test(cls) || (extraNoise && extraNoise.test(cls))) return;

      if (el.tagName === 'PRE') {
        const block = extractCodeBlock(el, selectors);
        // Ensure we have clean newlines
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

      // Preserve inline code backticks (e.g., `catsay`)
      if (el.tagName === 'CODE' && !el.closest('pre')) {
        out += '`' + (el.textContent || '') + '`';
        return;
      }

      const isBlock = /^(DIV|P|SECTION|ARTICLE|LI|UL|OL|TABLE|TR|TD|TH|BLOCKQUOTE|H[1-6])$/.test(el.tagName);
      const heading = el.tagName.match(/^H([1-6])$/);

      if (isBlock) out += '\n';
      if (heading) out += '#'.repeat(Number(heading[1])) + ' ';
      if (el.tagName === 'LI') out += '- ';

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

  // React/Vue-controlled inputs ignore plain `.value =`; use the native setter
  // so the framework sees the change.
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

  function pressEnter(el) {
    const o = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent('keydown', o));
    el.dispatchEvent(new KeyboardEvent('keypress', o));
    el.dispatchEvent(new KeyboardEvent('keyup', o));
  }

    // ---------- trusted input (executed by the main process through CDP) ----------
  function trusted(msg) {
    try {
      if (globalThis.chrome && globalThis.chrome.runtime) {
        return Promise.resolve(globalThis.chrome.runtime.sendMessage(Object.assign({ action: 'TRUSTED_INPUT' }, msg)));
      }
    } catch (e) { /* fall through */ }
    return Promise.resolve({ ok: false, error: 'no main-process bridge' });
  }
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  async function clickTrusted(el) {
    if (!el || !el.getBoundingClientRect) return false;
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const res = await trusted({ op: 'click', x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height });
    return !!(res && res.ok);
  }

  // Click the field (real focus), then insert the text as trusted input.
  async function typeTrusted(el, text) {
    if (!el) return false;
    try { el.focus(); } catch (e) { }
    if (!(await clickTrusted(el))) return false;
    await pause(80 + Math.random() * 120);
    const res = await trusted({ op: 'type', text: String(text == null ? '' : text), replace: true });
    return !!(res && res.ok);
  }

  async function pressKeyTrusted(key) {
    const res = await trusted({ op: 'key', key: key });
    return !!(res && res.ok);
  }

  async function realClick(el) {
    if (await clickTrusted(el)) return true;
    // Fallback only if the main-process bridge failed: synthetic pointer sequence.
    const r = el.getBoundingClientRect();
    const o = {
      bubbles: true, cancelable: true, composed: true,
      clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2), button: 0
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

  // Heuristic send-button scoring, used only when adapter selectors miss.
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
    setNativeValue, typeInto, pressEnter, realClick, clickTrusted, typeTrusted, pressKeyTrusted,
    isDisabled, scoreSendButton,
    describeTree
  };
})();