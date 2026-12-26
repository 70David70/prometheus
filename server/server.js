// server/server.js
// Prometheus Bridge v4 — Fastify-based local server.
// Serves Forge UI, executes validated commands, reads project files,
// and pushes real-time events via SSE.

const Fastify = require('fastify');
const fastifyStatic = require('@fastify/static');
const fastifyCors = require('@fastify/cors');
const { spawn } = require('child_process');

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { loadPlugins } = require('./plugin-loader');
const { CapabilityRegistry } = require('./plugin-registry');
const { WebSocketServer } = require('ws');
const { isWindows, findBash, killTree: killTreeById } = require('./platform');
const BASH = findBash();   // Git Bash on Windows; null on POSIX

const PORT = Number(process.env.PROMETHEUS_PORT || process.env.QWEN_BRIDGE_PORT) || 4321;
const registry = new CapabilityRegistry();
const { configDir } = require('./config-home');
const { dangerousMatch, parseRmSegment, rmPolicyForCommand, binaryPolicy } = require('../shared/command-policy.mjs');
const TOKEN_FILE = path.join(configDir(), 'bridge-token');

// ---------- SAFETY LAYER 1: whitelist ----------
const ALLOWED_PREFIXES = [
  'npm ', 'npx ', 'node ', 'python ', 'python3 ', 'pip ', 'pip3 ', 'go ', 'cargo ', 'rustc ',
  'git status', 'git diff', 'git log', 'git branch', 'git add', 'git commit',
  'git rm', 'git mv', 'git checkout', 'git stash', 'git show', 'git init', 'git config',
  'gcc', 'g++', 'clang', 'clang++', 'make', 'cmake', 'ninja', 'dotnet',
  'ldd ', 'nm ', 'valgrind ', 'gdb ', 'objcopy ', 'strip ', 'ar ', 'ranlib ',
  'godot ', 'godot4 ',
  'objdump ', 'readelf ', 'strings ', 'file ', 'hexdump ', 'xxd ', 'binwalk ',
  'rabin2 ', 'rz-bin ', 'radare2 ', 'r2 ', 'strace ', 'ltrace ',
  './', 'chmod ', 'mkdir ', 'touch ', 'cp ', 'mv ',
  'ls', 'dir', 'cat', 'type', 'echo', 'pwd', 'head', 'tail', 'wc',
  'grep', 'find', 'which', 'whoami', 'uname', 'tar ', 'unzip ', 'zip ', 'java ', 'javac '
];

// ---------- SAFETY LAYER 2: dangerous-pattern blocklist ----------
// The corpus lives in shared/command-policy.mjs (HTR-02, F-048).

function ensureToken() {
  try {
    fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true, mode: 0o700 });
    if (fs.existsSync(TOKEN_FILE)) {
      const existing = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
      if (existing) return existing;
    }
    const token = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(TOKEN_FILE, token, { mode: 0o600 });
    return token;
  } catch (e) { return ''; }
}

const TOKEN = ensureToken();

if (!TOKEN) {
  console.error('[Prometheus Bridge] Could not create or read the bridge token. Refusing to start.');
  process.exit(1);
}

const FORBIDDEN_CHARS = /[;&`<>\n\r]/;

function segmentAllowed(seg) {
  return ALLOWED_PREFIXES.some(function (p) {
    if (p.endsWith(' ')) return seg.startsWith(p);
    if (p.endsWith('/')) {
      if (!seg.startsWith(p)) return false;
      const exe = seg.slice(p.length).split(/\s+/)[0];
      if (!exe) return false;
      if (exe.indexOf('..') !== -1) return false;
      return true;
    }
    return seg === p || seg.startsWith(p + ' ');
  });
}

// Filesystem facts the pure policy cannot know: symlinks and unresolvable
// targets fail closed. A missing file with an existing in-scope parent is fine
// (rm will just report "No such file"); a dangling symlink is refused.
function rmResolve(abs) {
try {
const lst = fs.lstatSync(abs);
if (lst.isSymbolicLink()) return { isSymlink: true };
return { real: fs.realpathSync(abs).replace(/\\/g, '/') };
} catch (e) {
let probe = abs;
while (probe && probe !== path.dirname(probe) && !fs.existsSync(probe)) probe = path.dirname(probe);
try { fs.realpathSync(probe); return { real: null }; } catch (e2) { return { unresolvable: true }; }
}
}
function validateCommand(raw, ctx) {
const command = String(raw || '').trim();
if (!command) return { ok: false, reason: 'Empty command.' };
if (FORBIDDEN_CHARS.test(command)) {
return { ok: false, reason: 'Forbidden character ( ; & ` < > or newline ). Redirection and chaining are blocked.' };
}
if (command.indexOf('$(') !== -1) return { ok: false, reason: 'Command substitution is not allowed.' };
if (command.indexOf('||') !== -1) return { ok: false, reason: 'Chaining with || is blocked. Run separate commands.' };
const segments = command.split('|').map(s => s.trim()).filter(Boolean);
if (!segments.length) return { ok: false, reason: 'Empty command.' };
const o = ctx || {};
// rm policy first: it can allow in-project rm that the old corpus blocked,
// and it hard-blocks the 12.0.3 corpus regardless of any consent.
const rmp = rmPolicyForCommand(command, o);
if (rmp.verdict === 'block') return { ok: false, reason: 'BLOCKED by rm policy: ' + rmp.reason };
if (rmp.verdict === 'root-ask' && o.rmRootConsent !== true) return { ok: false, reason: 'Deleting the project root itself needs explicit consent. Refused.' };
if (rmp.verdict === 'ask') return { ok: false, reason: 'rm outside the allowed folders needs permission first. ' + rmp.reason };
for (const seg of segments) {
if (parseRmSegment(seg)) continue;   // approved by the rm policy above
const d = dangerousMatch(seg);
if (d) return { ok: false, reason: 'BLOCKED by safety filter (' + d.why + '): ' + command };
if (!segmentAllowed(seg)) {
let hint = '';
if (/^git\s+-/.test(seg)) hint = ' (git global flags such as -C are not supported: run bare "git <subcommand>"; commands already run in the project folder)';
else if (/^git\s/.test(seg)) hint = ' (allowed git subcommands: status, diff, log, branch, add, commit, rm, mv, checkout, stash, show, init, config)';
return { ok: false, reason: 'Not whitelisted: ' + seg + hint };
}
}
return { ok: true, command: command };
}

