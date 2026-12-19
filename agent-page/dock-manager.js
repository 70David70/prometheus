// agent-page/dock-manager.js
(() => {
  if (window.top !== window) return;   // run only in the main page, not in iframes
  if (globalThis.__cockpitDockManagerLoaded) return;
  globalThis.__cockpitDockManagerLoaded = true;

  const D = globalThis.CockpitDOM;
  const adapter = (globalThis.CockpitAdapters || []).find(a => a.hostTest && a.hostTest.test(location.hostname));
  if (!D || !adapter || !adapter.dock) return;

  const DOCK = adapter.dock;
  const PROJ = DOCK.project || null;
  const S = adapter.selectors || {};

  const log = (...a) => console.log('%c[Prometheus Dock]', 'color:#10b981;font-weight:700', ...a);
  const warn = (...a) => console.warn('[Prometheus Dock]', ...a);

  const humanSleep = (min, max) => new Promise(r => setTimeout(r, min + Math.random() * (max - min)));
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

  async function waitFor(fn, timeoutMs, stepMs) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      let v = null;
      try { v = fn(); } catch (e) { }
      if (v) return v;
      await sleep(stepMs || 250);
    }
    return null;
  }

  let softFail = false, lastSoftFail = '';
  function report(stage, detail) {
    if (stage === 'failed' && softFail) { lastSoftFail = detail || 'failed'; log('(will retry) ' + detail); return; }
    log(stage + (detail ? ' - ' + detail : ''));
    try {
      const p = chrome.runtime.sendMessage({ action: 'DOCK_PROGRESS', stage: stage, detail: detail || '' });
      if (p && p.catch) p.catch(() => { });
    } catch (e) { }
  }

    async function ensureSidebarOpen() {
    const sidebarExists = await waitFor(() => document.querySelector(DOCK.sidebar), 15000);
    if (!sidebarExists) return false;

    await humanSleep(800, 1500);
    const sidebar = document.querySelector(DOCK.sidebar);
    const isCollapsed = sidebar && (
      (DOCK.sidebarCollapsed || []).some(c => sidebar.classList.contains(c) || sidebar.closest('.' + c))
    );

    if (isCollapsed) {
      const expandBtn = document.querySelector(DOCK.expandButton);
      if (expandBtn) {
        await realClick(expandBtn);
        await humanSleep(1200, 2000);
      }
    }

    const found = await waitFor(() => {
      const listWrapper = document.querySelector(DOCK.projectListWrapper);
      if (listWrapper && listWrapper.classList.contains(DOCK.projectListHidden)) return false;
      const items = document.querySelectorAll(PROJ.itemText);
      if (items.length > 0) {
        const rect = items[0].getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return true;
      }
      return false;
    }, 10000);
    return !!found;
  }

  const isCreateRow = (item) => {
    try { return !!(PROJ.createRow && item.matches(PROJ.createRowSelectorOverride || PROJ.createRow)); } catch (e) { return false; }
  };

  function findProjectItem(name) {
    const want = norm(name);
    const items = document.querySelectorAll(PROJ.item);
    for (const item of items) {
      if (isCreateRow(item)) continue;
      const textEl = item.querySelector(PROJ.itemText);
      if (textEl && norm(textEl.textContent) === want) return item;
    }
    return null;
  }

  function isProjectSelected(name) {
    const want = norm(name);
    const items = document.querySelectorAll(PROJ.item);
    for (const item of items) {
      if (isCreateRow(item)) continue;
      const textEl = item.querySelector(PROJ.itemText);
      const headerEl = item.querySelector(PROJ.itemHeader);
      if (textEl && headerEl && norm(textEl.textContent) === want) {
        return headerEl.classList.contains(PROJ.selectedClass);
      }
    }
    return false;
  }

  // Click like a real user. The events go to the element itself and bubble up to its parents,
  // so it works no matter which parent (row, header, ...) owns the click handler.
  // Only ONE click is sent, so a toggle can not be switched twice.
  async function realClick(el) {
    if (!el) return false;
    // D.clickTrusted is not exported. D.realClick tries a trusted click and falls back to synthetic by itself.
    try { return await D.realClick(el); } catch (e) { }
    // last resort: synthetic sequence below
    const r = el.getBoundingClientRect();
    const base = {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: Math.round(r.left + r.width / 2),
      clientY: Math.round(r.top + r.height / 2),
      button: 0
    };
    const ptr = { pointerId: 1, pointerType: 'mouse', isPrimary: true };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...base, ...ptr, buttons: 1 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...base, buttons: 1, detail: 1 }));
    el.dispatchEvent(new PointerEvent('pointerup', { ...base, ...ptr, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mouseup', { ...base, buttons: 0, detail: 1 }));
    el.dispatchEvent(new MouseEvent('click', { ...base, buttons: 0, detail: 1 }));
    return true;
  }

    // Parts of a project row that can take the click, innermost first
  function clickTargets(row) {
    const list = [
      row.querySelector(PROJ.itemText),
      row.querySelector(PROJ.itemLeft),
      row.querySelector(PROJ.itemHeader),
      row
    ];
    return list.filter((el, i) => el && list.indexOf(el) === i);
  }

  // "New Project" is also a .project-item, so the list can look ready while your real projects
  // are still loading. Say "missing" only after the list has stopped changing for a while.
  async function waitForProjectItem(name, timeoutMs) {
    const start = Date.now();
    let lastCount = -1;
    let stableSince = start;
    while (Date.now() - start < timeoutMs) {
      const item = findProjectItem(name);
      if (item) return item;
      const count = document.querySelectorAll(PROJ.item).length;
      if (count !== lastCount) { lastCount = count; stableSince = Date.now(); }
      else if (Date.now() - start > 6000 && Date.now() - stableSince > 4000) return null;
      await sleep(300);
    }
    return findProjectItem(name);
  }

  function findByText(re, root) {
    const out = [];
    for (const el of D.queryAll('button, [role="button"], a, li, div, span', root || document)) {
      const raw = el.textContent || '';
      if (raw.length > 60) continue;
      if (!re.test(norm(raw))) continue;
      if (D.isVisible(el)) out.push(el);
    }
    out.sort((a, b) => (a.textContent || '').length - (b.textContent || '').length);
    return out[0] || null;
  }

    async function createProject(name) {
    const sidebar = document.querySelector(DOCK.sidebar) || document;
    await humanSleep(500, 1000);
    let trigger = null;
    const createRow = PROJ.createRow ? D.queryAll(PROJ.createRow)[0] : null;
    if (createRow) trigger = createRow.querySelector(PROJ.itemLeft) || createRow.querySelector(PROJ.itemHeader) || createRow;
    const items = trigger ? [] : D.queryAll(PROJ.item);
    for (const item of items) {
      const textEl = item.querySelector(PROJ.itemText);
      if (textEl && (PROJ.createText || /new\s+project/i).test(textEl.textContent)) {
        trigger = item.querySelector(PROJ.itemLeft) || item.querySelector(PROJ.itemHeader) || item;
        break;
      }
    }
    if (!trigger) trigger = findByText(PROJ.createText || /new\s+project/i, sidebar);
    if (!trigger) return false;

    await realClick(trigger);
    await humanSleep(1000, 1800);

    const input = await waitFor(() => {
      for (const sel of (PROJ.nameInput || [])) {
        const hit = D.queryAll(sel).find(el => D.isVisible(el));
        if (hit) return hit;
      }
      return null;
    }, 6000);
    if (!input) return false;

    await humanSleep(300, 600);
    // typeTrusted(text) types into the FOCUSED field: focus it first, then check that the name arrived.
    await realClick(input);
    input.focus();
    await sleep(150);
    let typed = false;
    try { typed = await D.typeTrusted(name); } catch (e) { }
    if (!typed || String(input.value || '').trim() !== name) {
      log('Trusted typing did not fill the name box; using synthetic typing');
      // fallback: synthetic typing
      input.focus();
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      if (nativeSetter) nativeSetter.call(input, name);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    await humanSleep(1000, 2000);

    const confirm = await waitFor(() => {
      const btns = D.queryAll('button');
      for (const b of btns) {
        const text = (b.textContent || '').trim();
        if (/^(create(\s*project)?|confirm|ok)$/i.test(text) && !D.isDisabled(b) && D.isVisible(b)) return b;
      }
      return null;
    }, 5000);

    if (confirm) {
      await humanSleep(200, 500);
      await realClick(confirm);
    } else {
      D.pressEnter(input);
    }
    await humanSleep(1500, 2500);
    return true;
  }

  async function setupOnce(project, force) {
    report('loading', 'Waiting for the chat page to settle');
    const composer = await waitFor(() => D.firstVisible(S.composer), 40000);
    if (!composer) { report('failed', 'Chat input never appeared.'); return; }
    if (!project) { report('ready', 'No project selected in Forge'); return; }
        if (!PROJ) { report('ready', adapter.name + ' has no project automation'); return; }

    await humanSleep(300, 600);
    report('selecting', 'Ensuring sidebar is open');
        if (!(await ensureSidebarOpen())) { report('failed', 'Could not open sidebar.'); return; }
    await humanSleep(200, 400);

    report('selecting', 'Looking for project "' + project + '"');
    let item = await waitForProjectItem(project, 15000);
    if (!item) {
      report('creating', 'Creating project "' + project + '"');
      if (await createProject(project)) item = await waitFor(() => findProjectItem(project), 10000);
      if (!item) { report('failed', 'Could not create or find project.'); return; }
    }

    if (isProjectSelected(project) && !force) {
    report('ready', 'Project "' + project + '" is already open and ready');
    return;
    }
    if (isProjectSelected(project) && force) {
    // New Forge chat while already in this project: re-open it to reach the new-chat landing.
    report('selecting', 'Re-opening project "' + project + '" for a fresh chat');
    const beforeUrl0 = location.href;
    const row0 = findProjectItem(project);
    const target0 = row0 && (row0.querySelector(PROJ.itemText) || row0);
    if (target0) await realClick(target0);
    const fresh = await waitFor(() => location.href !== beforeUrl0 || D.collectVisible(S.assistantRoot).length === 0, 5000, 150);
    if (fresh) report('ready', 'Project "' + project + '" is open and ready');
    else report('failed', 'Re-opening the project did not return to a new chat.');
    return;
    }

        report('selecting', 'Opening project "' + project + '"');
    await humanSleep(150, 300);
    const beforeUrl = location.href;

    // Click each part of the row (innermost first) until the project becomes active
    let selected = false;
    for (let i = 0; i < 4 && !selected; i++) {
      const row = findProjectItem(project);            // look it up again, the list may re-render
      const target = row && clickTargets(row)[i];
      if (!target) break;
      await realClick(target);
      selected = !!(await waitFor(() => isProjectSelected(project) || location.href !== beforeUrl, 3500, 150));
      log('Click attempt ' + (i + 1) + ' on .' + String(target.className).split(' ')[0] + ' -> ' + (selected ? 'worked' : 'no effect'));
    }

    if (!selected) {
      const row = findProjectItem(project) || item;
      const box = row.getBoundingClientRect();
      const covering = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      warn('Project row HTML:', row.outerHTML.slice(0, 1500));
      warn('Element on top of the row:', covering ? covering.outerHTML.slice(0, 300) : null);
      report('failed', 'Clicked the project but it did not become active (details in the page console).');
      return;
    }

        if (!(await waitFor(() => D.firstVisible(S.composer), 15000))) {
      report('failed', 'Project selected, but no chat input appeared.');
      return;
    }
    await humanSleep(200, 400);
    report('ready', 'Project "' + project + '" is open and ready');
  }

  let running = false;
  let want = null;

  async function runSetup(project, force) {
  want = { project: project, force: !!force };
  if (running) return;
    running = true;
    try {
      while (want) {
        const w = want;
        want = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
          softFail = attempt < 3;
          lastSoftFail = '';
          try { await setupOnce(w.project, w.force); }
          catch (e) { report('failed', 'Dock error: ' + e.message); }
          if (!lastSoftFail) break;      // finished, or the final failure was reported
          if (want) break;               // a newer request arrived: run that instead
          report('loading', 'Page still settling, trying again (' + attempt + '/3)');
          await sleep(3000 * attempt);
        }
        softFail = false;
      }
    } finally { running = false; }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.action === 'DOCK_SETUP') {
    runSetup(String(msg.project || ''), !!msg.force);
    sendResponse({ ok: true });
    }
  });

  (async () => {
    try { await chrome.runtime.sendMessage({ action: 'DOCK_HELLO', provider: adapter.id }); } catch (e) { }
  })();
})();