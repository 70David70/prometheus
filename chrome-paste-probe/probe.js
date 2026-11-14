// Diagnostic probe v2. Only PASTES into the box; never sends.
(() => {
  if (window.__pasteProbe) return;
  window.__pasteProbe = true;
  const log = (...a) => console.log('[paste-probe]', ...a);
  log('attached on', location.host);

  // Distinguish H1: is the paste event trusted?
  document.addEventListener('paste', (e) => {
    let len = -1;
    try { len = (e.clipboardData ? e.clipboardData.getData('text/plain') : '').length; } catch (_) {}
    log('paste event isTrusted=', e.isTrusted, 'textLen=', len);
  }, true);

  const SINGLE = 'PASTE PROBE ' + 'x'.repeat(1500);
  // Realistic multi-line prompt (>1000 chars) to test H2.
  const MULTI = [
    'STATUS: READY',
    '',
    'SUMMARY: Realistic multi-line paste probe to test whether DeepSeek',
    'converts a long structured paste into an attachment chip.',
    '',
    'PLAN STEP: Verify paste handling only. Do not execute anything.',
    '',
    'ASSUMPTIONS / UNVERIFIED:',
    '- The chip may depend on multi-line structure rather than length alone.',
    '- The chip may depend on the paste event being trusted.',
    '',
    'VERIFICATION: Observe whether an attachment chip appears after this paste.',
    '',
    'MACHINE BLOCK:',
    '```agent-state',
    '{ "status": "READY", "next_action": "observe chip", "files": [], "commands": [] }',
    '```',
    '',
    'Additional padding line to exceed the threshold. '.repeat(30)
  ].join('\n');

  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;bottom:12px;right:12px;z-index:999999;display:flex;gap:6px;';
  const mk = (label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'padding:6px 10px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;cursor:pointer;';
    b.addEventListener('click', fn);
    bar.appendChild(b);
  };
  document.body.appendChild(bar);

  const composer = () =>
    document.querySelector('textarea[placeholder*="DeepSeek"], textarea, div[contenteditable="true"]');

  function watchChip(tag) {
    const sel = '.ds-animated-size-item, [class*="animated-size"]';
    const check = () => {
      const chip = document.querySelector(sel);
      const btn = Array.from(document.querySelectorAll('button')).slice(0, 200)
        .find(b => /paste original/i.test(b.textContent || ''));
      return chip || btn || null;
    };
    if (check()) { log(tag, 'CHIP PRESENT immediately'); return; }
    let done = false;
    const mo = new MutationObserver(muts => {
      if (done) return;
      for (const m of muts) for (const n of m.addedNodes) {
        if (!(n instanceof Element)) continue;
        if (n.matches(sel) || n.querySelector(sel) || /paste original/i.test(n.textContent || '')) {
          done = true; log(tag, 'CHIP APPEARED -> paste accepted as chip'); mo.disconnect(); return;
        }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => { if (!done) { done = true; mo.disconnect(); log(tag, 'no chip after 5s'); } }, 5000);
  }

  async function execPaste(tag, text) {
    const el = composer(); if (!el) { log('no composer found'); return; }
    el.focus();
    try { await navigator.clipboard.writeText(text); } catch (e) { log(tag, 'clipboard write failed:', e.message); }
    const ok = document.execCommand('paste');
    log(tag, 'execCommand(paste) returned', ok);
    setTimeout(() => {
      const v = (el.value !== undefined ? el.value : el.textContent) || '';
      log(tag, 'composer length now', v.length);
    }, 300);
    watchChip(tag);
  }

  mk('A: single-line', () => execPaste('A', SINGLE));
  mk('C: multi-line', () => execPaste('C', MULTI));
  mk('B: synthetic', () => {
    const el = composer(); if (!el) { log('no composer found'); return; }
    el.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', SINGLE);
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    log('B synthetic dispatched; defaultPrevented=', ev.defaultPrevented);
    watchChip('B');
  });
})();