function validateCwd(requested) {
  const raw = String(requested || '').trim();
  if (!raw) return { ok: true, cwd: process.cwd(), explicit: false };
  if (!path.isAbsolute(raw)) {
    return { ok: false, reason: 'Project path must be absolute, e.g. /home/david/projects/game' };
  }
  let st;
  try { st = fs.statSync(raw); } catch (e) {
    return { ok: false, reason: 'Folder does not exist: ' + raw };
  }
  if (!st.isDirectory()) return { ok: false, reason: 'Not a folder: ' + raw };
  return { ok: true, cwd: raw, explicit: true };
}

// ---------- additional directories (Phase 18) ----------
// The client may send the folders the user allowed. They are untrusted input:
// every entry is re-validated here before it can widen where writes may land.
function validateAdditionalDirs(raw) {
  if (raw === undefined || raw === null) return { ok: true, dirs: [] };
  if (!Array.isArray(raw)) return { ok: false, reason: 'additionalDirectories must be an array of absolute paths.' };
  if (raw.length > 20) return { ok: false, reason: 'Too many additional directories (max 20).' };
  const cfg = configDir();
  let homeReal = os.homedir();
  try { homeReal = fs.realpathSync(homeReal); } catch (e) { }
  const dirs = [];
  for (const entry of raw) {
    const s = String(entry || '').trim().replace(/[\\/]+$/, '') || '/';
    if (!path.isAbsolute(s)) return { ok: false, reason: 'additionalDirectories entries must be absolute paths: ' + entry };
    // W2: check ".." on separator-normalised text so backslash paths cannot slip past.
    if (s.replace(/\\/g, '/').split('/').includes('..')) return { ok: false, reason: 'additionalDirectories entries may not contain "..".' };
    if (s === path.parse(s).root) return { ok: false, reason: 'A filesystem root cannot be an additional directory.' };
    let real;
    try { real = fs.realpathSync(s); } catch (e) { return { ok: false, reason: 'Additional directory does not exist: ' + s }; }
    // W2: compare resolved paths so separator/case/symlink variants of home are refused too.
    if (real === homeReal) return { ok: false, reason: 'The home folder cannot be an additional directory.' };
    if (real === cfg || real.startsWith(cfg + path.sep)) return { ok: false, reason: 'The Prometheus config folder cannot be an additional directory.' };
    let st;
    try { st = fs.statSync(real); } catch (e) { return { ok: false, reason: 'Additional directory does not exist: ' + s }; }
    if (!st.isDirectory()) return { ok: false, reason: 'Not a folder: ' + s };
    dirs.push(real);
  }
  return { ok: true, dirs };
}

// ---------- folder search ----------
async function findDirs(targetName, opts) {
  const root = (opts && opts.root) || os.homedir();
  const maxDepth = (opts && opts.maxDepth) || 6;
  const limit = (opts && opts.limit) || 10;
  const deadline = Date.now() + ((opts && opts.ms) || 6000);
  const skip = new Set([
    'node_modules', '.git', '.cache', '.npm', '.local', '.config', '.var',
    '.mozilla', '.thunderbird', '.steam', 'snap', '.Trash', '.gradle', '.m2', '.cargo'
  ]);
  const results = [];
  const needle = targetName.toLowerCase();

  async function walk(dir, depth) {
    if (results.length >= limit || Date.now() > deadline || depth > maxDepth) return;
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (results.length >= limit || Date.now() > deadline) return;
      if (!e.isDirectory()) continue;
      if (e.name.startsWith('.') || skip.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.name.toLowerCase() === needle) { results.push(full); continue; }
      await walk(full, depth + 1);
    }
  }

  await walk(root, 0);
  return { matches: results, timedOut: Date.now() > deadline, searchedRoot: root };
}

// ---------- project tree ----------
function buildTree(root, opts) {
  const maxDepth = (opts && opts.maxDepth) || 3;
  const limit = (opts && opts.limit) || 400;
  const skip = new Set(['node_modules', '.git', '.cache', '__pycache__', '.vscode', 'dist', 'build', '.godot', 'target', 'venv', '.venv']);
  let count = 0;
  const lines = [];

  function walk(dir, depth, prefix) {
    if (count >= limit || depth > maxDepth) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    entries.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
    for (const e of entries) {
      if (count >= limit) return;
      if (e.name.startsWith('.')) continue;
      if (e.isDirectory()) {
        if (skip.has(e.name)) continue;
        lines.push(prefix + e.name + '/');
        count++;
        walk(path.join(dir, e.name), depth + 1, prefix + '  ');
      } else {
        lines.push(prefix + e.name);
        count++;
      }
    }
  }

  walk(root, 1, '');
  return { tree: lines.join('\n'), truncated: count >= limit };
}

