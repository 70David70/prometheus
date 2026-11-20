// Writes the clipboard without needing the AI tab focused.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.target === 'offscreen' && msg.action === 'writeClipboard') {
    navigator.clipboard.writeText(String(msg.text))
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
});