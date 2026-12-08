// server/update-check.js
// GitHub release update checker — stage A: check + notify only.
// Config + last result live next to the bridge token. The GitHub token is a
// secret: never logged, never returned to Forge (only hasToken), never in prompts.

const fs = require('fs');
const path = require('path');
const os = require('os');

const CONFIG_DIR = path.join(os.homedir(), '.config', 'qwen-cockpit');
const CONFIG_FILE = path.join(CONFIG_DIR, 'update-config.json');
const ROOT_PKG = path.join(__dirname, '..', 'package.json');

const DEFAULT_REPO = '70David70/qwen-manual-Harness';
const AUTO_MIN_INTERVAL_MS = 60 * 60 * 1000; // auto checks at most once per hour (Ctrl+R spam guard)
const FETCH_TIMEOUT_MS = 10000;
const NOTES_MAX = 2000;

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

// ---- stage B: download / verify / stage ----
const crypto = require('crypto');
const APP_ROOT = path.join(__dirname, '..');
const STAGE_DIR = path.join(CONFIG_DIR, 'update-stage');
const PENDING_FILE = path.join(STAGE_DIR, 'pending.json');
const RESULT_FILE = path.join(CONFIG_DIR, 'update-result.json');
const BUNDLE_MAX = 25 * 1024 * 1024;
const FILE_MAX = 2 * 1024 * 1024;
const COUNT_MAX = 4000;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } }
function pendingHere() {
  const p = readJson(PENDING_FILE);
  try { return (p && p.appRoot === fs.realpathSync(APP_ROOT)) ? p : null; } catch (e) { return null; }
}
// Keep in sync with scripts/apply-update.js.
function safeRel(p) {
  const s = String(p || '');
  if (!s || s.includes('\\') || path.isAbsolute(s) || /^[A-Za-z]:/.test(s)) return false;
  return s.split('/').every(x => x && x !== '.' && x !== '..' && !x.startsWith('.') && x !== 'node_modules');
}

// Accepts "owner/repo" or a full GitHub URL (…/tree/main, .git, query strings).
function normalizeRepo(raw) {
  let s = String(raw || '').trim();
  if (!s) return { ok: false, reason: 'Repository is empty.' };
  const m = s.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:[/?#].*)?$/i);
  if (m) s = m[1] + '/' + m[2];
  s = s.replace(/\.git$/, '').replace(/^\/+|\/+$/g, '');
  if (!REPO_RE.test(s)) return { ok: false, reason: 'Use owner/repo or a https://github.com/owner/repo URL.' };
  return { ok: true, repo: s };
}

function loadConfig() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) || {}; } catch (e) { }
  return {
    repo: REPO_RE.test(String(cfg.repo || '')) ? cfg.repo : DEFAULT_REPO,
    token: typeof cfg.token === 'string' ? cfg.token : '',
    autoCheck: cfg.autoCheck !== false,
    lastCheck: (cfg.lastCheck && typeof cfg.lastCheck === 'object') ? cfg.lastCheck : null
  };
}

function saveConfig(cfg) {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  } catch (e) {
    console.warn('[update-check] Could not save config:', e.message);
  }
}

function currentVersion() {
  try { return String(JSON.parse(fs.readFileSync(ROOT_PKG, 'utf8')).version || '0.0.0'); }
  catch (e) { return '0.0.0'; }
}

// Semver with optional leading "v" and prerelease suffix. Returns 1/0/-1, or
// null when either side is not parseable (UI then says "cannot compare").
// Prerelease ordering is a documented lexical approximation, not full semver.
function parseVersion(v) {
  const m = String(v || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] || '' };
}
function compareVersions(a, b) {
  const pa = parseVersion(a), pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] > pb.nums[i] ? 1 : -1;
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;   // release > prerelease
  if (!pb.pre) return -1;
  return pa.pre > pb.pre ? 1 : -1;
}

// A cached result can predate a version change (self-update, git pull, manual edit).
// Re-derive current/newer against the version on disk NOW.
function refreshCached(last) {
  if (!last || !last.ok) return last;
  const current = currentVersion();
  const cmp = compareVersions(last.latest, current);
  return { ...last, current, newer: cmp === null ? null : cmp > 0, comparable: cmp !== null };
}

async function ghFetch(url, token) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const headers = {
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Prometheus-Updater'
    };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    return await fetch(url, { headers, signal: ctrl.signal, redirect: 'follow' });
  } finally { clearTimeout(timer); }
}

