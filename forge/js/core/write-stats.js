// forge/js/core/write-state.js
// Pure write-integrity helpers: what a write receipt says, and whether the bytes
// that landed match what we meant to write. No DOM, no I/O, so tests can import it.

export function fileStats(text) {
  const s = String(text == null ? '' : text);
  const t = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = t === '' ? 0 : t.replace(/\n$/, '').split('\n').length;
  const bytes = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : s.length;
  return { bytes, lines, chars: s.length };
}

const norm = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

// 'match' | 'mismatch' | 'unverified'. Only a mismatch is a failure: a file we
// cannot read back (a dot file, no folder handle) is honestly labelled, not failed.
export function compareWrite(expected, actual) {
  if (actual === null || actual === undefined) {
    return { state: 'unverified', reason: 'the file could not be read back' };
  }
  if (norm(expected) === norm(actual)) return { state: 'match', reason: '' };
  const e = fileStats(expected), a = fileStats(actual);
  return {
    state: 'mismatch',
    reason: 'the file on disk has ' + a.lines + ' lines / ' + a.bytes + ' bytes, but ' +
            e.lines + ' lines / ' + e.bytes + ' bytes were sent'
  };
}

export function receiptLine(path, stats, cmp) {
  const size = stats.lines + (stats.lines === 1 ? ' line' : ' lines') + ', ' + stats.bytes + ' bytes';
  if (cmp.state === 'match') return '  ✓ ' + path + ' (' + size + ', verified)';
  if (cmp.state === 'unverified') return '  ✓ ' + path + ' (' + size + ', NOT verified: ' + cmp.reason + ')';
  return '  ✗ ' + path + ' — WRITE INTEGRITY FAILURE: ' + cmp.reason;
}