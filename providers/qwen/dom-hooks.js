// providers/qwen/dom-hooks.js
// Qwen-specific page hooks. Runs after adapter.js (see build-ai-preload.js).
//
// A new Qwen chat always starts at the same URL for a given project. We do not
// guess that URL: the first time we probe a project's page while it shows no
// replies, we RECORD the URL. A later probe that sees the same URL = new chat.
(function () {
  const adapter = globalThis.CockpitAdapters.find(a => a.id === 'qwen');
  if (!adapter) return;

  const KEY = 'prometheus:landing-url:';
  const here = () => location.origin + location.pathname;   // ignore ?query and #hash

  function readSaved(key) { try { return localStorage.getItem(key) || ''; } catch (e) { return ''; } }
  function writeSaved(key, v) { try { localStorage.setItem(key, v); return true; } catch (e) { return false; } }

  function detectSession(ctx) {
    const { assistantRoots, log, project } = ctx;
    if (!project) return { newSession: false, detail: 'no project selected' };

    const key = KEY + project;
    const url = here();
    const saved = readSaved(key);
    const empty = assistantRoots().length === 0;

    if (!saved) {
      if (!empty) return { newSession: false, detail: 'no landing URL recorded yet; page already has replies' };
      if (!writeSaved(key, url)) return { newSession: false, detail: 'could not store the landing URL' };
      log('Recorded new-chat URL for project "' + project + '": ' + url);
      return { newSession: true, detail: 'recorded landing URL ' + url };
    }
    return { newSession: url === saved, detail: 'url=' + url + ' recorded=' + saved };
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function until(fn, ms, step) {
    const end = Date.now() + ms;
    while (Date.now() < end) { let v = null; try { v = fn(); } catch (e) { } if (v) return v; await sleep(step || 100); }
    return null;
  }
  const low = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const vis = (D, el) => { try { return D.isVisible(el); } catch (e) { return false; } };

  // ---- page info: the open chat's title in the sidebar and the model in the selector (polled by content-chat) ----
  const TITLE_SELECTORS = [
    '.chat-item-drag-active .chat-item-title-text',
    'a[aria-label="chat-item"].chat-item-drag-active .chat-item-title-text',
    '.project-chat-item-selected .project-chat-item-title-text',        // UNVERIFIED: selected class of the project chat list
    '.project-chat-item[class*="active"] .project-chat-item-title-text' // UNVERIFIED
  ];

  function pageInfo(ctx) {
    const D = ctx.D;
    let title = '';
    for (const sel of TITLE_SELECTORS) {
      const hit = D.queryAll(sel).find((el) => vis(D, el));
      if (hit) { title = String(hit.textContent || '').replace(/\s+/g, ' ').trim(); if (title) break; }
    }
    const m = D.queryAll('.wms-trigger__text').find((el) => vis(D, el));
    return { title, model: m ? String(m.textContent || '').trim() : '' };
  }

  // ---- model selection ----
  function hover(el) {   // synthetic sequence, for a page without the trusted bridge
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const t of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) {
      try { el.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, Object.assign({ pointerId: 1, pointerType: 'mouse' }, o)) : new MouseEvent(t, o)); } catch (e) { }
    }
  }
  const closeMenus = () => { try { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); } catch (e) { } };

  const CLOSE_SEL = '.ant-modal-close, .ant-drawer-close, [aria-label*="close" i], [class*="close-btn"], [class*="close-icon"], [class*="closeBtn"]';
  const OVERLAY_SEL = '[role="dialog"], .ant-modal-wrap, .ant-drawer, [class*="modal"], [class*="dialog"], [class*="popup"], [class*="overlay"], [class*="mask"]';

  // What sits on top of the middle of `el` (null = `el` itself is on top).
  function coverOf(el) {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return (!top || el.contains(top) || top.contains(el)) ? null : top;
  }

  // A promotional pop-up (or any overlay) can sit on top of the selector. Close it the way a person would.
  // Only a close button inside the covering overlay is clicked, never one elsewhere on the page.
  async function clearCover(D, el) {
    for (let i = 0; i < 3; i++) {
      const cover = coverOf(el);
      if (!cover) return { ok: true };
      let root = cover.closest(OVERLAY_SEL) || cover;
      if (root.contains(el)) root = cover;
      const close = D.queryAll(CLOSE_SEL, root).find((c) => vis(D, c)) || (cover.matches && cover.matches(CLOSE_SEL) ? cover : null);
      if (close) await D.realClick(close);
      else for (const t of [document, cover]) { try { t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })); } catch (e) { } }
      await sleep(500);
    }
    const cover = coverOf(el);
    return cover ? { ok: false, by: (cover.tagName + '.' + (typeof cover.className === 'string' ? cover.className : '')).slice(0, 120) } : { ok: true };
  }

  async function selectModel(ctx, want) {
    const D = ctx.D;
    const target = low(want);
    if (!target) return { ok: false, error: 'No model was named.' };
    const triggerText = () => { const el = D.queryAll('.wms-trigger__text').find((e) => vis(D, e)); return el ? String(el.textContent || '').trim() : ''; };
    if (low(triggerText()) === target) return { ok: true, model: triggerText(), unchanged: true };

    const trigger = D.queryAll('.wms-trigger').find((e) => vis(D, e));
    if (!trigger) return { ok: false, error: 'The model selector was not found on the page.' };

    const options = () => D.queryAll('.wms-list__item[role="option"]').filter((e) => vis(D, e));
    const nameOf = (o) => { const n = o.querySelector('.wms-list__name-text'); return n ? String(n.textContent || '').trim() : ''; };
    const findOpt = () => options().find((o) => low(nameOf(o)) === target);

    let cover = await clearCover(D, trigger);
    let opened = false;
    for (let i = 0; i < 2 && !opened; i++) {
      await D.realClick(trigger);
      opened = !!(await until(() => options().length, 3000, 100));
      if (!opened) cover = await clearCover(D, trigger);   // the click may have hit a pop-up instead
    }
    if (!opened) {
      closeMenus();
      return { ok: false, error: 'The model list did not open' + (cover.ok ? '.' : ' (something covers the selector: ' + cover.by + ').') };
    }

    // Not in the main list: it may be under "Expand more models", which opens on hover.
    let opt = findOpt();
    let sawMore = false;
    for (let attempt = 0; attempt < 3 && !opt; attempt++) {
      const more = D.queryAll('.wms-more-entry').find((e) => vis(D, e));
      if (!more) break;
      sawMore = true;
      const holder = more.closest('.ant-dropdown-trigger') || more;
      if (typeof D.hoverTrusted === 'function') await D.hoverTrusted(holder);   // a real mouse move: hover menus ignore synthetic events
      hover(holder); hover(more);                                              // and the synthetic sequence, for a page without the bridge
      opt = await until(findOpt, 1800, 100);
      if (!opt && attempt === 1) { await D.realClick(more); opt = await until(findOpt, 1500, 100); }   // some builds open it on click
    }
    if (!opt) {
      const seen = options().map(nameOf).filter(Boolean);
      closeMenus();
      return { ok: false, error: 'The AI page has no model called "' + want + '". It offers: ' + (seen.join(', ') || 'nothing visible') +
        (sawMore ? '' : ' (no "Expand more models" entry was found)') + '.' };
    }

    if (typeof D.hoverTrusted === 'function') await D.hoverTrusted(opt);   // travel into the pop-up so it stays open
    await D.realClick(opt);
    let done = await until(() => low(triggerText()) === target, 4000, 100);
    if (!done) { try { opt.click(); } catch (e) { } done = await until(() => low(triggerText()) === target, 3000, 100); }
    if (!done) { closeMenus(); return { ok: false, error: 'The AI page did not switch to "' + want + '".' }; }
    return { ok: true, model: triggerText() };
  }

  adapter.hooks = Object.assign(adapter.hooks || {}, { detectSession, pageInfo, selectModel });
})();