// ---------- safe file read ----------
function safeRead(requested, cwd, additionalDirs) {
  const raw = String(requested || "").trim();
  if (!raw) return { ok: false, reason: "Missing file path." };
  const projectRoot = path.resolve(cwd);

  // Phase 18: choose the root. Relative paths and absolute paths under the
  // project stay project-rooted. Any other absolute path must live inside one
  // of the additional directories (already re-validated by the route).
  let root = projectRoot;
  let abs;
  if (path.isAbsolute(raw)) {
    const target = path.resolve(raw);
    if (target === projectRoot || target.startsWith(projectRoot + path.sep)) {
      abs = target;
    } else {
      const extra = Array.isArray(additionalDirs) ? additionalDirs : [];
      const home = extra.find(d => target === d || target.startsWith(d + path.sep));
      if (!home) return { ok: false, reason: "Path is outside the project and the allowed additional directories: " + raw };
      root = home;
      abs = target;
    }
  } else {
    abs = path.resolve(projectRoot, raw);
  }
  const lexicalRel = path.relative(root, abs);

  if (lexicalRel === ".." || lexicalRel.startsWith(".." + path.sep) || path.isAbsolute(lexicalRel)) {
    return { ok: false, reason: "Path escapes the project folder." };
  }
  if (lexicalRel.split(path.sep).some(part => part.startsWith("."))) {
    return { ok: false, reason: "Refusing to read a hidden/dot file." };
  }

  let realRoot, realFile;
  try {
    realRoot = fs.realpathSync(root);
    realFile = fs.realpathSync(abs);
  } catch (e) {
    return { ok: false, reason: "File not found." };
  }

  const realRel = path.relative(realRoot, realFile);
  if (realRel === ".." || realRel.startsWith(".." + path.sep) || path.isAbsolute(realRel)) {
    return { ok: false, reason: "Path escapes the project folder through a symlink." };
  }
  if (realRel.split(path.sep).some(part => part.startsWith("."))) {
    return { ok: false, reason: "Refusing to read a hidden/dot file." };
  }

  let stat;
  try { stat = fs.statSync(realFile); } catch (e) {
    return { ok: false, reason: "File not found." };
  }
  if (!stat.isFile()) return { ok: false, reason: "Not a file." };
  if (stat.size > 500000) return { ok: false, reason: "File too large (>500KB)." };

  try {
    const content = fs.readFileSync(realFile, "utf8");
    return { ok: true, content, path: lexicalRel, size: stat.size };
  } catch (e) {
    return { ok: false, reason: "Could not read (binary file?): " + e.message };
  }
}

// ---------- SSE PUSH SPINE ----------
const sseClients = new Set();
const runningJobs = new Map();

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try { res.write(payload); } catch (e) { sseClients.delete(res); }
  }
}
global.bridgeBroadcast = broadcast;

// ---------- FASTIFY APP ----------
const app = Fastify({
  logger: false,
  bodyLimit: 1048576, // 1MB, matches previous behavior
});

// CORS
app.register(fastifyCors, {
  origin: [/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/],
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-Bridge-Token'],
});

// ---------- OPEN ROUTES (no token required) ----------

// Health check
app.get('/health', async () => {
  return { status: 'ok', version: 4, cwd: process.cwd(), tokenRequired: Boolean(TOKEN) };
});

// SSE Push Spine
app.get('/events', (request, reply) => {
  const providedToken = request.query.token || '';
  if (TOKEN && providedToken !== TOKEN) {
    reply.code(401).type('text/plain').send('Unauthorized');
    return;
  }

  reply.hijack();
  const res = reply.raw;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  });
  res.write('event: connected\ndata: {"status":"ok"}\n\n');
  sseClients.add(res);

  const keepalive = setInterval(() => {
    try { res.write(': ping\n\n'); } catch (e) { clearInterval(keepalive); }
  }, 15000);

  request.raw.on('close', () => {
    clearInterval(keepalive);
    sseClients.delete(res);
  });
});

// Plugin list (Scans subdirectories for UI environment plugins declared in plugin.json)
app.get('/plugins', async () => {
  const PLUGINS_DIR = path.join(__dirname, '..', 'plugins');
  try {
    if (!fs.existsSync(PLUGINS_DIR)) fs.mkdirSync(PLUGINS_DIR, { recursive: true });

    const uiPlugins = [];
    const entries = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true });

    for (const entry of entries) {
      if (!entry.isDirectory()) continue; // Ignore loose files

      const manifestPath = path.join(PLUGINS_DIR, entry.name, 'plugin.json');
      if (!fs.existsSync(manifestPath)) continue;

      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        // Only expose plugins that explicitly declare a UI environment
        if (manifest.environments && manifest.environments.ui && manifest.environments.ui.entry) {
          // Format: "plugin-id/entry-file.js" (e.g., "git-auto-commit/client.js")
          uiPlugins.push(`${entry.name}/${manifest.environments.ui.entry}`);
        }
      } catch (e) {
        console.warn(`[Prometheus Bridge] Failed to parse manifest for UI plugin ${entry.name}:`, e.message);
      }
    }

    return { plugins: uiPlugins };
  } catch (e) {
    return { plugins: [] };
  }
});

