//plugins/web-dev/lib/serve.js
'use strict';
// web_serve (phase 2.5): serve a project folder statically on its OWN loopback port.
// Replaces the "write a daemon so /run's 120 s kill doesn't stop my dev server" dance.
// Pure Node http + fs: no spawn, no shell, no signals, portable. Same rails as the fixture:
// 127.0.0.1 only, never the bridge port, dotfiles and symlink escapes refused.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const BRIDGE_PORT = Number(process.env.QWEN_BRIDGE_PORT) || 4321;
const FIXTURE_PORT = Number(process.env.WEBDEV_FIXTURE_PORT) || 4322;
const FIRST_PORT = Number(process.env.WEBDEV_SERVE_PORT) || 4323;
const PORT_TRIES = 10;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.wasm': 'application/wasm', '.map': 'application/json; charset=utf-8',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf'
};

const servers = new Map();   // realpath of dir -> { port, server, url, dir }

function configRoots() {
  const roots = [];
  // The live config folder, whatever brand.json calls it.
  try { roots.push(require('../../../server/config-home').configDir()); } catch (e) { }
  // The legacy folder too: a rebrand can leave it behind, and it still holds a token.
  roots.push(path.join(os.homedir(), '.config', 'qwen-cockpit'));
  if (process.env.APPDATA) roots.push(path.join(process.env.APPDATA, 'qwen-cockpit'));
  return roots;
}
function inside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}
function validateDir(raw, cwd) {
  let s = String(raw || '').trim();
  if (!s) return { ok: false, reason: 'Pass dir: the absolute path of the project folder (usually the project root).' };
  // A relative dir (".", "dist") resolves against the project cwd. With no project
  // cwd it is still refused: never fall back to the bridge's own folder.
  if (!path.isAbsolute(s)) {
    const base = String(cwd || '').trim();
    if (!base || !path.isAbsolute(base)) return { ok: false, reason: 'dir must be an absolute path.' };
    s = path.resolve(base, s);
  }
  let real;
  try { real = fs.realpathSync(s); } catch (e) { return { ok: false, reason: 'Folder does not exist: ' + s }; }
  let st;
  try { st = fs.statSync(real); } catch (e) { return { ok: false, reason: 'Folder does not exist: ' + s }; }
  if (!st.isDirectory()) return { ok: false, reason: 'Not a folder: ' + s };
  if (real === path.parse(real).root || real === os.homedir()) {
    return { ok: false, reason: 'Refusing to serve a filesystem root or the whole home folder. Pick the project folder.' };
  }
  for (const guard of configRoots()) {
    if (inside(guard, real)) return { ok: false, reason: 'Refusing to serve the Prometheus config folder (it holds the bridge token).' };
  }
  return { ok: true, real };
}
function hasIndex(real) {
  try { return fs.statSync(path.join(real, 'index.html')).isFile(); } catch (e) { return false; }
}

function handler(rootReal, cfg) {
  return (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('method not allowed'); return; }
      let p;
      try { p = decodeURIComponent(String(req.url || '/').split('?')[0]); }
      catch (e) { res.writeHead(400); res.end('bad path'); return; }
      const parts = p.replace(/\\/g, '/').split('/').filter(Boolean);
      if (parts.some((x) => x === '..' || x.startsWith('.'))) { res.writeHead(403); res.end('hidden or unsafe path refused'); return; }
      let abs = path.join(rootReal, ...parts);
      let st = null;
      try { st = fs.statSync(abs); } catch (e) { }
      if (st && st.isDirectory()) {
        const rawPath = String(req.url || '/').split('?')[0];
        if (!rawPath.endsWith('/')) {   // /sub -> /sub/ so relative URLs inside the page resolve
          const qs = String(req.url).includes('?') ? '?' + String(req.url).split('?').slice(1).join('?') : '';
          res.writeHead(301, { Location: rawPath + '/' + qs }); res.end(); return;
        }
        abs = path.join(abs, 'index.html'); try { st = fs.statSync(abs); } catch (e) { st = null; }
      }
      if ((!st || !st.isFile()) && cfg && cfg.spa && !path.extname(parts[parts.length - 1] || '')) {   // client-side routes
        abs = path.join(rootReal, 'index.html'); try { st = fs.statSync(abs); } catch (e) { st = null; }
      }
      if (!st || !st.isFile()) { res.writeHead(404); res.end('not found'); return; }
      const realFile = fs.realpathSync(abs);
      const rel = path.relative(rootReal, realFile);
      if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) { res.writeHead(403); res.end('symlink escape refused'); return; }
      if (rel.split(path.sep).some((x) => x.startsWith('.'))) { res.writeHead(403); res.end('hidden file refused'); return; }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(realFile).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': 'no-store'
      });
      if (req.method === 'HEAD') { res.end(); return; }
      const stream = fs.createReadStream(realFile);
      stream.on('error', () => { try { res.destroy(); } catch (e) { } });
      stream.pipe(res);
    } catch (e) { try { res.writeHead(500); res.end('serve error'); } catch (e2) { } }
  };
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onErr = (e) => { server.removeListener('listening', onOk); reject(e); };
    const onOk = () => { server.removeListener('error', onErr); resolve(); };
    server.once('error', onErr);
    server.once('listening', onOk);
    server.listen(port, '127.0.0.1');
  });
}

