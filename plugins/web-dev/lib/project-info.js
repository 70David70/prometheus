// plugins/web-dev/lib/project-info.js
'use strict';
// Phase 6: web_project_info — read-only framework and build awareness.
// Pure fs + path: no shell, no spawn, no npm, no tree walk. It reads ONE file (package.json)
// and stats a fixed list of names, so it is cheap and never opens secret files.
// The folder rails are REUSED from serve.js (absolute, real, not root/home/config), not copied.
const fs = require('fs');
const path = require('path');
const serve = require('./serve');

const PKG_MAX = 512 * 1024;
const SCRIPTS_MAX = 12;
const NOTES_MAX = 4;
const cut = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };

// The ONLY place to add a framework. First match wins: meta-frameworks come before the
// bundlers and libraries they are built on (a Vite + React app is reported as Vite).
const FRAMEWORKS = [
  { id: 'next', deps: ['next'], files: ['next.config.js', 'next.config.mjs', 'next.config.ts'], out: '.next', also: ['out'] },
  { id: 'nuxt', deps: ['nuxt'], files: ['nuxt.config.js', 'nuxt.config.ts'], out: '.output', also: ['dist'] },
  { id: 'astro', deps: ['astro'], files: ['astro.config.mjs', 'astro.config.js', 'astro.config.ts'], out: 'dist' },
  { id: 'sveltekit', deps: ['@sveltejs/kit'], files: [], out: 'build', also: ['.svelte-kit'] },
  { id: 'gatsby', deps: ['gatsby'], files: ['gatsby-config.js', 'gatsby-config.ts'], out: 'public' },
  { id: 'angular', deps: ['@angular/core'], files: ['angular.json'], out: 'dist' },
  { id: 'create-react-app', deps: ['react-scripts'], files: [], out: 'build' },
  { id: 'vite', deps: ['vite'], files: ['vite.config.js', 'vite.config.ts', 'vite.config.mjs'], out: 'dist' },
  { id: 'svelte', deps: ['svelte'], files: [], out: 'dist' },
  { id: 'vue', deps: ['vue'], files: [], out: 'dist' },
  { id: 'react', deps: ['react', 'react-dom'], files: [], out: 'dist' },
  { id: 'parcel', deps: ['parcel'], files: [], out: 'dist' },
  { id: 'webpack', deps: ['webpack'], files: ['webpack.config.js'], out: 'dist' },
  { id: 'express', deps: ['express'], files: [], out: null, server: true },
  { id: 'fastify', deps: ['fastify'], files: [], out: null, server: true }
];

function isFile(p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }
function obj(x) { return (x && typeof x === 'object' && !Array.isArray(x)) ? x : {}; }

// A missing package.json is a normal answer (static folder). An unreadable or broken one is
// an explicit failure, never a silent guess (§2D).
function readPackage(real) {
  const file = path.join(real, 'package.json');
  let st;
  try { st = fs.statSync(file); } catch (e) { return null; }
  if (!st.isFile()) throw new Error('package.json exists but is not a regular file: ' + file);
  if (st.size > PKG_MAX) throw new Error('package.json is larger than ' + Math.round(PKG_MAX / 1024) + ' KB; refusing to read it.');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { throw new Error('Cannot read package.json: ' + cut(e.message, 160)); }
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch (e) { throw new Error('package.json is not valid JSON: ' + cut(e.message, 200)); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('package.json does not contain a JSON object.');
  return data;
}

function detect(deps, real) {
  for (const f of FRAMEWORKS) {
    const dep = (f.deps || []).find((d) => deps[d]);
    const file = (f.files || []).find((n) => isFile(path.join(real, n)));
    if (!dep && !file) continue;
    const evidence = [];
    if (dep) evidence.push('dependency: ' + dep);
    if (file) evidence.push('config: ' + file);
    return { fw: f, evidence: evidence };
  }
  return { fw: null, evidence: [] };
}

function packageManager(real, pkg) {
  const declared = typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : '';
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(declared)) return declared;
  if (isFile(path.join(real, 'pnpm-lock.yaml'))) return 'pnpm';
  if (isFile(path.join(real, 'yarn.lock'))) return 'yarn';
  if (isFile(path.join(real, 'bun.lockb')) || isFile(path.join(real, 'bun.lock'))) return 'bun';
  return 'npm';
}