// Plugin source (Serves UI plugin entry files securely using Fastify wildcard)
app.get('/plugin/*', async (request, reply) => {
  // Fastify wildcard captures the rest of the path in request.params['*']
  const relativePath = request.params['*'];

  // Security: prevent path traversal and ensure it's a JS file
  if (!relativePath || relativePath.includes('..') || !relativePath.endsWith('.js')) {
    return reply.code(400).send({ error: 'Invalid plugin path' });
  }

  const PLUGINS_DIR = path.join(__dirname, '..', 'plugins');
  const absolutePath = path.join(PLUGINS_DIR, relativePath);

  // Defense in depth: ensure the resolved path is strictly inside the plugins directory
  if (!absolutePath.startsWith(PLUGINS_DIR + path.sep) || relativePath.split('/').includes('node_modules')) {
    return reply.code(400).send({ error: 'Invalid plugin path' });
  }

  if (fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile()) {
    reply.type('application/javascript').send(fs.readFileSync(absolutePath, 'utf8'));
    return;
  }

  return reply.code(404).send({ error: 'Plugin not found' });
});

// ---------- TOKEN AUTH HOOK (default-deny) ----------
app.addHook('preHandler', async (request, reply) => {
  const url = request.url.split('?')[0];

  if (request.method === 'OPTIONS') return;
  if (url === '/health' || url === '/events') return; // /events checks its own token

  // Public: Forge's static files and UI plugin sources (anything with a file extension).
  // Everything else needs the token, including API routes and routes added by plugins.
  if (request.method === 'GET' && (url === '/' || path.extname(url))) return;

  const provided = String(request.headers['x-bridge-token'] || '');
  if (provided !== TOKEN) {
    return reply.code(401).send({ error: 'Invalid or missing bridge token.' });
  }
});

// ---------- PROTECTED ROUTES ----------

app.get('/info', async () => {
  return { cwd: process.cwd(), home: os.homedir(), platform: process.platform, port: PORT };
});

app.get('/find', async (request, reply) => {
  const name = String(request.query.name || '').trim();
  if (!name) return reply.code(400).send({ error: 'Missing ?name=' });
  if (path.isAbsolute(name)) {
  try { if (fs.statSync(name).isDirectory()) return { matches: [name], timedOut: false, searchedRoot: path.dirname(name) }; } catch (e) { }
  }
  return findDirs(name, {});
});

app.get('/tree', async (request, reply) => {
  const c = validateCwd(request.query.cwd || '');
  if (!c.ok) return reply.code(400).send({ error: c.reason });
  const depth = Math.min(parseInt(request.query.depth || '3', 10) || 3, 6);
  return buildTree(c.cwd, { maxDepth: depth });
});

app.post('/read', async (request, reply) => {
  const payload = request.body || {};
  const c = validateCwd(payload.cwd);
  if (!c.ok) return reply.code(400).send({ error: c.reason });
  if (!payload.path) return reply.code(400).send({ error: 'Missing "path".' });
  const ad = validateAdditionalDirs(payload.additionalDirectories);
  if (!ad.ok) return reply.code(400).send({ error: ad.reason });
  const r = safeRead(payload.path, c.cwd, ad.dirs);
  if (!r.ok) return reply.code(403).send({ error: r.reason });
  return r;
});

// ---------- safe file write (Forge writes through the bridge: no browser folder permission needed) ----------
function safeWrite(requested, content, cwd, additionalDirs) {
  const raw = String(requested || '').trim().replace(/\\/g, '/');
  if (!raw) return { ok: false, reason: 'Missing file path.' };
  if (typeof content !== 'string') return { ok: false, reason: 'Missing content.' };
  if (content.length > 800000) return { ok: false, reason: 'File too large to write through the bridge (>800 KB).' };
  let realRoot;
  try { realRoot = fs.realpathSync(cwd); } catch (e) { return { ok: false, reason: 'Project folder not found.' }; }

  // Choose the root. A relative path (or an absolute path under the project)
  // stays project-rooted. Any other absolute path must live inside one of the
  // additional directories the user allowed; the server re-checks it here.
  const extra = Array.isArray(additionalDirs) ? additionalDirs : [];
  let root = realRoot;
  let parts;
  if (path.isAbsolute(raw)) {
    const target = path.resolve(raw);
    if (target === realRoot || target.startsWith(realRoot + path.sep)) {
      parts = path.relative(realRoot, target).split(path.sep).filter(Boolean);
    } else {
      const home = extra.find(d => target === d || target.startsWith(d + path.sep));
      if (!home) return { ok: false, reason: 'Path is outside the project and the allowed additional directories: ' + raw };
      root = home;
      parts = path.relative(home, target).split(path.sep).filter(Boolean);
    }
  } else {
    parts = raw.split('/').filter(Boolean);
  }
  if (!parts.length) return { ok: false, reason: 'Missing file path.' };
  if (parts.some(p => p === '..' || p.toLowerCase() === '.git')) return { ok: false, reason: 'Unsafe path (.. or .git).' };
  const abs = path.join(root, ...parts);
  try {
    let probe = path.dirname(abs);
    while (!fs.existsSync(probe)) probe = path.dirname(probe);
    const rel = path.relative(root, fs.realpathSync(probe));
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return { ok: false, reason: 'Path escapes the allowed folder.' };
    if (fs.existsSync(abs) && fs.lstatSync(abs).isSymbolicLink()) return { ok: false, reason: 'Refusing to write through a symlink.' };
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
    if (root === realRoot) return { ok: true, path: parts.join('/') };
    return { ok: true, path: abs, absolute: true };
  } catch (e) { return { ok: false, reason: 'Write failed: ' + e.message }; }
}

