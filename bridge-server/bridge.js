// bridge-server/bridge.js
// Prometheus Bridge v4 — Fastify-based local server.
// Serves Forge UI, executes validated commands, reads project files,
// and pushes real-time events via SSE.

const Fastify = require('fastify');
const fastifyStatic = require('@fastify/static');
const fastifyCors = require('@fastify/cors');
const { spawn } = require('child_process');

// ---------- command engine: PTY when available, pipes otherwise ----------
// node-pty gives commands a real terminal (isatty() === true, TERM set), so
// interactive programs work. If the native module is missing or fails to load
// (e.g. Windows without build tools), we log it and keep the old pipe engine.
// Debug switch: PROMETHEUS_NO_PTY=1 forces the pipe engine for comparison.
let pty = null;
try {
  pty = require('node-pty');
  console.log('[Prometheus Bridge] Command engine: PTY (node-pty).');
} catch (e) {
  console.warn('[Prometheus Bridge] node-pty unavailable (' + e.message + '). Using pipe engine (no TTY).');
}

// A PTY emits terminal control codes (cursor moves, colors, screen clears).
// Strip them so the AI report and the Forge terminal stay readable.
function stripAnsi(s) {
  return String(s)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '')
    .replace(/\x1b[\x20-\x2f]*[\x30-\x7e]/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// ---------- command shell (VS Code style: Git Bash on Windows when present) ----------
// Windows: prefer Git for Windows' bash so the AI can use the same POSIX commands
// on every OS (ls, cat, ./program). Override with PROMETHEUS_SHELL=<path to a
// bash-compatible shell>. Falls back to cmd.exe when Git Bash is not installed.
// Never picks C:\Windows\System32\bash.exe — that one is the WSL launcher and
// would break Windows working directories.
function resolveCommandShell() {
  if (process.platform !== 'win32') {
    return { path: process.env.PROMETHEUS_SHELL || process.env.SHELL || '/bin/sh', kind: 'posix' };
  }
  const candidates = [];
  if (process.env.PROMETHEUS_SHELL) candidates.push(process.env.PROMETHEUS_SHELL);
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const la = process.env.LOCALAPPDATA || '';
  candidates.push(path.join(pf, 'Git', 'bin', 'bash.exe'));
  candidates.push(path.join(pf86, 'Git', 'bin', 'bash.exe'));
  if (la) candidates.push(path.join(la, 'Programs', 'Git', 'bin', 'bash.exe'));
  for (const c of candidates) {
    try { if (c && fs.existsSync(c)) return { path: c, kind: 'bash' }; } catch (e) { /* keep looking */ }
  }
  console.warn('[Prometheus Bridge] Git Bash not found - using cmd.exe. Install Git for Windows for POSIX commands.');
  return { path: process.env.COMSPEC || 'cmd.exe', kind: 'cmd' };
}
const COMMAND_SHELL = resolveCommandShell();
console.log('[Prometheus Bridge] Command shell: ' + COMMAND_SHELL.path + ' (' + COMMAND_SHELL.kind + ')');
const { loadPlugins } = require('./plugin-loader');
const { CapabilityRegistry } = require('./plugin-registry');

const PORT = process.env.QWEN_BRIDGE_PORT ? Number(process.env.QWEN_BRIDGE_PORT) : 4321;
const registry = new CapabilityRegistry();
const TOKEN_FILE = path.join(os.homedir(), '.config', 'qwen-cockpit', 'bridge-token');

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
  './', '.\\', 'chmod ', 'mkdir ', 'touch ', 'cp ', 'mv ',
  'ls', 'dir', 'cat', 'type', 'echo', 'pwd', 'head', 'tail', 'wc',
  'grep', 'find', 'which', 'whoami', 'uname', 'tar ', 'unzip ', 'zip ', 'java ', 'javac '
];

