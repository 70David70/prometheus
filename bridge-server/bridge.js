const http = require('http');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = process.env.QWEN_BRIDGE_PORT ? Number(process.env.QWEN_BRIDGE_PORT) : 4321;
const TOKEN_FILE = path.join(os.homedir(), '.config', 'qwen-cockpit', 'bridge-token');

// ---------- SAFETY LAYER 1: whitelist ----------
// To allow a NEW tool, add its prefix here. A trailing SPACE means "this word + arguments".
// './' means "any compiled executable inside the project folder" (guarded below).
const ALLOWED_PREFIXES = [
  'npm ', 'npx ', 'node ', 'python ', 'python3 ', 'pip ', 'pip3 ', 'go ', 'cargo ', 'rustc ',
  'git status', 'git diff', 'git log', 'git branch', 'git add', 'git commit',
  'git rm', 'git mv', 'git checkout', 'git stash', 'git show', 'git init', 'git config',
  'gcc ', 'g++ ', 'clang ', 'clang++ ', 'make ', 'cmake ', 'ninja ', 'dotnet ',
  'ldd ', 'nm ', 'valgrind ', 'gdb ', 'objcopy ', 'strip ', 'ar ', 'ranlib ',
  'godot ', 'godot4 ',
  'objdump ', 'readelf ', 'strings ', 'file ', 'hexdump ', 'xxd ', 'binwalk ',
  'rabin2 ', 'rz-bin ', 'radare2 ', 'r2 ', 'strace ', 'ltrace ',
  './', 'chmod ', 'mkdir ', 'touch ', 'cp ', 'mv ',
  'ls', 'dir', 'cat', 'type', 'echo', 'pwd', 'head', 'tail', 'wc',
  'grep', 'find', 'which', 'whoami', 'uname', 'tar ', 'unzip ', 'zip ', 'java ', 'javac '
];

