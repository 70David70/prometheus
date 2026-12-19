// forge/js/context/environment.js — HTR-06: what is actually installed.
// Pure: no DOM, no bridge import. The command runner is injected, so tests can
// fake it. A whitelisted program is NOT necessarily available (F-090).
// Platform-neutral: POSIX and Windows both work. A non-usable python is only
// called a "Windows Store stub" when the exit code is the Store alias signature.

export const PROBE_VERSION = 2;
export const TOOL_LIST = ['gcc', 'g++', 'clang', 'clang++', 'make', 'cmake', 'ninja', 'ffmpeg', 'python', 'python3', 'node', 'git'];

// `which a b c` prints one found path per line (missing tools go to stderr).
export function parseWhich(stdout) {
  const found = {};
  for (const line of String(stdout == null ? '' : stdout).split(/\r?\n/)) {
    const p = line.trim();
    if (!p) continue;
    const base = p.split(/[\\/]/).pop().replace(/\.(exe|cmd|bat|com)$/i, '').toLowerCase();
    if (base) found[base] = p;
  }
  return { found, missing: TOOL_LIST.filter(t => !found[t]) };
}

// ok = a real version printed. stub = the Windows Store alias (exit 9009) or an
// unreadable result. broken = on PATH but no usable version (neutral, Linux-safe).
export function classifyPython(res) {
  if (!res) return 'stub';
  const out = String(res.stdout || '') + '\n' + String(res.stderr || '');
  if (res.code === 0 && /python\s+\d/i.test(out)) return 'ok';
  if (res.code === 9009) return 'stub';
  return 'broken';
}

export function formatEnvironment(d) {
  if (!d) return '';
  const lines = ['ENVIRONMENT (probed once per project; whitelisted does not mean available):'];
  lines.push('Present: ' + (d.present && d.present.length ? d.present.join(', ') : '(none of the probed tools)'));
  if (d.absent && d.absent.length) lines.push('Absent (not on PATH): ' + d.absent.join(', '));
  const stubs = (d.stubs && d.stubs.length) ? d.stubs : (d.python === 'stub' ? ['python'] : []);
  if (stubs.length) lines.push(stubs.join(' and ') + ': Windows Store stub (no usable version) — do not use; prefer node for scripting.');
  const broken = (d.broken && d.broken.length) ? d.broken : (d.python === 'broken' ? ['python'] : []);
  if (broken.length) lines.push(broken.join(' and ') + ': on PATH but not usable (no version output) — prefer node for scripting.');
  if (d.python === 'ok') lines.push('python: ' + (d.pythonVersion ? 'Python ' + d.pythonVersion : 'usable'));
  return lines.join('\n');
}

// Valid only for the same project path and probe version.
export function cacheValid(entry, path) {
  return !!(entry && entry.version === PROBE_VERSION && entry.path === path && entry.data);
}

// run(command) -> { code, stdout, stderr } (injected). Returns null when the
// bridge is offline, the command was refused, or `which` itself is missing, so
// the caller skips caching and never reports a false "everything absent".
export async function probeEnvironment({ run }) {
  const which = await run('which ' + TOOL_LIST.join(' '));
  if (!which || typeof which.stdout !== 'string') return null;
  if (which.code === 127 || /command not found/i.test(String(which.stderr || ''))) return null;
  const { found, missing } = parseWhich(which.stdout);
  const data = { present: TOOL_LIST.filter(t => found[t]), absent: missing, python: 'missing', pythonVersion: '', stubs: [], broken: [] };
  for (const name of ['python', 'python3']) {
    if (!found[name]) continue;
    const r = await run(name + ' --version');
    const state = classifyPython(r);
    if (state === 'ok') {
      if (data.python !== 'ok') {
        data.python = 'ok';
        const m = r && /python\s+([\d.]+)/i.exec(String(r.stdout || '') + ' ' + String(r.stderr || ''));
        data.pythonVersion = m ? m[1] : '';
      }
    } else if (state === 'stub') {
      data.stubs.push(name);
      if (data.python === 'missing') data.python = 'stub';
    } else {
      data.broken.push(name);
      if (data.python === 'missing') data.python = 'broken';
    }
  }
  return data;
}