// Dedicated worker clock. Worker timers are not subject to the page's
// background-tab timer throttling, so this keeps beating when the tab is hidden.
let timer = null;
let seq = 0;
self.onmessage = (e) => {
  const m = e.data || {};
  if (m.type === 'start') {
    if (timer) clearInterval(timer);
    const ms = Math.max(60, Number(m.ms) || 400);
    timer = setInterval(() => { seq++; self.postMessage({ seq, t: Date.now() }); }, ms);
    self.postMessage({ seq: 0, t: Date.now(), started: ms });
  } else if (m.type === 'stop') {
    if (timer) clearInterval(timer);
    timer = null;
  }
};