// extension/dock-manager.js
// Runs on supported AI sites (same bundle as content-chat.js). It does nothing unless the
// background confirms THIS tab is the dock window. Then it drives the provider's project
// sidebar: find project -> create it if missing -> open it -> report progress.
// Provider specifics (selectors, button texts) live in adapter.dock in adapters.js.

(() => {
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

  function report(stage, detail) {
    log(stage + (detail ? ' - ' + detail : ''));
    try {
      const p = chrome.runtime.sendMessage({ action: 'DOCK_PROGRESS', stage: stage, detail: detail || '' });
      if (p && p.catch) p.catch(() => { });
    } catch (e) { /* extension context invalidated */ }
  }

  // ---------- project helpers ----------

  async function ensureSidebarOpen() {
    // 1. Wait for the sidebar to actually exist in the DOM (page might still be loading)
    const sidebarExists = await waitFor(() => document.querySelector('.sidebar-side'), 15000);
    if (!sidebarExists) {
        log('Sidebar did not appear in DOM after 15s');
        return false;
    }

    const sidebar = document.querySelector('.sidebar-side');
    const isCollapsed = sidebar && (
      sidebar.classList.contains('sidebar-hide-side') || 
      sidebar.classList.contains('sidebar-floating-collapse') ||
      sidebar.closest('.sidebar-floating-collapse')
    );

    if (isCollapsed) {
      const expandBtn = document.querySelector('.sidebar-side-fold-container-open');
      if (expandBtn) {
        log('Expanding sidebar via fold button');
        expandBtn.click();
        await sleep(1500); // Wait for CSS transition/animation
      }
    }

    // 2. Wait for the project list to be visible and populated
    const found = await waitFor(() => {
      const listWrapper = document.querySelector('.project-list-wrapper');
      // If the wrapper explicitly has the hidden class, it's not ready
      if (listWrapper && listWrapper.classList.contains('project-list-hidden')) return false;
      
      const items = document.querySelectorAll('.project-item-text');
      if (items.length > 0) {
          // Verify it's actually visible on screen (not just in DOM but display:none)
          const rect = items[0].getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) return true;
      }
      return false;
    }, 8000);
    
    return !!found;
  }

  function findProjectItem(name) {
    const want = norm(name);
    const items = document.querySelectorAll('.project-item');
    for (const item of items) {
      const textEl = item.querySelector('.project-item-text');
      if (textEl) {
        const text = norm(textEl.innerText || textEl.textContent);
        if (text === want) {
          // Return the safest click target: the left side (avoids the "..." menu on the right)
          return item.querySelector('.project-item-left') || item.querySelector('.project-item-header') || item;
        }
      }
    }
    return null;
  }

  // Innermost visible element whose (short) text matches `re`.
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

  // BEST EFFORT: the create-project UI could not be inspected, so this uses adapter selectors
  // first, then visible button text. If it fails, the DIAGNOSTICS lines say what to put in adapters.js.
  async function createProject(name) {
    const sidebar = document.querySelector('.sidebar-side') || document;

    // 1. Find and click "New Project"
    let trigger = null;
    const items = D.queryAll('.project-item');
    for (const item of items) {
        const textEl = item.querySelector('.project-item-text');
        if (textEl && /new\s+project/i.test(textEl.textContent)) {
            trigger = item.querySelector('.project-item-left') || item.querySelector('.project-item-header') || item;
            break;
        }
    }
    
    if (!trigger) trigger = findByText(/new\s+project/i, sidebar);
    if (!trigger) { warn('No "new project" control found'); return false; }

    log('Clicking new-project control:', (trigger.textContent || '').trim().slice(0, 40));
    trigger.click();
    await sleep(1000); // Wait for modal to render

    // 2. Wait for the modal input (check specific Qwen class first)
    const input = await waitFor(() => {
      const pnnInput = document.querySelector('.pnn-edit__input');
      if (pnnInput && D.isVisible(pnnInput)) return pnnInput;
      
      for (const sel of (PROJ.nameInput || [])) {
        const hit = D.queryAll(sel).find(el => D.isVisible(el));
        if (hit) return hit;
      }
      return null;
    }, 6000);
    if (!input) { warn('Project name field did not appear'); return false; }

    input.focus();
    
    // Aggressive React input setter
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    if (nativeSetter) nativeSetter.call(input, name);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: name, inputType: 'insertText' }));
    
    await sleep(800); // Wait for React state to update and enable the button

    // 3. Wait for the "Create project" button to become ENABLED
    const confirm = await waitFor(() => {
        const btns = D.queryAll('button');
        for (const b of btns) {
            const text = (b.textContent || '').trim();
            if (/create\s*project/i.test(text) && !D.isDisabled(b) && D.isVisible(b)) {
                return b;
            }
        }
        return null;
    }, 5000);

    if (confirm) {
        confirm.click();
    } else {
        warn('Confirm button did not enable, falling back to Enter');
        D.pressEnter(input);
    }

    await sleep(1500);
    return true;
  }

  function dumpDiagnostics(why) {
    try {
      const sb = DOCK.sidebar ? document.querySelector(DOCK.sidebar) : null;
      warn('DIAGNOSTICS (' + why + ')');
      warn('sidebar tree:', JSON.stringify(sb ? D.describeTree(sb, 4) : null));
      const texts = D.queryAll('button, [role="button"], a')
        .filter(D.isVisible)
        .map(b => (b.innerText || '').trim())
        .filter(t => t && t.length < 40);
      warn('visible button texts:', JSON.stringify(Array.from(new Set(texts)).slice(0, 60)));
    } catch (e) { }
  }

  // ---------- setup flow ----------

  async function setupOnce(project) {
    report('loading', 'Waiting for the chat page');
    const composer = await waitFor(() => D.firstVisible(S.composer), 40000);
    if (!composer) {
      dumpDiagnostics('no composer');
      report('failed', 'Chat input never appeared.');
      return;
    }
    if (!project) { report('ready', 'No project selected in Forge'); return; }
    if (!PROJ) { report('ready', adapter.name + ' has no project automation'); return; }

    report('selecting', 'Ensuring sidebar is open');
    const sidebarOpen = await ensureSidebarOpen();
    if (!sidebarOpen) {
        report('failed', 'Could not open sidebar to find projects.');
        return;
    }

    report('selecting', 'Looking for project "' + project + '"');
    let item = findProjectItem(project);
    
    if (!item) {
      report('creating', 'Creating project "' + project + '"');
      const created = await createProject(project);
      if (created) {
          item = await waitFor(() => findProjectItem(project), 10000);
      }
      if (!item) {
        dumpDiagnostics('create flow failed or project not listed');
        report('failed', 'Could not create or find project "' + project + '".');
        return;
      }
    }

    report('selecting', 'Opening project "' + project + '"');
    const before = location.href;
    // item is already the safe click target from findProjectItem
    item.click();
    
    const verified = await waitFor(() => {
      if (location.href !== before) return true;
      const cur = findProjectItem(project) || item;
      return /active|select|current|checked/i.test(String(cur.className || ''));
    }, 6000);

    if (!(await waitFor(() => D.firstVisible(S.composer), 15000))) {
      dumpDiagnostics('no composer after project click');
      report('failed', 'Project clicked, but no chat input appeared.');
      return;
    }
    report('ready', verified
      ? 'Project "' + project + '" is open and ready'
      : 'Clicked project "' + project + '" (composer ready)');
  }

  // Latest request wins; a request that arrives mid-run is executed right after.
  let running = false;
  let want = null;

  async function runSetup(project) {
    want = { project: project };
    if (running) return;
    running = true;
    try {
      while (want) {
        const w = want;
        want = null;
        try { await setupOnce(w.project); }
        catch (e) { warn('Setup error', e); report('failed', 'Dock error: ' + e.message); }
      }
    } finally { running = false; }
  }

  // ---------- wiring ----------

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.action === 'DOCK_SETUP') {
      runSetup(String(msg.project || ''));
      sendResponse({ ok: true }); // progress arrives later via DOCK_PROGRESS
    }
  });

  (async () => {
    let res = null;
    try { res = await chrome.runtime.sendMessage({ action: 'DOCK_HELLO', provider: adapter.id }); }
    catch (e) { return; }
    if (res && res.isDock) runSetup(String(res.project || ''));
  })();
})();