async function start(rootReal, wantPort, cfg) {
  const tries = wantPort ? 1 : PORT_TRIES;
  let port = wantPort || FIRST_PORT;
  for (let i = 0; i < tries; i++, port++) {
    if (port === BRIDGE_PORT || port === FIXTURE_PORT) continue;   // explicit requests are refused in webServe
    const server = http.createServer(handler(rootReal, cfg));
    try { await listen(server, port); }
    catch (e) {
      try { server.close(() => { }); } catch (e2) { }   // callback required: no stray 'error' event
      if (e && e.code === 'EADDRINUSE' && !wantPort) continue;
      throw new Error('Could not listen on 127.0.0.1:' + port + ': ' + e.message);
    }
    server.unref();
    server.on('error', (e) => console.warn('[web-dev] serve error on port ' + port + ':', e.message));
    const entry = { port, server, url: 'http://127.0.0.1:' + port + '/', dir: rootReal, cfg };
    servers.set(rootReal, entry);
    return entry;
  }
  throw new Error('No free port in ' + FIRST_PORT + '..' + (FIRST_PORT + PORT_TRIES - 1) + '. Pass port explicitly.');
}

async function webServe(a) {
  const v = validateDir(a.dir || a.cwd, a.cwd);
  if (!v.ok) throw new Error(v.reason);
  let wantPort = 0;
  if (a.port != null && a.port !== '') {
    wantPort = Number(a.port);
    if (!Number.isInteger(wantPort) || wantPort < 1024 || wantPort > 65535) throw new Error('port must be an integer between 1024 and 65535.');
    if (wantPort === BRIDGE_PORT) throw new Error('Refusing the bridge port (' + BRIDGE_PORT + '). Pick another port.');
    if (wantPort === FIXTURE_PORT) throw new Error('Port ' + FIXTURE_PORT + ' is the web-dev fixture port. Pick another port.');
  }
  const existing = servers.get(v.real);
  if (a.stop === true) {
    if (!existing) return { dir: v.real, stopped: false, note: 'This folder was not being served.' };
    servers.delete(v.real);
    try { existing.server.close(() => { }); } catch (e) { }
    try { if (existing.server.closeAllConnections) existing.server.closeAllConnections(); } catch (e) { }
    return { dir: v.real, stopped: true, port: existing.port };
  }
  if (existing) {
    if (a.spa === true) existing.cfg.spa = true;
    if (wantPort && wantPort !== existing.port) throw new Error('Already serving this folder on port ' + existing.port + '. Call with stop:true first to move it.');
    return { dir: v.real, url: existing.url, port: existing.port, reused: true, indexHtml: hasIndex(v.real), note: 'Already serving this folder. Open the url with web_open.' };
  }
  const entry = await start(v.real, wantPort, { spa: a.spa === true });
  const idx = hasIndex(v.real);
  return {
    dir: v.real, url: entry.url, port: entry.port, reused: false, indexHtml: idx,
    note: idx ? 'Serving on loopback. Next: call web_open with dir:"' + v.real + '" (or url:"' + entry.url + '"). You can batch web_serve and web_open in ONE reply by passing the dir to both.'
              : 'Serving, but there is no index.html at the root. Open a specific file, e.g. ' + entry.url + 'page.html'
  };
}

function register(registry) {
  registry.registerTool('web-dev', {
    name: 'web_serve',
    description: 'Serve a project folder statically on its own loopback port (http://127.0.0.1:PORT/). Use this INSTEAD of any dev-server command or background daemon: it survives between turns, needs no shell, and refuses dotfiles/.git. Returns the url — then web_open it. Same dir again reuses the server; stop:true shuts it down.',
    parameters: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Absolute path of the folder to serve (the project root, or its build output folder). Defaults to the project root.' },
        cwd: { type: 'string', description: 'Filled in automatically with the project root; used when dir is omitted.' },
        port: { type: 'number', description: 'Optional fixed port. Default: first free from 4323. Never the bridge port.' },
        stop: { type: 'boolean', description: 'Stop serving this folder.' },
        spa: { type: 'boolean', description: 'Single-page app: unknown extension-less paths (client-side routes) serve index.html instead of 404.' }
      }
    },
    annotations: { readOnlyHint: false }
  }, async (args) => webServe(args || {}));
}

function entries() { return Array.from(servers.values()); }

module.exports = { register, entries, validateDir };