app.post('/write', async (request, reply) => {
  const payload = request.body || {};
  const c = validateCwd(payload.cwd);
  if (!c.ok) return reply.code(400).send({ error: c.reason });
  if (!c.explicit) return reply.code(400).send({ error: 'Set a project path first.' });
  const ad = validateAdditionalDirs(payload.additionalDirectories);
  if (!ad.ok) return reply.code(400).send({ error: ad.reason });
  const r = safeWrite(payload.path, payload.content, c.cwd, ad.dirs);
  if (!r.ok) return reply.code(403).send({ error: r.reason });
  return r;
});

app.get('/favicon.ico', async (request, reply) => reply.code(204).send());
// ---------- HTR-04: argv run (project-built binaries; no shell) ----------
function clampTimeout(raw) {
const n = Number(raw);
if (!Number.isFinite(n) || n <= 0) return 120000;
return Math.min(Math.max(Math.round(n), 1000), 600000);
}
function validateArgv(payload, cwd, extraDirs) {
const argv = payload.argv;
if (!Array.isArray(argv) || !argv.length || argv.length > 64) return { ok: false, code: 400, reason: 'argv must be a non-empty array of strings (max 64 entries).' };
if (argv.some((x) => typeof x !== 'string' || x.indexOf('\0') !== -1)) return { ok: false, code: 400, reason: 'argv entries must be strings without NUL.' };
if (argv.some((x) => x.length > 8192)) return { ok: false, code: 400, reason: 'An argv entry is too long (max 8192 chars).' };
if (!argv[0].trim()) return { ok: false, code: 400, reason: 'argv[0] must be the binary path.' };
const workdirRaw = String(payload.workdir || '.').trim() || '.';
const workdirAbs = path.isAbsolute(workdirRaw) ? workdirRaw : path.resolve(cwd, workdirRaw);
let workdir;
try { workdir = fs.realpathSync(workdirAbs); } catch (e) { return { ok: false, code: 400, reason: 'workdir does not exist: ' + workdirRaw }; }
if (!fs.statSync(workdir).isDirectory()) return { ok: false, code: 400, reason: 'workdir is not a folder: ' + workdirRaw };
const binRaw = argv[0];
const binAbs = path.isAbsolute(binRaw) ? binRaw : path.resolve(workdir, binRaw);
// Protected-path policy before existence: never probe .git/config/system paths.
const pol = binaryPolicy({
path: binAbs, workdir, cwd, allowedDirs: extraDirs, home: os.homedir(),
appRoot: path.resolve(__dirname, '..'),
configDirs: [configDir(), path.join(os.homedir(), '.config', 'qwen-cockpit')],
resolve: (p) => {
try { return { real: fs.realpathSync(p).replace(/\\/g, '/'), isSymlink: fs.lstatSync(p).isSymbolicLink() }; }
catch (e) { return {}; }
}
});
if (pol.verdict === 'block') return { ok: false, reason: 'BLOCKED: ' + pol.reason };
if (pol.verdict === 'ask') return { ok: false, reason: 'Binary is outside the allowed folders. Ask the user to allow its folder first (Settings → Permissions or /add-dir). ' + pol.reason };
let st;
try { st = fs.statSync(binAbs); } catch (e) { return { ok: false, code: 400, reason: 'Binary not found: ' + binRaw + '. Build it first, then run it.' }; }
if (!st.isFile()) return { ok: false, reason: 'Not a file: ' + binRaw };
const real = fs.realpathSync(binAbs);
if (process.platform === 'win32') {
if (!/\.(exe|com)$/i.test(real)) return { ok: false, reason: 'Not an executable file: ' + binRaw + '. On Windows only .exe/.com binaries run in argv mode; use a COMMANDS shell block for scripts (node x.js, bash x.sh).' };
} else {
try { fs.accessSync(real, fs.constants.X_OK); } catch (e) { return { ok: false, reason: 'Not executable (no execute permission): ' + binRaw + '. Run: chmod +x ' + binRaw }; }
}
const display = argv.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(' ');
return { ok: true, exec: { file: real, args: argv.slice(1), workdir }, display };
}

