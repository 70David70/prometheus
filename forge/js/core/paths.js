// forge/js/core/paths.js
// Shared path helpers (W2). Pure functions: no DOM, no state, no imports,
// so forge/tests.html can test them directly.
//
// Absolute means POSIX (/...) or Windows (C:\..., C:/..., \\server\share,
// or a bare leading \). Everything else is project-relative.
// Comparisons normalise separators; drive-letter paths compare
// case-insensitively (Windows), POSIX paths stay case-sensitive.

export function isAbsolutePath(p) {
  const s = String(p || '').trim();
  return s.startsWith('/') || s.startsWith('\\') || /^[A-Za-z]:/.test(s);
}

export function normalizePath(p) {
  return String(p || '').trim().replace(/\\/g, '/');
}

export function stripTrailingSlash(p) {
  return normalizePath(p).replace(/\/+$/, '');
}

export function isDriveRoot(p) {
  return /^[A-Za-z]:\/?$/.test(normalizePath(p));
}

// True when path is dir itself or lies inside it. Boundary-safe:
// /home/x/proj-evil is NOT inside /home/x/proj.
export function pathInside(path, dir) {
  const d = stripTrailingSlash(dir);
  if (!d) return false;
  const p = normalizePath(path);
  const win = /^[A-Za-z]:/.test(p) && /^[A-Za-z]:/.test(d);
  const a = win ? p.toLowerCase() : p;
  const b = win ? d.toLowerCase() : d;
  return a === b || a.startsWith(b + '/');
}