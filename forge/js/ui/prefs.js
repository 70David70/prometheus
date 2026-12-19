// forge/js/ui/prefs.js  —  small user preferences + desktop notifications
const KEY = 'prometheus-prefs';
const defaults = { fontSize: 14, width: 800, notify: true, sound: false, motion: 'full', askBeforeRun: false };
let prefs = null;

export function getPrefs() {
  if (!prefs) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { }
    prefs = { ...defaults, ...saved };
  }
  return prefs;
}

export function applyPrefs() {
  const p = getPrefs();
  const r = document.documentElement.style;
  r.setProperty('--base-font', p.fontSize + 'px');
  r.setProperty('--chat-max-width', p.width + 'px');
  // Animations are ON by default, even when the OS asks for reduced motion.
  // Settings -> Appearance -> Animations = Reduced opts out.
  document.documentElement.dataset.motion = p.motion === 'reduced' ? 'reduced' : 'full';
}

export function setPref(key, value) {
  getPrefs()[key] = value;
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { }
  applyPrefs();
}

let audio = null;
function beep() {
  try {
    audio = audio || new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'sine'; o.frequency.value = 880; g.gain.value = 0.05;
    o.connect(g); g.connect(audio.destination);
    o.start(); o.stop(audio.currentTime + 0.12);
  } catch (e) { }
}

// Only fires when Forge is not the focused view (you are in the AI page or another app).
export function notify(title, body) {
  const p = getPrefs();
  if (document.hasFocus()) return;
  if (p.sound) beep();
  if (!p.notify || typeof Notification === 'undefined') return;
  const show = () => { try { new Notification(title, { body: String(body || ''), silent: true }); } catch (e) { } };
  try {
    if (Notification.permission === 'granted') show();
    else if (Notification.permission !== 'denied') Notification.requestPermission().then((r) => { if (r === 'granted') show(); });
  } catch (e) { }
}