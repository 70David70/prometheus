// forge/js/context/log.js  —  session-log helpers. Pure.
export function reportBody(errorLog) {
  const m = /Output:\n([\s\S]*)$/.exec(String(errorLog || ''));
  return m ? m[1].trim() : '';
}

// What was added to `log` since `prev` was sent. null = cannot tell (send the bounded log instead).
export function logDelta(log, prev) {
  if (!prev) return null;
  if (log === prev) return '';
  if (log.startsWith(prev)) return log.slice(prev.length).trim();
  const tail = prev.slice(-300);            // the log start may have been trimmed since
  const i = log.lastIndexOf(tail);
  return i >= 0 ? log.slice(i + tail.length).trim() : null;
}

// The newest log entry repeats the report that the prompt carries anyway: drop it from the log part.
export function dropLatestIfDup(text, errorLog) {
  const rep = reportBody(errorLog);
  if (rep.length < 20) return text;
  const idx = text.lastIndexOf('--- Latest Action');
  if (idx < 0) return text;
  const entry = text.slice(idx).replace(/^--- Latest Action \([^)]*\) ---\n?/, '').trim();
  return entry.slice(0, 80) === rep.slice(0, 80) ? text.slice(0, idx).trim() : text;
}