// Prefer a build folder that actually contains index.html; .next/.output exist after a build
// but are not static sites, so they must not be offered for serving.
function pickBuild(real, fw) {
  const names = fw ? [fw.out].concat(fw.also || []).filter(Boolean) : ['dist', 'build', 'out'];
  let found = null;
  for (const n of names) {
    const dir = path.join(real, n);
    if (!isDir(dir)) continue;
    const idx = isFile(path.join(dir, 'index.html'));
    if (!found || (idx && !found.indexHtml)) found = { dir: dir, indexHtml: idx };
  }
  return {
    expected: fw ? (names[0] || null) : null,
    dir: found ? found.dir : null,
    exists: !!found,
    indexHtml: found ? found.indexHtml : false
  };
}

function projectInfo(a) {
  const v = serve.validateDir(a && (a.dir || a.cwd), a && a.cwd);
  if (!v.ok) throw new Error(v.reason);
  const real = v.real;
  const pkg = readPackage(real);
  const deps = Object.assign({}, obj(pkg && pkg.dependencies), obj(pkg && pkg.devDependencies));
  const hit = detect(deps, real);
  const fw = hit.fw;
  const rootIndexHtml = isFile(path.join(real, 'index.html'));
  const nodeModules = isDir(path.join(real, 'node_modules'));
  const scripts = {};
  const raw = obj(pkg && pkg.scripts);
  for (const k of Object.keys(raw).slice(0, SCRIPTS_MAX)) {
    if (typeof raw[k] === 'string') scripts[k] = cut(raw[k], 120);
  }
  const pm = pkg ? packageManager(real, pkg) : null;
  const build = pickBuild(real, fw);
  const buildCommand = scripts.build ? (pm || 'npm') + ' run build' : null;
  const devScript = scripts.dev ? 'dev' : (scripts.start ? 'start' : (scripts.serve ? 'serve' : null));
  const built = build.exists && build.indexHtml;
  let serveDir = null;
  if (built) serveDir = build.dir;
  else if (rootIndexHtml && !fw) serveDir = real;

  const notes = [];
  const add = (t) => { if (notes.length < NOTES_MAX) notes.push(t); };
  if (!pkg && !fw) add('Plain static folder: no build step. web_serve this dir, then web_open.');
  if (fw && fw.server) add('This is a Node backend (' + fw.id + '), not a static site. web_serve serves files only; it cannot run the server.');
  if (built) add('serveDir is the build output. It can be stale: rebuild after editing source, or the page shows old code.');
  if (devScript && nodeModules && !built) add('A "' + devScript + '" script exists: start it with web_process {action:"start", dir, script:"' + devScript + '"}, then web_open the url it returns (hot reload comes from that dev server).');
  if (fw && !fw.server && !built) {
    add('Source needs a build first. web_serve serves raw files: it does not run a dev server, compile TS/JSX or resolve bare npm imports.' +
      (buildCommand ? ' Ask the user to run "' + buildCommand + '", then serve ' + (build.expected || 'the build folder') + '/.' : ''));
  }
  if (pkg && !nodeModules) add('Dependencies are not installed (no node_modules). This tool never runs npm; ask the user to install before building.');
  if (!rootIndexHtml && !built) add('No index.html at the project root or in a build folder: nothing to serve yet.');

  return {
    dir: real,
    kind: pkg ? 'node' : (rootIndexHtml ? 'static' : 'unknown'),
    framework: fw ? fw.id : null,
    frameworkEvidence: hit.evidence,
    packageManager: pm,
    nodeModules: nodeModules,
    typescript: isFile(path.join(real, 'tsconfig.json')) || !!deps.typescript,
    rootIndexHtml: rootIndexHtml,
    scripts: scripts,
    buildCommand: buildCommand,
    devScript: devScript,
    build: build,
    serveDir: serveDir,
    notes: notes
  };
}

function register(registry) {
  registry.registerTool('web-dev', {
    name: 'web_project_info',
    description: 'Read-only: find out what kind of project a folder is BEFORE serving or testing it. Reads package.json plus a few config filenames — no commands, no install, no build, no browser needed. Returns framework + evidence, npm scripts, package manager, whether node_modules exists, the build output folder, and serveDir: the folder web_serve should serve, or null when the source must be built first (web_serve serves raw files; it does not compile TS/JSX or resolve bare npm imports). Call it once on an unfamiliar folder instead of guessing.',
    parameters: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Absolute path of the project folder. Defaults to the project root.' },
        cwd: { type: 'string', description: 'Filled in automatically with the project root; used when dir is omitted.' }
      }
    },
    annotations: { readOnlyHint: true }
  }, async (args) => projectInfo(args || {}));
}

module.exports = { register };