app.post('/run', async (request, reply) => {
const payload = request.body || {};
const c = validateCwd(payload.cwd);
if (!c.ok) return reply.code(400).send({ error: c.reason });
const ad = validateAdditionalDirs(payload.additionalDirectories);
if (!ad.ok) return reply.code(400).send({ error: ad.reason });
const timeoutMs = clampTimeout(payload.timeoutMs);
let exec = null;   // argv mode: { file, args, workdir }
let v;
if (payload.argv !== undefined) {
const r = validateArgv(payload, c.cwd, ad.dirs);
if (!r.ok) return reply.code(r.code || 403).send({ error: r.reason, blocked: true });
exec = r.exec;
c.cwd = r.exec.workdir;
v = { ok: true, command: r.display };
} else {
v = validateCommand(payload.command, {
cwd: c.cwd, allowedDirs: ad.dirs, home: os.homedir(),
appRoot: path.resolve(__dirname, '..'),
configDirs: [configDir(), path.join(os.homedir(), '.config', 'qwen-cockpit')],
rmRootConsent: payload.rmRootConsent === true, resolve: rmResolve
});
if (!v.ok) return reply.code(403).send({ error: v.reason, blocked: true });
}

  const jobId = payload.jobId || 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

   return new Promise((resolve) => {
    const isPosix = process.platform !== 'win32';
    let child;
try {
if (exec) {
// argv mode: no shell, so arguments never meet the character filter (HTR-04).
child = spawn(exec.file, exec.args, { cwd: c.cwd, detached: isPosix, windowsHide: true, shell: false });
} else if (isPosix) {
// detached = own process group on POSIX, so the whole tree can be killed.
child = spawn(v.command, { shell: true, cwd: c.cwd, detached: true });
} else {
// Windows: run the SAME POSIX commands through Git Bash (ls, cat, grep, pipes).
if (!BASH) {
resolve(reply.code(500).send({ error: 'Git for Windows is required to run commands (bash.exe not found). Install it from https://git-scm.com/download/win, then restart Prometheus.' }));
return;
}
child = spawn(BASH, ['-c', v.command], { cwd: c.cwd, detached: false, windowsHide: true });
}
} catch (e) {
resolve(reply.code(500).send({ error: 'Spawn failed: ' + e.message }));
return;
}

    // Track running jobs so the UI can send signals (like Ctrl+C)
    runningJobs.set(jobId, { child, isPosix });
    // Nothing is ever typed into a command, so give it end-of-input now.
    // Otherwise `cat`, `python`, `node` etc. wait for stdin until the 120 s kill.
    try { child.stdin.on('error', () => { }); child.stdin.end(); } catch (e) { }

    let settled = false;
    let timedOut = false;
    const startedAt = Date.now();

    // ---- capture: head + tail, capped AFTER appending ----
    const HEAD = 60000, TAIL = 140000;
    const cap = { stdout: { head: '', tail: '', bytes: 0, csi: 0, dropped: 0 },
                  stderr: { head: '', tail: '', bytes: 0, csi: 0, dropped: 0 } };
    // Only CSI (ESC [ ... final) counts. A progress bar's \r does not, which is
    // what keeps this from misfiring on ordinary output.
    const CSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]/g;
    const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)|\x1b[@-_]/g;
    function capture(stream, text) {
      const c = cap[stream];
      c.bytes += text.length;
      CSI.lastIndex = 0;
      let m; while ((m = CSI.exec(text))) c.csi += m[0].length;
      if (c.head.length < HEAD) {
        const room = HEAD - c.head.length;
        c.head += text.slice(0, room);
        text = text.slice(room);
      }
      if (text) {
        c.tail += text;
        if (c.tail.length > TAIL) { c.dropped += c.tail.length - TAIL; c.tail = c.tail.slice(-TAIL); }
      }
    }
    function captured(stream) {
      const c = cap[stream];
      if (!c.dropped) return c.head + c.tail;
      return c.head + '\n[Prometheus: ' + c.dropped + ' characters omitted]\n' + c.tail;
    }

    // ---- live relay ceiling: the browser must never be flooded ----
    const RELAY_MAX = 65536;
    let relayed = 0, relayCut = false;
    function relay(stream, text) {
      if (relayCut) return;
      const room = RELAY_MAX - relayed;
      if (text.length > room) {
        relayCut = true;
        if (room > 0) { relayed += room; broadcast('command_output', { jobId, stream, chunk: text.slice(0, room) }); }
        broadcast('command_output', { jobId, stream: 'stderr',
          chunk: '\n[Prometheus: live output capped. The result below carries the captured text.]\n' });
        return;
      }
      relayed += text.length;
      broadcast('command_output', { jobId, stream, chunk: text });
    }

    const killTree = () => { if (child.pid) killTreeById(child.pid); };
    const timer = setTimeout(() => { timedOut = true; killTree(); }, timeoutMs);

    // ---- interactive-program detector ----
    const INTERACTIVE_MS = 400, INTERACTIVE_BYTES = 2048, INTERACTIVE_CSI_RATIO = 0.35;
    let interactive = false, probeTimer = null, escalate = null;
    function stopInteractive() {
      broadcast('command_output', { jobId, stream: 'stderr',
        chunk: '\n[Prometheus: this program redraws the screen continuously. Stopped automatically — same as pressing Stop.]\n' });
      // Same path the Stop button uses: SIGINT to the group, then SIGKILL.
      relayCut = true;   // nothing more goes to the live terminal
      try { if (isPosix && child.pid) process.kill(-child.pid, 'SIGINT'); else if (child.pid) killTreeById(child.pid); } catch (e) { }
      escalate = setTimeout(killTree, 250);
    }
    function checkInteractive() {
      if (settled || interactive || probeTimer) return;
      const bytes = cap.stdout.bytes + cap.stderr.bytes;
      if (bytes < INTERACTIVE_BYTES) return;
      const wait = Math.max(0, INTERACTIVE_MS - (Date.now() - startedAt));
      probeTimer = setTimeout(() => {
        probeTimer = null;
        if (settled) return;                       // it exited on its own: not interactive
        const b = cap.stdout.bytes + cap.stderr.bytes;
        const ratio = b ? (cap.stdout.csi + cap.stderr.csi) / b : 0;
        if (ratio >= INTERACTIVE_CSI_RATIO) { interactive = true; stopInteractive(); }
      }, wait);
    }

    // A screen-rewriting program has no readable log. Give the AI a short,
    // plain-text verdict instead of thousands of escape codes.
    function makeTuiReport(code, csiRatio, wasKilled) {
      const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
      const cmd = v.command.length > 80 ? v.command.slice(0, 80) + '…' : v.command;
      const how = wasKilled
        ? 'started fine and was stopped automatically after ' + secs + 's'
        : 'ran for ' + secs + 's and exited (code ' + code + ')';
      return ('COMMAND: ' + cmd + '\nThis is a full-screen/animated terminal program; it ' + how +
        '. Its output is screen-control codes, so none is shown. This is NOT an error: do not retry it. ' +
        'Treat the step as done, or ask the user to check it visually.').slice(0, 400);
    }

    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (probeTimer) { clearTimeout(probeTimer); probeTimer = null; }
      if (escalate) { clearTimeout(escalate); escalate = null; }
      runningJobs.delete(jobId);

      const totalBytes = cap.stdout.bytes + cap.stderr.bytes;
      const totalCsi = cap.stdout.csi + cap.stderr.csi;
      const csiRatio = totalBytes ? totalCsi / totalBytes : 0;
      
      // If output is dominated by ANSI escapes, it's a TUI/animation program.
      // The raw output is useless to the AI and too large to send.
      const isTui = interactive || (totalBytes >= 8192 && csiRatio >= 0.5 && code === 0);

      broadcast('command_complete', { jobId: jobId, code: isTui ? 0 : (code == null ? -1 : code), command: v.command, cwd: c.cwd });
      resolve(reply.send({
        code: code, signal: signal || null, timedOut: timedOut,
        interactive: isTui,
        brief: isTui ? makeTuiReport(code, csiRatio, interactive) : '',
        stdout: isTui ? '' : captured('stdout'),
        stderr: isTui ? (timedOut ? ('[Prometheus: killed after ' + Math.round(timeoutMs / 1000) + 's timeout]') : '') : captured('stderr') + (timedOut ? ('\n[Prometheus: killed after ' + Math.round(timeoutMs / 1000) + 's timeout]') : ''),
        cwd: c.cwd, command: v.command, jobId: jobId,
        bytesReceived: totalBytes
      }));
    };

    child.stdout.on('data', function (d) {
      const text = d.toString();
      if (!text) return;
      capture('stdout', text); relay('stdout', text); checkInteractive();
    });

    child.stderr.on('data', function (d) {
      const text = d.toString();
      if (!text) return;
      capture('stderr', text); relay('stderr', text); checkInteractive();
    });

      child.on('error', function (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        runningJobs.delete(jobId);
        broadcast('command_complete', { jobId: jobId, code: -1, error: err.message });
        resolve(reply.code(500).send({ error: err.message, jobId: jobId }));
      });

    // 'exit' = the shell is gone. If a grandchild still holds the pipes, do not wait forever.
    child.on('exit', function (code, signal) { setTimeout(() => finish(code, signal), interactive ? 0 : 1500); });
    child.on('close', function (code, signal) { finish(code, signal); });
  });
});

