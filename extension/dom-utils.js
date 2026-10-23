// extension/dom-utils.js
// DOM primitives shared by the content script: visibility, ordered selector
// resolution, Markdown conversion, and provider-agnostic code-block extraction.
// No provider knowledge lives here; adapters supply the selector lists.

(function () {
  if (globalThis.__cockpitDomUtils) return;
  globalThis.__cockpitDomUtils = true;

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'SVG',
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
    if (bodies.length > 1) return bodies[bodies.length - 1];
    return null;
  }

  // --- NEW: Extract raw markdown from React state ---
  // Bypasses DOM virtualization by reading the raw string directly from React's internal state.
  function extractRawMarkdown(rootEl) {
    if (!rootEl) return null;

    // Walk up the DOM to find the React fiber key (it's often on a parent wrapper)
    let current = rootEl;
    let fiberKey = null;
    while (current && current !== document.documentElement) {
      fiberKey = Object.keys(current).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      if (fiberKey) break;
      current = current.parentElement;
    }
    if (!fiberKey) return null;

    let fiber = current[fiberKey];
    let depth = 0;
    const seen = new Set();

    while (fiber && depth < 150) {
      if (seen.has(fiber)) break;
      seen.add(fiber);

      const props = fiber.memoizedProps || fiber.pendingProps || {};
      for (const key of Object.keys(props)) {
        const val = props[key];
        if (typeof val === 'string' && val.length > 100) {
          // Heuristic: if it contains markdown code fences or our expected headers, it's the raw message
          if (val.includes('```') || val.includes('STATUS:') || val.includes('## ')) {
            return val;
          }
        }
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          for (const subKey of Object.keys(val)) {
            const subVal = val[subKey];
            if (typeof subVal === 'string' && subVal.length > 100) {
              if (subVal.includes('```') || subVal.includes('STATUS:')) {
                return subVal;
              }
            }
          }
        }
      }
      fiber = fiber.return;
      depth++;
    }
    return null;
  }

  // --- ROBUST React Fiber Extraction ---
  // Walks up the React tree from the <pre> tag to find the raw code string.
  // It looks for the longest multi-line string that isn't the full markdown document.
  function extractFullCodeFromFiber(preEl) {
    let current = preEl;
    let fiberKey = null;

    while (current && current !== document.documentElement) {
      fiberKey = Object.keys(current).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      if (fiberKey) break;
      current = current.parentElement;
    }
    if (!fiberKey) return null;

    let fiber = current[fiberKey];
    let depth = 0;
    let bestMatch = null;
    let maxLen = 0;

    while (fiber && depth < 60) {
      const props = fiber.memoizedProps || fiber.pendingProps || {};

      for (const key in props) {
        const val = props[key];

        // Handle string props
        if (typeof val === 'string' && val.length > maxLen) {
          // Must not be the full markdown document
          if (!val.includes('```') && !val.includes('STATUS:') && !val.startsWith('<!DOCTYPE')) {
            // Prefer multi-line, but accept long single-line if it's the only option
            if (val.includes('\n') || val.length > 100) {
              bestMatch = val;
              maxLen = val.length;
            }
          }
        }

        // Handle array of strings (sometimes lines are passed as an array)
        if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'string') {
          const joined = val.join('\n');
          if (joined.length > maxLen) {
            if (!joined.includes('```') && !joined.startsWith('<!DOCTYPE')) {
              bestMatch = joined;
              maxLen = joined.length;
            }
          }
        }
      }

      fiber = fiber.return;
      depth++;
    }

    return bestMatch;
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
      // Method 1: Robust React Fiber Prop Extraction
      const fullCode = extractFullCodeFromFiber(pre);
      if (fullCode && fullCode.length > 10) {
        return { lang: lang, code: fullCode.replace(/\s+$/, ''), gutterStripped: 0, usedBody: true };
      }

      // Method 2: Monaco Global API (Fallback)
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
    let out = '';

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) { out += node.textContent; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const el = node;
      if (SKIP_TAGS.has(el.tagName)) return;
      if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return;

      const cls = typeof el.className === 'string' ? el.className : '';
      if (NOISE_CLASS.test(cls)) return;

      if (el.tagName === 'PRE') {
        const block = extractCodeBlock(el, selectors);
        // Ensure we have clean newlines
        const cleanCode = block.code.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n');
        out += '\n\n```' + (block.lang || '') + '\n' + cleanCode + '\n```\n\n';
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
    extractRawMarkdown, // <-- ADD THIS LINE
    setNativeValue, typeInto, pressEnter, isDisabled, scoreSendButton,
    describeTree
  };
})();