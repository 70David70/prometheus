(() => {
  if (window.__cockpitChatLoaded) return;
  window.__cockpitChatLoaded = true;

  const adapters = window.CockpitAdapters || [];
  const host = location.hostname;
  const adapter = adapters.find(a => a.hostTest && a.hostTest.test(host)) || adapters[0] || {};

  const log = (...a) => console.log('%c[Cockpit]', 'color:#3b82f6;font-weight:700', ...a);
  const warn = (...a) => console.warn('[Cockpit]', ...a);

  const STABLE_POLLS = 5;   // 5 x 800ms of no change = finished
  const POLL_MS = 800;
  const MAX_WAIT_MS = 5 * 60 * 1000;

  log('Attached to', host, 'using adapter:', adapter.id);

  // ---------- helpers ----------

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

  function findInput() {
    const sels = adapter.input || ['textarea', '[contenteditable="true"]'];
    for (const s of sels) {
      let all;
      try { all = Array.from(document.querySelectorAll(s)); } catch (e) { continue; }
      const vis = all.filter(isVisible);
      if (vis.length) {
        log('Input found via selector:', s);
        return vis[0];
      }
    }
    return null;
  }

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
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
  }

  function scoreButton(b) {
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

    if (b.disabled) s -= 10000;
    if (b.getAttribute('aria-disabled') === 'true') s -= 10000;
    return s;
  }

  function findSendButton() {
    const scopes = adapter.sendScopes || ['body'];
    for (const scopeSel of scopes) {
      const scope = document.querySelector(scopeSel);
      if (!scope) continue;
      const buttons = Array.from(scope.querySelectorAll('button')).filter(isVisible);
      let best = null, bestScore = 0;
      for (const b of buttons) {
        const sc = scoreButton(b);
        if (sc > bestScore) { best = b; bestScore = sc; }
      }
      if (best && bestScore >= 25) {
        log('Send button found in', scopeSel, 'score', bestScore, best.getAttribute('aria-label') || best.className);
        return best;
      }
    }
    return null;
  }

  function pressEnter(el) {
    const o = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent('keydown', o));
    el.dispatchEvent(new KeyboardEvent('keypress', o));
    el.dispatchEvent(new KeyboardEvent('keyup', o));
  }

  // ---------- DOM -> Markdown (preserves ``` fences) ----------

  const SKIP_TAGS = /^(SCRIPT|STYLE|SVG|BUTTON|IMG|VIDEO|AUDIO|IFRAME|NOSCRIPT|INPUT|SELECT)$/;

  function domToMarkdown(root) {
    let out = '';
    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) { out += node.textContent; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const el = node;
      if (SKIP_TAGS.test(el.tagName)) return;

      const cls = (typeof el.className === 'string' ? el.className : '').toLowerCase();
      if (/action|toolbar|feedback|copy-btn|operate|regenerate|like-btn/.test(cls)) return;

      if (el.tagName === 'PRE') {
        const code = el.querySelector('code');
        let lang = '';
        if (code) {
          const m = (code.className || '').toString().match(/language-([\w+#.-]+)/);
          if (m) lang = m[1];
        }
        const text = (code || el).innerText.replace(/\s+$/, '');
        out += '\n\n```' + lang + '\n' + text + '\n```\n\n';
        return;
      }

      if (el.tagName === 'BR') { out += '\n'; return; }

      const isBlock = /^(DIV|P|SECTION|ARTICLE|LI|UL|OL|TABLE|TR|BLOCKQUOTE|H[1-6])$/.test(el.tagName);
      const hMatch = el.tagName.match(/^H([1-6])$/);
      if (isBlock) out += '\n';
      if (hMatch) out += '#'.repeat(Number(hMatch[1])) + ' ';
      if (el.tagName === 'LI') out += '- ';

      for (const c of el.childNodes) walk(c);

      if (isBlock) out += '\n';
    }
    walk(root);
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function findMessageBlocks() {
    const sels = adapter.messages || [];
    for (const s of sels) {
      let els;
      try { els = Array.from(document.querySelectorAll(s)).filter(isVisible); } catch (e) { continue; }
      // ignore anything inside the composer
      els = els.filter(el => !el.closest('.message-input, .message-input-wrapper, form'));
      if (els.length) return { els, via: s };
    }
    return { els: [], via: null };
  }

  function lastText() {
    const { els } = findMessageBlocks();
    if (!els.length) return '';
    return els[els.length - 1].innerText || '';
  }

  function scrape() {
    const { els, via } = findMessageBlocks();
    if (!els.length) {
      warn('No assistant message container found. Adapter:', adapter.id);
      return { text: '', via: null };
    }
    const last = els[els.length - 1];
    const text = domToMarkdown(last);
    log('Scraped via', via, '| length', text.length);
    console.log('--- scraped preview ---\n' + text.slice(0, 400) + '\n-----------------------');
    return { text, via };
  }

  // ---------- completion watcher ----------

  let watcher = null;

  function startWatching(baseline) {
    if (watcher) clearInterval(watcher);

    let last = baseline;
    let stable = 0;
    const started = Date.now();

    watcher = setInterval(() => {
      const now = lastText();
      const elapsed = Date.now() - started;

      if (now && now !== last) {
        last = now;
        stable = 0;
      } else if (now && now === last && now !== baseline) {
        stable++;
      }

      const stopBtn = (adapter.stop || []).some(sel => {
        try { return Array.from(document.querySelectorAll(sel)).some(isVisible); } catch (e) { return false; }
      });

      const settled = stable >= STABLE_POLLS && !stopBtn && elapsed > 3000;
      const timedOut = elapsed > MAX_WAIT_MS;

      if (settled || timedOut) {
        clearInterval(watcher);
        watcher = null;
        const { text } = scrape();
        if (!text) {
          warn('Scrape produced empty text. Check the console for the container selector.');
          return;
        }
        chrome.runtime.sendMessage({ action: 'RESPONSE_SCRAPED', text: text, source: adapter.id });
        log('Response sent back to Cockpit.');
      }
    }, POLL_MS);
  }

  // ---------- injector ----------

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.action !== 'INJECT_PROMPT') return;

    const input = findInput();
    if (!input) {
      sendResponse({ ok: false, error: 'Could not find the chat input box on ' + host });
      return;
    }

    const baseline = lastText();
    typeInto(input, msg.prompt);

    setTimeout(() => {
      const btn = findSendButton();
      if (btn) {
        btn.click();
        log('Clicked send button.');
      } else {
        warn('No send button found — falling back to Enter key.');
        pressEnter(input);
      }

      setTimeout(() => {
        const remaining = (input.value || input.textContent || '').trim();
        if (remaining.length > 0) {
          warn('Composer was NOT cleared. The message may not have sent.');
          sendResponse({ ok: false, error: 'Typed the prompt but could not send it. Check the Qwen tab.' });
          return;
        }
        log('Message sent. Watching for the response…');
        startWatching(baseline);
        sendResponse({ ok: true, usedButton: !!btn });
      }, 1500);
    }, 250);

    return true; // async sendResponse
  });
})();