// ---------- INTERACTIVE TERMINAL (Send signals like Ctrl+C) ----------
app.post('/run/:jobId/signal', async (request, reply) => {
  const jobId = request.params.jobId;
  const signal = request.body && request.body.signal ? request.body.signal : 'SIGINT';
  
  const job = runningJobs.get(jobId);
  if (!job) {
    return reply.code(404).send({ error: 'Job not found or already finished.' });
  }
  
  const { child, isPosix } = job;
  try {
    if (isPosix && child.pid) {
      // Send signal to the process group to catch shell and children
      process.kill(-child.pid, signal);
    } else if (child.pid) {
      // Windows has no graceful Ctrl+C for a detached tree: force-kill the tree.
      killTreeById(child.pid);
    } else {
      return reply.code(500).send({ error: 'Child process PID not available.' });
    }
    return { ok: true, signal };
  } catch (e) {
    // ESRCH means process already dead, which is fine
    if (e.code === 'ESRCH') return { ok: true, signal, note: 'Process already exited' };
    return reply.code(500).send({ error: 'Failed to send signal: ' + e.message });
  }
});

// ---------- HTR-08: native input (SZ; consent-gated, PID-scoped, killable) ----------
// The module owns policy and state; this block only wires it in.
// Auth is the existing default-deny hook above — no auth line is touched.
require('./native-input').register(app, {
  validateCwd,
  getOwnedPids: () => {
    const pids = new Set();
    for (const job of runningJobs.values()) {
      if (job && job.child && job.child.pid) pids.add(job.child.pid);
    }
    try {
      for (const p of require('./processes').list()) {
        if (p && p.alive && p.pid) pids.add(p.pid);
      }
    } catch (e) { /* processes service not up yet */ }
    return pids;
  }
});

// ---------- OCM-14: opencode engine status (read-only; same default-deny hook) ----------
require('./opencode-engine').register(app);

// ---------- OCM-02: OpenAI-compatible /v1 facade (additive; protected by the auth hook above) ----------
const facade = require('./v1-facade');
facade.register(app, { providers: require('./providers') });

// OCM-03: attach the chrome-driver once it's created, and forward every driver
// event to the facade so pending completions can resolve with the captured reply.
// This wiring happens after app.listen() in the startup IIFE below.

// ---------- STATIC FILE SERVING (Forge UI) ----------
const FORGE_DIR = path.join(__dirname, '..', 'forge');

app.register(fastifyStatic, {
root: FORGE_DIR,
prefix: '/',
decorateReply: false,
});
// HTR-02: the shared command policy is browser-importable ESM. Pure logic, no
// secrets; public like the rest of the static Forge files.
app.register(fastifyStatic, {
root: path.join(__dirname, '..', 'shared'),
prefix: '/shared/',
decorateReply: false,
});

// ---------- PLUGIN API ROUTES ----------

