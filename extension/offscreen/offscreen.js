//extension/offscreen.js
// Writes the clipboard without needing the AI tab focused.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return;
  if (msg.action === 'writeClipboard') {
    navigator.clipboard.writeText(String(msg.text))
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg.action === 'readClipboard') {
    navigator.clipboard.readText()
      .then((text) => sendResponse({ ok: true, text: String(text || '') }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
});