async function performCheck(cfg) {
  const current = currentVersion();
  const base = { checkedAt: Date.now(), repo: cfg.repo, current };
  let res;
  try {
    res = await ghFetch('https://api.github.com/repos/' + cfg.repo + '/releases/latest', cfg.token);
  } catch (e) {
    return { ...base, ok: false, error: e.name === 'AbortError' ? 'GitHub did not respond within 10 s.' : 'Could not reach GitHub: ' + e.message };
  }
  if (res.status === 404) {
    // GitHub answers 404 both for "private without a valid token" and "no
    // releases yet". One extra probe tells the user which it is.
    let repoVisible = false;
    try { repoVisible = (await ghFetch('https://api.github.com/repos/' + cfg.repo, cfg.token)).ok; } catch (e) { }
    return {
      ...base, ok: false,
      error: repoVisible
        ? 'The repository has no published (non-draft, non-prerelease) releases yet.'
        : 'Repository not found. If it is private, add a read-only GitHub token in Settings → Updates (fine-grained: Contents = Read).'
    };
  }
  if (res.status === 401) return { ...base, ok: false, error: 'GitHub rejected the token (401). Check it in Settings → Updates.' };
  if (res.status === 403 || res.status === 429) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    return {
      ...base, ok: false,
      error: remaining === '0'
        ? 'GitHub API rate limit reached. Try again later' + (cfg.token ? '' : ' or add a token') + '.'
        : 'GitHub refused the request (HTTP ' + res.status + ').'
    };
  }
  if (!res.ok) return { ...base, ok: false, error: 'GitHub check failed (HTTP ' + res.status + ').' };
  let rel;
  try { rel = await res.json(); } catch (e) { return { ...base, ok: false, error: 'GitHub returned an unreadable response.' }; }
  const latest = String(rel.tag_name || '').trim();
  if (!latest) return { ...base, ok: false, error: 'The latest release has no tag name.' };
  const cmp = compareVersions(latest, current);
  const assets = Array.isArray(rel.assets) ? rel.assets.slice(0, 20).map(a => ({
    name: String(a.name || ''), size: Number(a.size || 0),
    url: String(a.url || ''), digest: String(a.digest || '')
  })) : [];
  return {
    ...base,
    ok: true,
    latest,
    name: String(rel.name || latest),
    newer: cmp === null ? null : cmp > 0,
    comparable: cmp !== null,
    releaseUrl: String(rel.html_url || ('https://github.com/' + cfg.repo + '/releases/latest')),
    publishedAt: String(rel.published_at || ''),
    notes: String(rel.body || '').slice(0, NOTES_MAX),
    assets,
    isGitCheckout: fs.existsSync(path.join(APP_ROOT, '.git')),
    hasBundle: assets.some(a => /^prometheus-update-.*\.json$/.test(a.name))
  };
}