// Expose available tools to the Forge UI / AI
app.get('/api/tools', async (request, reply) => {
  return { tools: registry.getToolDefinitions() };
});

// Execute a tool (Protected by token auth hook)
app.post('/api/tools/:name/execute', async (request, reply) => {
  const toolName = request.params.name;
  const args = request.body || {};

  try {
    const result = await registry.executeTool(toolName, args);
    return { success: true, result };
  } catch (e) {
    reply.code(400);
    return { success: false, error: e.message };
  }
});

// Fallback: serve index.html for unmatched GET routes (SPA behavior)
// ---------- UPDATE CHECKER (GitHub releases; stage A: check + notify) ----------
require('./update-check').register(app);

app.setNotFoundHandler((request, reply) => {
  reply.code(404).send({ error: 'Unknown endpoint' });
});

// ---------- PLUGIN INITIALIZATION ----------
async function initializePlugins() {
    const manifests = loadPlugins();
    console.log(`[Prometheus Bridge] Found ${manifests.length} valid plugin(s).`);

    for (const manifest of manifests) {
        registry.registerPlugin(manifest);

        if (manifest.environments && manifest.environments.bridge) {
            const entryPath = path.join(manifest._dir, manifest.environments.bridge.entry);
            if (fs.existsSync(entryPath)) {
                try {
                    delete require.cache[require.resolve(entryPath)];
                    const pluginModule = require(entryPath);
                    
                    if (typeof pluginModule.init === 'function') {
                        // Correctly awaiting async tool/MCP plugin registers
                        await pluginModule.init(app, registry, manifest.config || {});
                        console.log(`[Prometheus Bridge] Loaded bridge environment for: ${manifest.name}`);
                    } else {
                        console.warn(`[Prometheus Bridge] Plugin ${manifest.id} missing init() export.`);
                    }
                } catch (e) {
                    // CHANGED: Log the full error object 'e' instead of just 'e.message' 
                    // to see the stack trace when plugins fail to initialize.
                    console.error(`[Prometheus Bridge] Failed to load plugin ${manifest.id}:`, e);
                }
            }
        }
    }
}

// Wrap startup in an async IIFE
(async () => {
    try {
        // 1. Fully resolve plugin attachments
        await initializePlugins();

        // 2. Await modern Fastify listen sequence 
        // (Fastify v4 resolves to the address string on success)
        const address = await app.listen({ port: PORT, host: '127.0.0.1' });
        
        // ---------- START SUCCESS ----------
        console.log('');
        console.log(`[Prometheus Bridge v4 — Fastify] ${address}`);
        console.log('  default cwd : ' + process.cwd());
        console.log('  token file  : ' + TOKEN_FILE);
        console.log('  token       : ' + (TOKEN || '(none)'));
        console.log('');
        console.log('Paste that token into Forge, then set a Project Path per workspace.');

        // ---------- AGENT WEBSOCKET HUB (Chrome driver) ----------
        const createChromeDriver = require('./chrome-driver');
        const extSockets = new Set();
        const forgeSockets = new Set();
                const pushToForge = (p) => {
          if (facade.onDriverEvent(p)) return;
          for (const f of forgeSockets) { try { f.send(JSON.stringify(p)); } catch (e) { } }
        };
        const driver = createChromeDriver({
          providers: require('./providers'),
          hasExt: () => extSockets.size > 0,
          pushToForge,
          sendToExt: (m) => { for (const e of extSockets) { try { e.send(JSON.stringify(m)); } catch (e) { } } }
        });
        facade.attachDriver(driver);
        const control = require('./browser-control')({
          hasExt: () => extSockets.size > 0,
          sendToExt: (m) => { for (const x of extSockets) { try { x.send(JSON.stringify(m)); } catch (e) { } } },
          bridgePort: PORT
        });
        registry.registerService('browser-control', control);
        const processes = require('./processes');
        registry.registerService('processes', processes);
        const wss = new WebSocketServer({ noServer: true });
        app.server.on('upgrade', (req, socket, head) => {
          let u; try { u = new URL(req.url, 'http://127.0.0.1'); } catch (e) { socket.destroy(); return; }
          if (u.pathname !== '/agent-ws') { socket.destroy(); return; }
          const isExt = (req.headers.origin || '').startsWith('chrome-extension://');
          const token = u.searchParams.get('token') || '';
          if (!isExt && token !== TOKEN) { socket.destroy(); return; }
          wss.handleUpgrade(req, socket, head, (ws) => {
            const pool = isExt ? extSockets : forgeSockets;
            pool.add(ws);
            ws.on('close', () => pool.delete(ws));
            ws.on('error', () => pool.delete(ws));
            ws.on('message', (data) => {
              let msg; try { msg = JSON.parse(data); } catch (e) { return; }
              try {
                if (isExt) { if (/^CDP_/.test(String(msg.action))) control.handleExt(msg); else driver.handleExt(msg); }
                else { const replies = driver.handleForge(msg) || []; for (const r of replies) ws.send(JSON.stringify(r)); }
              } catch (e) { console.warn('[chrome-driver]', e.message); }
            });
            ws.send(JSON.stringify({ action: 'WS_HELLO', role: isExt ? 'ext' : 'forge' }));
          });
        });
        console.log('[Prometheus Bridge] agent WebSocket hub on /agent-ws');

    } catch (err) {
        // Catch-all for both plugin failures and port/binding conflicts
        console.error('[Prometheus Bridge] Failed to start:', err.stack || err.message);
        process.exit(1);
    }
})();