// ---------- SAFETY LAYER 2: dangerous-pattern blocklist ----------
// Defense in depth. Even if a command passes the whitelist, these patterns reject it.
// This is what stops "sudo rm -rf /" and friends.
const DANGEROUS_PATTERNS = [
  { re: /\bsudo\b/i,                                    why: 'privilege escalation (sudo)' },
  { re: /\bsu\s/i,                                      why: 'user switch (su)' },
  { re: /\brm\s+(-\w+\s+)*-\w*r/i,                      why: 'recursive rm' },
  { re: /\brm\s+(-\w+\s+)*(~|\$HOME)\b/i,               why: 'rm of home directory' },
  { re: /\brm\s+(-\w+\s+)*\/(\s|$)/i,                   why: 'rm of root directory' },
  { re: /\bmkfs/i,                                      why: 'filesystem format (mkfs)' },
  { re: /\bdd\b/i,                                      why: 'raw disk tool (dd)' },
  { re: /\b(shred|wipe|scrub)\b/i,                      why: 'secure erase tool' },
  { re: /\b(shutdown|reboot|halt|poweroff)\b/i,         why: 'power control' },
  { re: /\bchown\b/i,                                   why: 'ownership change (chown)' },
  { re: /\bchmod\s+(-\w+\s+)*\d{3,4}\s+(~|\$HOME|\*|\/)/, why: 'chmod on home/root/star' },
  { re: /\b(useradd|userdel|usermod|passwd)\b/i,        why: 'account management' },
  { re: /\bcrontab\b/i,                                 why: 'scheduled task (crontab)' },
  { re: /(iptables|nftables|\bufw\b|firewall-cmd)/i,    why: 'firewall modification' },
  { re: /\/dev\/(sd[a-z]|nvme|hd[a-z]|disk|mmcblk|xvd)/i, why: 'raw block device' },
  { re: /\/etc\/(passwd|shadow|sudoers|hosts)\b/i,      why: 'critical system file' },
  { re: /\/boot\//i,                                    why: 'boot partition' },
  { re: /\bkill(all)?\s+(-\w+\s+)*1\b/i,                why: 'kill PID 1 (init)' },
  { re: /:\(\)\s*\{/,                                   why: 'fork bomb' },
  { re: /\b(curl|wget)\b[^|]*\|\s*(ba|z|da)?sh/i,       why: 'piping remote script into a shell' }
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

// ---------- SSE PUSH SPINE ----------
const sseClients = new Set();

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try { res.write(payload); } catch (e) { sseClients.delete(res); }
  }
}
// Expose for future internal bridge modules (e.g. heartbeat scheduler)
global.bridgeBroadcast = broadcast;
// ------------------------------------

if (!TOKEN) {
    console.error(
        "[Prometheus Bridge] Could not create or read the bridge token. " +
        "Refusing to start without authentication."
    );
    process.exit(1);
}
const FORBIDDEN_CHARS = /[;&`<>\n\r]/;

function segmentAllowed(seg) {
  return ALLOWED_PREFIXES.some(function (p) {
    if (p.endsWith(' ')) return seg.startsWith(p);

    // './' → allow any compiled executable in the project folder, but:
    //   - must actually have a name after ./
    //   - must NOT contain path traversal (..)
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

function validateCommand(raw) {
  const command = String(raw || '').trim();
  if (!command) return { ok: false, reason: 'Empty command.' };

  // Layer 2 first: reject anything dangerous regardless of whitelist.
  const dang = checkDangerous(command);
  if (!dang.ok) return dang;

  if (FORBIDDEN_CHARS.test(command)) {
    return { ok: false, reason: 'Forbidden character ( ; & ` < > or newline ). Redirection and chaining are blocked.' };
  }
  if (command.indexOf('$(') !== -1) {
    return { ok: false, reason: 'Command substitution is not allowed.' };
  }

  const segments = command.split('|').map(function (s) { return s.trim(); }).filter(Boolean);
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
function findDirs(targetName, opts) {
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

  function walk(dir, depth) {
    if (results.length >= limit || Date.now() > deadline || depth > maxDepth) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }

    for (const e of entries) {
      if (results.length >= limit || Date.now() > deadline) return;
      if (!e.isDirectory()) continue;
      if (e.name.startsWith('.') || skip.has(e.name)) continue;

      const full = path.join(dir, e.name);
      if (e.name.toLowerCase() === needle) { results.push(full); continue; }
      walk(full, depth + 1);
    }
  }

  walk(root, 0);
  return { matches: results, timedOut: Date.now() > deadline, searchedRoot: root };
}

// ---------- project tree (for the upcoming Project Awareness feature) ----------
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

// ---------- safe file read (for the upcoming Project Awareness feature) ----------
// Only reads files INSIDE the project folder. Blocks path traversal, dotfiles, huge/binary files.
function safeRead(requested, cwd) {
    const root = path.resolve(cwd);
    const raw = String(requested || "").trim();

    if (!raw) {
        return { ok: false, reason: "Missing file path." };
    }

    const abs = path.isAbsolute(raw)
        ? path.resolve(raw)
        : path.resolve(root, raw);

    // First enforce lexical containment.
    const lexicalRel = path.relative(root, abs);

    if (
        lexicalRel === ".." ||
        lexicalRel.startsWith(".." + path.sep) ||
        path.isAbsolute(lexicalRel)
    ) {
        return { ok: false, reason: "Path escapes the project folder." };
    }

    if (lexicalRel.split(path.sep).some(part => part.startsWith("."))) {
        return {
            ok: false,
            reason: "Refusing to read a hidden/dot file."
        };
    }

    let realRoot;
    let realFile;

    try {
        realRoot = fs.realpathSync(root);
        realFile = fs.realpathSync(abs);
    } catch (e) {
        return { ok: false, reason: "File not found." };
    }

    // Then enforce real-path containment so a symlink cannot escape the root.
    const realRel = path.relative(realRoot, realFile);

    if (
        realRel === ".." ||
        realRel.startsWith(".." + path.sep) ||
        path.isAbsolute(realRel)
    ) {
        return { ok: false, reason: "Path escapes the project folder through a symlink." };
    }

    if (realRel.split(path.sep).some(part => part.startsWith("."))) {
        return {
            ok: false,
            reason: "Refusing to read a hidden/dot file."
        };
    }

    let stat;

    try {
        stat = fs.statSync(realFile);
    } catch (e) {
        return { ok: false, reason: "File not found." };
    }

    if (!stat.isFile()) {
        return { ok: false, reason: "Not a file." };
    }

    if (stat.size > 500000) {
        return { ok: false, reason: "File too large (>500KB)." };
    }

    try {
        const content = fs.readFileSync(realFile, "utf8");

        return {
            ok: true,
            content,
            path: lexicalRel,
            size: stat.size
        };
    } catch (e) {
        return {
            ok: false,
            reason: "Could not read (binary file?): " + e.message
        };
    }
}

