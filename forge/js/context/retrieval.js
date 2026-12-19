// forge/js/context/retrieval.js  —  talks to the code-intel plugin (map, reads, diagnostics).
// Every function degrades to "nothing" or to the old behaviour when the plugin is missing.
import { fetchTools, executeTool, fetchFileContent } from '../agent/bridge.js';
import { workspaceStore } from '../core/store.js';
import { getContextSettings } from './settings.js';
import { isAbsolutePath, stripTrailingSlash, pathInside } from '../core/paths.js';

let toolsCache = { at: 0, list: [] };
export async function getTools(force) {
  if (!force && Date.now() - toolsCache.at < 30000) return toolsCache.list;
  try {
    const l = await fetchTools();
    toolsCache = { at: Date.now(), list: Array.isArray(l) ? l : [] };
  } catch (e) {
    toolsCache = { at: Date.now() - 20000, list: toolsCache.list };   // retry in 10 s
  }
  return toolsCache.list;
}
export const hasTool = (name) => toolsCache.list.some((t) => t.name === name);

async function callTool(name, args) {
  const data = await executeTool(name, args);
  if (!data || data.success !== true) throw new Error((data && data.error) || name + ' failed');
  return typeof data.result === 'string' ? data.result : JSON.stringify(data.result);
}

// ---- recently touched files (rank higher in the map) ----
let focus = [];
export const focusList = () => focus.slice();
export function touchFile(p) {
  let s = String(p || '').replace(/\\/g, '/');
  const root = String(workspaceStore.get().projectPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (root && s.startsWith(root + '/')) s = s.slice(root.length + 1);
  s = s.replace(/^\/+/, '');
  if (s) focus = [s, ...focus.filter((x) => x !== s)].slice(0, 8);
}

// ---- repo map ----
// HTR-07b: ONE index and ONE freshness rule. The plugin owns the index and busts
// it on every successful /write and /run. The header map is a pass-through to the
// same repo_map tool the AI calls, so the two can never disagree. No independent
// time cache here: a 60 s TTL served stale maps after external edits while the
// plugin re-walked after 1 s (F-094).
const lastMap = new Map();      // offline previews only (context meter)
const mapInflight = new Map();  // coalesce identical concurrent builds
let generation = 0;
export const invalidateMaps = () => { generation++; mapInflight.clear(); };
export async function repoMap({ cwd, query, focus: fo, maxTokens, offline }) {
if (!cwd || !hasTool('repo_map')) return '';
if (offline) return lastMap.get(cwd) || '';
const key = [cwd, query, (fo || []).join(','), maxTokens, generation].join('|');
if (mapInflight.has(key)) return mapInflight.get(key);
const job = (async () => {
try {
const text = await callTool('repo_map', { cwd, query, focus: fo, maxTokens });
lastMap.set(cwd, text);
return text;
} catch (e) { console.warn('[Context] repo_map failed:', e.message); return ''; }
})().finally(() => mapInflight.delete(key));
mapInflight.set(key, job);
return job;
}

// ---- tool calls from the AI: force the project root, whatever the AI wrote ----
export async function prepareToolArgs(name, args) {
  const a = (args && typeof args === 'object' && !Array.isArray(args)) ? { ...args } : {};
  await getTools();
  const t = toolsCache.list.find((x) => x.name === name);
  if (t && t.parameters && t.parameters.properties && 'cwd' in t.parameters.properties) {
    a.cwd = String(workspaceStore.get().projectPath || '').trim();
  }
  // Tools without a cwd (the filesystem server) need absolute paths: resolve relative ones against the project root.
  if (t && t.parameters && t.parameters.properties && !('cwd' in t.parameters.properties)) {
    const root = stripTrailingSlash(workspaceStore.get().projectPath || '');
    if (root) for (const k of ['path', 'source', 'destination']) {
      if (typeof a[k] === 'string' && a[k] && !isAbsolutePath(a[k])) a[k] = root + '/' + a[k].replace(/^\.\//, '');
    }
  }
  return a;
}

// ---- read_files entries: "path", "path:120-220", "path#functionName" ----
export async function readFileSpec(spec, cwd) {
  const raw = String(spec || '').trim();
  const m = /^(.*?)(?:#([\w$.]+)|:(\d+)(?:-(\d+))?)?$/.exec(raw);
  const p = m[1], symbol = m[2];
  const start = m[3] ? Number(m[3]) : undefined;
  const end = m[4] ? Number(m[4]) : (m[3] ? Number(m[3]) + 80 : undefined);
  await getTools();
  touchFile(p);
  // Absolute path outside the project (Phase 18): code tools refuse it, the bridge /read honours the allowed folders. Ranges are ignored there.
  const rootDir = stripTrailingSlash(cwd || '');
  if (isAbsolutePath(p) && rootDir && !pathInside(p, rootDir)) return fetchFileContent(p, cwd);
  if (!hasTool('read_code')) return fetchFileContent(p, cwd);   // old behaviour
  try {
    const text = await callTool('read_code', { cwd, path: p, start, end, symbol, numbers: false, maxLines: getContextSettings().readFileLines });
    return { ok: true, path: raw, content: text };
  } catch (e) { return { ok: false, path: raw, error: e.message }; }
}

// ---- syntax check after writes; returns text for the report, or '' ----
export async function runDiagnostics(paths) {
  if (!getContextSettings().diagnostics || !paths.length) return '';
  await getTools();
  if (!hasTool('check_syntax')) return '';
  const cwd = String(workspaceStore.get().projectPath || '').trim();
  if (!cwd) return '';
  try {
    const t = await callTool('check_syntax', { cwd, paths: Array.from(new Set(paths)) });
    if (/^SYNTAX CHECK: 0 ok, 0 error\(s\)/.test(t)) return '';   // nothing written has a checker (html/css/md...)
    return t.replace(/^(SYNTAX CHECK: \d+ ok, 0 error\(s\)), \d+ skipped/, '$1');
  }
  catch (e) { return ''; }
}