// ---------- SAFETY LAYER 2: dangerous-pattern blocklist ----------
const DANGEROUS_PATTERNS = [
  { re: /\bsudo\b/i, why: 'privilege escalation (sudo)' },
  { re: /\bsu\s/i, why: 'user switch (su)' },
  { re: /\brm\s+(-\w+\s+)*-\w*r/i, why: 'recursive rm' },
  { re: /\brm\s+(-\w+\s+)*(~|\$HOME)\b/i, why: 'rm of home directory' },
  { re: /\brm\s+(-\w+\s+)*\/(\s|$)/i, why: 'rm of root directory' },
  { re: /\bmkfs/i, why: 'filesystem format (mkfs)' },
  { re: /\bdd\b/i, why: 'raw disk tool (dd)' },
  { re: /\b(shred|wipe|scrub)\b/i, why: 'secure erase tool' },
  { re: /\b(shutdown|reboot|halt|poweroff)\b/i, why: 'power control' },
  { re: /\bchown\b/i, why: 'ownership change (chown)' },
  { re: /\bchmod\s+(-\w+\s+)*\d{3,4}\s+(~|\$HOME|\*|\/)/, why: 'chmod on home/root/star' },
  { re: /\b(useradd|userdel|usermod|passwd)\b/i, why: 'account management' },
  { re: /\bcrontab\b/i, why: 'scheduled task (crontab)' },
  { re: /(iptables|nftables|\bufw\b|firewall-cmd)/i, why: 'firewall modification' },
  { re: /\/dev\/(sd[a-z]|nvme|hd[a-z]|disk|mmcblk|xvd)/i, why: 'raw block device' },
  { re: /\/etc\/(passwd|shadow|sudoers|hosts)\b/i, why: 'critical system file' },
  { re: /\/boot\//i, why: 'boot partition' },
  { re: /\bkill(all)?\s+(-\w+\s+)*1\b/i, why: 'kill PID 1 (init)' },
  { re: /:\(\)\s*\{/, why: 'fork bomb' },
  { re: /\b(curl|wget)\b[^|]*\|\s*(ba|z|da)?sh/i, why: 'piping remote script into a shell' },
  { re: /\bfind\b[^|]*\s-(exec|execdir|ok|okdir|delete)\b/i, why: 'find with -exec/-delete' }
];

function checkDangerous(command) {
  for (const d of DANGEROUS_PATTERNS) {
    if (d.re.test(command)) {
      return { ok: false, reason: 'BLOCKED by safety filter (' + d.why + '): ' + command };
    }
  }
  return { ok: true };
}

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
    if (p.endsWith('/') || p.endsWith('\\')) {
      if (!seg.startsWith(p)) return false;
      const exe = seg.slice(p.length).split(/\s+/)[0];
      if (!exe) return false;
      if (exe.indexOf('..') !== -1) return false;
      return true;
    }
    return seg === p || seg.startsWith(p + ' ');
  });
}

