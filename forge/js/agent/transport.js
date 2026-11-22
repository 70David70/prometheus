// forge/js/agent/transport.js
// Tiny seam between the loop and the UI. main.js registers the real sender
// (which owns requestId, session check and dock guard); loop.js only calls
// sendPrompt(). No imports, so no circular dependency.
let sender = null;

export function setPromptSender(fn) { sender = fn; }

// Resolves true if the prompt was handed to the transport, false otherwise.
export function sendPrompt(text, opts) {
  if (!sender) return Promise.resolve(false);
  return sender(text, opts || {});
}