// ---------- server ----------
const server = http.createServer(function (req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Bridge-Token');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // --- MOVED UP: Define url, sent, and json FIRST ---
      const url = new URL(req.url, 'http://127.0.0.1');
  let sent = false;

  // --- SSE PUSH SPINE ENDPOINT ---
  if (req.method === 'GET' && url.pathname === '/events') {
    // EventSource doesn't support custom headers, so we accept token via query string
    const providedToken = url.searchParams.get('token') || '';
    if (TOKEN && providedToken !== TOKEN) {
      res.writeHead(401, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
      res.end('Unauthorized');
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });

    res.write(`event: connected\ndata: {"status":"ok"}\n\n`);
    sseClients.add(res);

    // Keepalive ping every 15 seconds to prevent proxy/browser timeouts
    const keepalive = setInterval(() => {
      try { res.write(`: ping\n\n`); } catch (e) { clearInterval(keepalive); }
    }, 15000);

    req.on('close', () => {
      clearInterval(keepalive);
      sseClients.delete(res);
    });
    return; // Keep connection open
  }
  // ---------------------------------

  // --- STATIC FILE SERVER (Prometheus UI) ---
  const MIME_TYPES = {
    '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
    '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml'
  };
  const FORGE_DIR = path.join(__dirname, '..', 'forge');

  if (req.method === 'GET') {
    let safePath = decodeURIComponent(url.pathname);
    safePath = path.normalize(safePath).replace(/^(\.\.[\/\\])+/, '');
    if (safePath === '/' || safePath === '') safePath = '/index.html';
    
    const filePath = path.join(FORGE_DIR, safePath);
    
    // Security: ensure we don't escape the forge folder
    if (filePath.startsWith(FORGE_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      if (sent) return; sent = true;
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'text/plain' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }
  }
  // ------------------------------------------

  function json(status, obj) {
    if (sent) return;
    sent = true;
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  }

  const PLUGINS_DIR = path.join(__dirname, '..', 'plugins');

  if (req.method === 'GET' && url.pathname === '/plugins') {
    try {
      if (!fs.existsSync(PLUGINS_DIR)) fs.mkdirSync(PLUGINS_DIR, { recursive: true });
      const files = fs.readdirSync(PLUGINS_DIR).filter(f => f.endsWith('.js'));
      return json(200, { plugins: files });
    } catch (e) {
      return json(200, { plugins: [] });
    }
  }

  const pluginMatch = url.pathname.match(/^\/plugin\/([a-zA-Z0-9_.-]+\.js)$/);
  if (req.method === 'GET' && pluginMatch) {
    const p = path.join(PLUGINS_DIR, pluginMatch[1]);
    if (fs.existsSync(p)) {
      if (sent) return; sent = true;
      res.writeHead(200, { 'Content-Type': 'application/javascript', 'Access-Control-Allow-Origin': '*' });
      res.end(fs.readFileSync(p, 'utf8'));
      return;
    }
    return json(404, { error: 'Plugin not found' });
  }

  // token gate (health stays open so the UI can detect the bridge)
  if (url.pathname !== '/health' && TOKEN) {
    const provided = String(req.headers['x-bridge-token'] || '');
    if (provided !== TOKEN) return json(401, { error: 'Invalid or missing bridge token.' });
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    return json(200, { status: 'ok', version: 3, cwd: process.cwd(), tokenRequired: Boolean(TOKEN) });
  }

  if (req.method === 'GET' && url.pathname === '/info') {
    return json(200, { cwd: process.cwd(), home: os.homedir(), platform: process.platform, port: PORT });
  }

  if (req.method === 'GET' && url.pathname === '/find') {
    const name = String(url.searchParams.get('name') || '').trim();
    if (!name) return json(400, { error: 'Missing ?name=' });
    return json(200, findDirs(name, {}));
  }

  if (req.method === 'GET' && url.pathname === '/tree') {
    const c = validateCwd(url.searchParams.get('cwd') || '');
    if (!c.ok) return json(400, { error: c.reason });
    const depth = Math.min(parseInt(url.searchParams.get('depth') || '3', 10) || 3, 6);
    return json(200, buildTree(c.cwd, { maxDepth: depth }));
  }

  if (req.method === 'POST' && url.pathname === '/read') {
    let body = '';
    req.on('data', function (chunk) { body += chunk; if (body.length > 1000000) req.destroy(); });
    req.on('end', function () {
      let payload;
      try { payload = JSON.parse(body || '{}'); } catch (e) { return json(400, { error: 'Invalid JSON body.' }); }
      const c = validateCwd(payload.cwd);
      if (!c.ok) return json(400, { error: c.reason });
      if (!payload.path) return json(400, { error: 'Missing "path".' });
      const r = safeRead(payload.path, c.cwd);
      if (!r.ok) return json(403, { error: r.reason });
      return json(200, r);
    });
    return;
  }

    if (req.method === 'POST' && url.pathname === '/run') {
    let body = '';
    req.on('data', function (chunk) { body += chunk; if (body.length > 1000000) req.destroy(); });
    req.on('end', function () {
      let payload;
      try { payload = JSON.parse(body || '{}'); } catch (e) { return json(400, { error: 'Invalid JSON body.' }); }

      const v = validateCommand(payload.command);
      if (!v.ok) return json(403, { error: v.reason, blocked: true });

      const c = validateCwd(payload.cwd);
      if (!c.ok) return json(400, { error: c.reason });

      // Client can send a jobId for SSE correlation; generate one if missing
      const jobId = payload.jobId || 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

      let child;
      try {
        child = spawn(v.command, { shell: true, cwd: c.cwd, timeout: 120000 });
      } catch (e) {
        return json(500, { error: 'Spawn failed: ' + e.message });
      }

      let stdout = '', stderr = '';
      const MAX = 200000;

      // Stream stdout chunks via SSE in real-time
      child.stdout.on('data', function (d) {
        const chunk = d.toString();
        if (stdout.length < MAX) stdout += chunk;
        broadcast('command_output', { jobId: jobId, stream: 'stdout', chunk: chunk });
      });

      // Stream stderr chunks via SSE in real-time
      child.stderr.on('data', function (d) {
        const chunk = d.toString();
        if (stderr.length < MAX) stderr += chunk;
        broadcast('command_output', { jobId: jobId, stream: 'stderr', chunk: chunk });
      });

      child.on('error', function (err) {
        broadcast('command_complete', { jobId: jobId, code: -1, error: err.message });
        json(500, { error: err.message, jobId: jobId });
      });

      child.on('close', function (code) {
        // Broadcast completion via SSE
        broadcast('command_complete', {
          jobId: jobId, code: code, command: v.command, cwd: c.cwd
        });
        // Still return full result via HTTP for backward compatibility (loop, plugins)
        json(200, { code: code, stdout: stdout, stderr: stderr, cwd: c.cwd, command: v.command, jobId: jobId });
      });
    });
    return;
  }

  json(404, { error: 'Unknown endpoint' });
});

server.listen(PORT, '127.0.0.1', function () {
  console.log('');
  console.log('[Qwen Cockpit Bridge v3] http://127.0.0.1:' + PORT);
  console.log('  default cwd : ' + process.cwd());
  console.log('  token file  : ' + TOKEN_FILE);
  console.log('  token       : ' + (TOKEN || '(none)'));
  console.log('');
  console.log('Paste that token into the tool once, then set a Project Path per workspace.');
});