function register(app) {
  // All three routes are token-protected by the existing default-deny hook.
  app.get('/update/status', async () => {
    const cfg = loadConfig();
    return {
      current: currentVersion(),
      config: { repo: cfg.repo, autoCheck: cfg.autoCheck, hasToken: !!cfg.token },
      last: refreshCached(cfg.lastCheck),
      pending: pendingHere(),
      lastApply: readJson(RESULT_FILE)
    };
  });

  app.post('/update/config', async (request, reply) => {
    const body = request.body || {};
    const cfg = loadConfig();
    if (body.repo !== undefined) {
      const r = normalizeRepo(body.repo);
      if (!r.ok) return reply.code(400).send({ error: r.reason });
      if (r.repo !== cfg.repo) cfg.lastCheck = null;   // stale result belongs to the old repo
      cfg.repo = r.repo;
    }
    if (body.token !== undefined) {
      const t = String(body.token || '').trim();
      // Printable ASCII, no whitespace/control chars: also prevents header injection.
      if (t && !/^[\x21-\x7e]{1,255}$/.test(t)) return reply.code(400).send({ error: 'Token must be one line of printable characters (max 255).' });
      if (t !== cfg.token) cfg.lastCheck = null;
      cfg.token = t;
    }
    if (body.autoCheck !== undefined) cfg.autoCheck = !!body.autoCheck;
    saveConfig(cfg);
    return { ok: true, config: { repo: cfg.repo, autoCheck: cfg.autoCheck, hasToken: !!cfg.token } };
  });

  // Download + verify + stage. Nothing is applied here; launch-chrome.js applies
  // the staged update on the NEXT start (scripts/apply-update.js).
  app.post('/update/prepare', async (request, reply) => {
    const body = request.body || {};
    const cfg = loadConfig();
    const result = await performCheck(cfg);   // live re-check: install exactly what we verify
    if (!result.ok) return reply.code(502).send({ error: result.error });
    if (result.newer !== true) return reply.code(400).send({ error: 'No newer release to install.' });
    const asset = (result.assets || []).find(a => /^prometheus-update-.*\.json$/.test(a.name));
    if (!asset) return reply.code(400).send({ error: 'Release ' + result.latest + ' has no update bundle. Publish one with scripts/make-release.js, or use View release.' });
    if (asset.size > BUNDLE_MAX) return reply.code(400).send({ error: 'Update bundle is too large (' + asset.size + ' bytes).' });
    if (result.isGitCheckout && body.allowGitOverride !== true) {
      return reply.code(409).send({ error: 'This app folder is a git checkout. Updating overwrites your working tree; confirm the override or use git pull.', gitCheckout: true });
    }
    // API URL + octet-stream Accept: required for private-repo assets.
    let bytes;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 60000);
      const headers = { 'Accept': 'application/octet-stream', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Prometheus-Updater' };
      if (cfg.token) headers['Authorization'] = 'Bearer ' + cfg.token;
      const res = await fetch(asset.url, { headers, signal: ctrl.signal, redirect: 'follow' });
      clearTimeout(t);
      if (!res.ok) return reply.code(502).send({ error: 'Bundle download failed (HTTP ' + res.status + ').' });
      bytes = Buffer.from(await res.arrayBuffer());
    } catch (e) {
      return reply.code(502).send({ error: 'Bundle download failed: ' + e.message });
    }
    if (bytes.length > BUNDLE_MAX) return reply.code(400).send({ error: 'Update bundle exceeds the size cap.' });
    // Pin to GitHub's own asset digest when the API provides one (older assets: null).
    if (asset.digest && /^sha256:[0-9a-f]{64}$/i.test(asset.digest) &&
        asset.digest.slice(7).toLowerCase() !== sha256(bytes)) {
      return reply.code(400).send({ error: 'Bundle does not match GitHub\'s asset digest. Refusing to install.' });
    }
    let bundle;
    try { bundle = JSON.parse(bytes.toString('utf8')); } catch (e) { return reply.code(400).send({ error: 'Bundle is not valid JSON.' }); }
    const entries = Object.entries((bundle && bundle.files) || {});
    if (!bundle || bundle.format !== 1 || !entries.length) return reply.code(400).send({ error: 'Bundle format is not supported.' });
    if (entries.length > COUNT_MAX) return reply.code(400).send({ error: 'Too many files in bundle.' });
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(bundle.version)) ||
        String(bundle.version) !== String(result.latest).replace(/^v/, '')) {
      return reply.code(400).send({ error: 'Bundle version ' + bundle.version + ' does not match release tag ' + result.latest + '.' });
    }
    // Verify every file BEFORE anything is staged.
    const decoded = [];
    for (const [rel, meta] of entries) {
      if (!safeRel(rel)) return reply.code(400).send({ error: 'Unsafe path in bundle: ' + rel });
      if (!meta || typeof meta.content !== 'string' || !/^[0-9a-f]{64}$/.test(String(meta.sha256 || ''))) {
        return reply.code(400).send({ error: 'Bad file entry: ' + rel });
      }
      const buf = Buffer.from(meta.content, meta.encoding === 'base64' ? 'base64' : 'utf8');
      if (buf.length > FILE_MAX) return reply.code(400).send({ error: 'File too large in bundle: ' + rel });
      if (sha256(buf) !== meta.sha256) return reply.code(400).send({ error: 'Hash mismatch in bundle: ' + rel });
      decoded.push([rel, buf, meta.sha256]);
    }
    // Deletions: only files the PREVIOUS release installed — never user-created files.
    let deletions = [];
    const prev = readJson(path.join(APP_ROOT, '.prometheus-release.json'));
    if (prev && prev.files) {
      const now = new Set(decoded.map(([r]) => r));
      deletions = Object.keys(prev.files).filter(r => !now.has(r) && safeRel(r));
    }
    const dir = path.join(STAGE_DIR, String(bundle.version));
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      for (const [rel, buf] of decoded) {
        const dst = path.join(dir, 'files', rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.writeFileSync(dst, buf);
      }
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
        version: bundle.version,
        files: Object.fromEntries(decoded.map(([r, , h]) => [r, { sha256: h }]))
      }, null, 2));
      fs.writeFileSync(PENDING_FILE, JSON.stringify({
        version: bundle.version,
        from: result.current,
        appRoot: fs.realpathSync(APP_ROOT),
        gitOverride: body.allowGitOverride === true,
        deletions,
        preparedAt: Date.now()
      }, null, 2), { mode: 0o600 });
    } catch (e) {
      return reply.code(500).send({ error: 'Could not stage the update: ' + e.message });
    }
    console.log('[update-check] staged v' + bundle.version + ' (' + decoded.length + ' files, ' + deletions.length + ' deletions) — applies on next launch');
    return { ok: true, version: bundle.version, fileCount: decoded.length, deleteCount: deletions.length };
  });

  // Clean exit so the launcher closes the whole tree; the user starts Prometheus
  // again and the staged update applies before startup.
  app.post('/update/quit', async (request, reply) => {
    await reply.send({ ok: true });
    setTimeout(() => process.exit(0), 250);
  });

  app.post('/update/check', async (request) => {
    const body = request.body || {};
    const cfg = loadConfig();
    if (body.auto === true) {
      if (!cfg.autoCheck) return { skipped: true, reason: 'disabled', last: cfg.lastCheck };
      const last = cfg.lastCheck;
      if (last && last.checkedAt && Date.now() - last.checkedAt < AUTO_MIN_INTERVAL_MS) {
        return { skipped: true, reason: 'throttled', last: refreshCached(last) };
      }
    }
    const result = await performCheck(cfg);
    cfg.lastCheck = { ...result, assets: undefined };   // trimmed copy persists the throttle state
    saveConfig(cfg);
    if (result.ok && result.newer) console.log('[update-check] Update available: ' + result.latest + ' (current ' + result.current + ')');
    return { skipped: false, result };
  });
}

module.exports = { register };