function validateCommand(raw) {
  const command = String(raw || '').trim();
  if (!command) return { ok: false, reason: 'Empty command.' };
  const dang = checkDangerous(command);
  if (!dang.ok) return dang;
  if (FORBIDDEN_CHARS.test(command)) {
    return { ok: false, reason: 'Forbidden character ( ; & ` < > or newline ). Redirection and chaining are blocked.' };
  }
  if (command.indexOf('$(') !== -1) {
    return { ok: false, reason: 'Command substitution is not allowed.' };
  }
  const segments = command.split('|').map(s => s.trim()).filter(Boolean);
  if (!segments.length) return { ok: false, reason: 'Empty command.' };
  for (const seg of segments) {
    if (!segmentAllowed(seg)) {
      return { ok: false, reason: 'Not whitelisted: ' + seg };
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
function safeRead(requested, cwd) {
  const root = path.resolve(cwd);
  const raw = String(requested || "").trim();
  if (!raw) return { ok: false, reason: "Missing file path." };

  const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw);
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
  const r = safeRead(payload.path, c.cwd);
  if (!r.ok) return reply.code(403).send({ error: r.reason });
  return r;
});

app.post('/run', async (request, reply) => {
  const payload = request.body || {};
  const v = validateCommand(payload.command);
  if (!v.ok) return reply.code(403).send({ error: v.reason, blocked: true });

  const c = validateCwd(payload.cwd);
  if (!c.ok) return reply.code(400).send({ error: c.reason });

  const jobId = payload.jobId || 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

   return new Promise((resolve) => {
    const isPosix = process.platform !== 'win32';
    const usePty = !!pty && !process.env.PROMETHEUS_NO_PTY;
    const shellArgs = COMMAND_SHELL.kind === 'cmd'
      ? ['/d', '/s', '/c', v.command]
      : ['-c', v.command];
    let child;
    try {
      if (usePty) {
        // A real pseudo-terminal: isatty() is true inside the command.
        // CHERE_INVOKING keeps Git Bash from cd-ing to $HOME.
        child = pty.spawn(COMMAND_SHELL.path, shellArgs, {
          name: 'xterm-256color',
          cols: 120,
          rows: 30,
          cwd: c.cwd,
          env: Object.assign({}, process.env, { TERM: 'xterm-256color', CHERE_INVOKING: '1' })
        });
      } else if (COMMAND_SHELL.kind === 'cmd') {
        // Old pipe behavior (cmd.exe via Node's shell option).
        child = spawn(v.command, { shell: true, cwd: c.cwd, detached: isPosix });
      } else {
        // Spawn bash/sh explicitly. Node's shell:true would pass cmd.exe flags
        // (/d /s /c) to bash on Windows, which bash does not understand.
        // detached = own process group on POSIX, so the whole tree can be killed.
        child = spawn(COMMAND_SHELL.path, shellArgs, { cwd: c.cwd, detached: isPosix, windowsHide: true });
      }
    } catch (e) {
      resolve(reply.code(500).send({ error: 'Spawn failed: ' + e.message }));
      return;
    }

    // Track running jobs so the UI can send signals (like Ctrl+C)
    runningJobs.set(jobId, { child, isPosix, pty: usePty });

    let stdout = '', stderr = '';
    let settled = false;
    let timedOut = false;
    const MAX = 200000;

    const killTree = () => {
      try { if (isPosix && child.pid) process.kill(-child.pid, 'SIGKILL'); else if (child.pid) child.kill('SIGKILL'); }
      catch (e) { try { child.kill('SIGKILL'); } catch (e2) { /* already gone */ } }
    };
    const timer = setTimeout(() => { timedOut = true; killTree(); }, 120000);

    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      runningJobs.delete(jobId);
      broadcast('command_complete', { jobId: jobId, code: code, command: v.command, cwd: c.cwd });
      resolve(reply.send({
        code: code, signal: signal || null, timedOut: timedOut,
        stdout: stdout,
        stderr: timedOut ? stderr + '\n[Prometheus: killed after 120s timeout]' : stderr,
        cwd: c.cwd, command: v.command, jobId: jobId
      }));
    };

    if (usePty) {
      // A PTY has ONE combined stream (no separate stderr). Everything is
      // reported as stdout; control codes are stripped for readability.
      child.onData(function (data) {
        const chunk = stripAnsi(data);
        if (!chunk) return;
        if (stdout.length < MAX) stdout += chunk;
        broadcast('command_output', { jobId: jobId, stream: 'stdout', chunk: chunk });
      });
      child.onExit(function (ev) {
        // A timeout-kill must never look like success (explicit failure rule).
        const code = (timedOut && (ev.exitCode === 0 || ev.exitCode == null)) ? 1 : ev.exitCode;
        finish(code, ev.signal);
      });
    } else {
      child.stdout.on('data', function (d) {
        const chunk = d.toString();
        if (stdout.length < MAX) stdout += chunk;
        broadcast('command_output', { jobId: jobId, stream: 'stdout', chunk: chunk });
      });

      child.stderr.on('data', function (d) {
        const chunk = d.toString();
        if (stderr.length < MAX) stderr += chunk;
        broadcast('command_output', { jobId: jobId, stream: 'stderr', chunk: chunk });
      });

      child.on('error', function (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        broadcast('command_complete', { jobId: jobId, code: -1, error: err.message });
        resolve(reply.code(500).send({ error: err.message, jobId: jobId }));
      });

      // 'exit' = the shell is gone. If a grandchild still holds the pipes, do not wait forever.
      child.on('exit', function (code, signal) { setTimeout(() => finish(code, signal), 1500); });
      child.on('close', function (code, signal) { finish(code, signal); });
    }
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
  
  const { child, isPosix, pty: isPtyJob } = job;
  try {
    if (isPtyJob && !isPosix && signal === 'SIGINT') {
      // On a Windows PTY, Ctrl+C is a byte written into the terminal.
      child.write('\x03');
    } else if (isPosix && child.pid) {
      // Send signal to the process group to catch shell and children
      process.kill(-child.pid, signal);
    } else if (child.pid) {
      child.kill(signal);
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

// ---------- STATIC FILE SERVING (Forge UI) ----------
const FORGE_DIR = path.join(__dirname, '..', 'forge');

app.register(fastifyStatic, {
  root: FORGE_DIR,
  prefix: '/',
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

    } catch (err) {
        // Catch-all for both plugin failures and port/binding conflicts
        console.error('[Prometheus Bridge] Failed to start:', err.stack || err.message);
        process.exit(1);
    }
})();
