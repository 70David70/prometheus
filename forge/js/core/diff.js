// forge/js/core/diff.js — a small line diff. Pure: no DOM, no imports.
const MAX_CELLS = 4000000;   // beyond this the exact diff is skipped (delete all, add all)

const split = (s) => {
  const t = String(s == null ? '' : s).replace(/\r\n/g, '\n');
  return t === '' ? [] : t.split('\n');
};

// Returns { ops: [{ t: ' ' | '+' | '-', s }], add, del, tooLarge }.
export function diffLines(before, after) {
  const a = split(before), b = split(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const ma = a.slice(head, a.length - tail), mb = b.slice(head, b.length - tail);

  const ops = [];
  for (let i = 0; i < head; i++) ops.push({ t: ' ', s: a[i] });
  let tooLarge = false;
  if (ma.length * mb.length > MAX_CELLS) {
    tooLarge = true;
    for (const s of ma) ops.push({ t: '-', s });
    for (const s of mb) ops.push({ t: '+', s });
  } else {
    const n = ma.length, m = mb.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = ma[i] === mb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (ma[i] === mb[j]) { ops.push({ t: ' ', s: ma[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ t: '-', s: ma[i] }); i++; }
      else { ops.push({ t: '+', s: mb[j] }); j++; }
    }
    while (i < n) ops.push({ t: '-', s: ma[i++] });
    while (j < m) ops.push({ t: '+', s: mb[j++] });
  }
  for (let i = a.length - tail; i < a.length; i++) ops.push({ t: ' ', s: a[i] });

  let add = 0, del = 0;
  for (const o of ops) { if (o.t === '+') add++; else if (o.t === '-') del++; }
  return { ops, add, del, tooLarge };
}

// Keeps `ctx` unchanged lines around every change; the rest becomes { t: '~', n } fold markers.
export function withContext(ops, ctx = 3) {
  const keep = new Array(ops.length).fill(false);
  ops.forEach((o, i) => {
    if (o.t === ' ') return;
    for (let k = Math.max(0, i - ctx); k <= Math.min(ops.length - 1, i + ctx); k++) keep[k] = true;
  });
  const out = [];
  let skipped = 0;
  ops.forEach((o, i) => {
    if (keep[i]) { if (skipped) { out.push({ t: '~', n: skipped }); skipped = 0; } out.push(o); }
    else skipped++;
  });
  if (skipped) out.push({ t: '~', n: skipped });
  return out;
}