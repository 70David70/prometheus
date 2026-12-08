// forge/js/ui/updater.js — GitHub update checks (stage A: check + notify).
// Talks to the bridge's /update/* routes. The GitHub token lives bridge-side;
// this module never sees it (Settings sends it once; status only has hasToken).
import { $, toast } from './dom.js';
import { bridgeSettings, bridgeHeaders } from '../agent/bridge.js';
import { notify } from './prefs.js';

const DISMISS_KEY = 'prometheus-update-dismissed';
let wired = false;

async function api(path, body) {
  const res = await fetch(bridgeSettings.url + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: bridgeHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

export async function getUpdateStatus() { return api('/update/status'); }
export async function saveUpdateConfig(cfg) { return api('/update/config', cfg); }

// manual=true always hits GitHub; manual=false is the startup check (server-throttled).
export async function checkForUpdates(manual) {
  const data = await api('/update/check', { auto: !manual });
  if (data.skipped) return data.reason === 'throttled' ? (data.last || null) : null;
  return data.result || null;
}

// opts.force: a manual "Check now" always shows the card. The stored dismissal
// (Later) only suppresses the AUTOMATIC startup card, never an explicit check.
export function showUpdateCard(result, opts) {
  const host = $('chatActionHost');
  if (!host || !result || !result.ok || result.newer !== true) return;
  if (opts && opts.force) {
    const old = $('updateCard');
    if (old) old.remove();   // re-show at the top so the chat scrolls to it
  } else {
    if ($('updateCard')) return;
    try { if (localStorage.getItem(DISMISS_KEY) === result.latest) return; } catch (e) { }
  }
  const card = document.createElement('div');
  card.className = 'action-card';
  card.id = 'updateCard';
  const title = document.createElement('div');
  title.className = 'action-card-title';
  title.textContent = 'Prometheus ' + result.latest + ' is available';
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.style.margin = '0 0 6px';
  hint.textContent = 'You are running ' + result.current + '. Release notes:';
  card.append(title, hint);
  if (result.notes) {
    const notes = document.createElement('pre');
    notes.className = 'ev-detail';
    notes.style.whiteSpace = 'pre-wrap';
    notes.textContent = result.notes.slice(0, 600);   // release text is untrusted: textContent only
    card.appendChild(notes);
  }
  const buttons = document.createElement('div');
  buttons.className = 'action-card-buttons';
  const later = document.createElement('button');
  later.textContent = 'Later';
  later.addEventListener('click', () => {
    try { localStorage.setItem(DISMISS_KEY, result.latest); } catch (e) { }
    card.remove();
  });
  const view = document.createElement('button');
  view.className = result.hasBundle ? '' : 'btn-primary';
  view.textContent = 'View release';
  view.addEventListener('click', () => {
    // Untrusted URL from the API response: only ever open github.com over https.
    if (/^https:\/\/github\.com\//.test(String(result.releaseUrl || ''))) {
      window.open(result.releaseUrl, '_blank', 'noopener');
    }
  });
  buttons.append(later, view);
  if (result.hasBundle) {
    const upd = document.createElement('button');
    upd.className = 'btn-primary';
    upd.textContent = 'Update now…';
    upd.addEventListener('click', () => { card.remove(); showUpdateConsent(result); });
    buttons.append(upd);
  }
  card.appendChild(buttons);
  host.insertBefore(card, host.firstChild);
  notify('Prometheus update available', 'Version ' + result.latest + ' is on GitHub.');
}

const APPLY_SEEN_KEY = 'prometheus-update-apply-seen';

function cardShell(id, titleText) {
  const host = $('chatActionHost');
  if (!host) return null;
  const old = $(id); if (old) old.remove();
  const card = document.createElement('div');
  card.className = 'action-card';
  card.id = id;
  const title = document.createElement('div');
  title.className = 'action-card-title';
  title.textContent = titleText;
  card.appendChild(title);
  host.insertBefore(card, host.firstChild);
  return card;
}

function showUpdateConsent(result) {
  const card = cardShell('updateConsentCard', 'Install Prometheus ' + result.latest + '?');
  if (!card) return;
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.style.margin = '0 0 6px';
  hint.textContent = 'Prometheus will download the release, verify every file hash, and install it the next time it starts. A backup of the replaced files is kept.';
  card.appendChild(hint);
  let override = null;
  if (result.isGitCheckout) {
    const warn = document.createElement('p');
    warn.className = 'hint';
    warn.style.margin = '0 0 6px';
    warn.textContent = '⚠ This app folder is a git checkout. Installing overwrites your working tree (a backup is kept, but git pull is usually better here).';
    card.appendChild(warn);
    const lab = document.createElement('label');
    lab.className = 'hint';
    lab.style.display = 'flex';
    lab.style.gap = '6px';
    override = document.createElement('input');
    override.type = 'checkbox';
    lab.append(override, document.createTextNode('I understand this overwrites my working tree.'));
    card.appendChild(lab);
  }
  const buttons = document.createElement('div');
  buttons.className = 'action-card-buttons';
  const cancel = document.createElement('button');
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', () => card.remove());
  const go = document.createElement('button');
  go.className = 'btn-primary';
  go.textContent = 'Download & verify';
  const sync = () => { go.disabled = !!override && !override.checked; };
  if (override) override.addEventListener('change', sync);
  sync();
  go.addEventListener('click', async () => {
    go.disabled = true;
    go.textContent = 'Downloading…';
    try {
      const r = await api('/update/prepare', { allowGitOverride: !!(override && override.checked) });
      card.remove();
      showStagedCard(r);
    } catch (e) {
      go.disabled = false;
      go.textContent = 'Download & verify';
      const err = document.createElement('p');
      err.className = 'hint';
      err.textContent = '✕ ' + e.message;
      card.insertBefore(err, buttons);
    }
  });
  buttons.append(cancel, go);
  card.appendChild(buttons);
}

function showStagedCard(r) {
  const card = cardShell('updateStagedCard', 'Update v' + r.version + ' is ready');
  if (!card) return;
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.style.margin = '0 0 6px';
  const del = r.deleteCount != null ? r.deleteCount : (r.deletions || []).length;
  hint.textContent = (r.fileCount ? r.fileCount + ' file(s) verified. ' : '') +
    (del ? del + ' obsolete file(s) will be removed. ' : '') +
    'It installs before startup: quit Prometheus, then start it again as usual.';
  card.appendChild(hint);
  const buttons = document.createElement('div');
  buttons.className = 'action-card-buttons';
  const later = document.createElement('button');
  later.textContent = 'Later';
  later.addEventListener('click', () => card.remove());
  const quit = document.createElement('button');
  quit.className = 'btn-primary';
  quit.textContent = 'Quit Prometheus now';
  quit.addEventListener('click', async () => {
    quit.disabled = true;
    try { await api('/update/quit', {}); } catch (e) { /* the bridge may exit before the reply lands */ }
    hint.textContent = 'Prometheus is closing. Start it again to finish the update.';
  });
  buttons.append(later, quit);
  card.appendChild(buttons);
}

// Called once from init(). The check rides the existing bridge-authenticated
// event, so it works identically on Linux and Windows with no launcher change.
export function initUpdater() {
  if (wired) return;
  wired = true;
  window.addEventListener('bridge-authenticated', async () => {
    try {
      const s = await getUpdateStatus();
      const a = s.lastApply;
      const seen = Number(localStorage.getItem(APPLY_SEEN_KEY) || 0);
      if (a && a.at > seen) {
        localStorage.setItem(APPLY_SEEN_KEY, String(a.at));
        if (a.ok) {
          toast('Prometheus updated to v' + a.version + (a.depsFailed ? ' — dependency install FAILED, run: node scripts/install-deps.js' : ' ✓'));
          notify('Prometheus updated', 'Now running v' + a.version + '.');
        } else {
          toast('Update to v' + (a.version || '?') + ' FAILED: ' + (a.error || 'unknown') + ' — the previous files are in place.');
        }
      }
      if (s.pending) showStagedCard(s.pending);
    } catch (e) { /* offline: stay silent */ }
    try {
      const result = await checkForUpdates(false);
      if (result && result.ok && result.newer === true) showUpdateCard(result);
    } catch (e) {
      console.warn('[updater] startup check failed:', e.message);   // offline is normal: stay silent
    }
  });
}