// forge/js/ui/dom.js

export const $ = (id) => document.getElementById(id);

export function toast(message) {
  const text = String(message == null ? '' : message);
  if (!text) return;
  let stack = $('toastStack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toastStack';
    document.body.appendChild(stack);
  }
  for (const old of Array.from(stack.children)) if (old.dataset.text === text) old.remove();
  while (stack.children.length >= 4) stack.firstElementChild.remove();

  const item = document.createElement('div');
  item.className = 'toast-item' +
    (/fail|error|could not|cannot|blocked|rejected|unavailable|not allowed/i.test(text) ? ' bad' : '');
  item.dataset.text = text;
  item.textContent = text;
  const close = () => {
    if (!item.isConnected || item.classList.contains('leaving')) return;
    item.classList.add('leaving');
    setTimeout(() => item.remove(), 220);
  };
  item.addEventListener('click', close);
  stack.appendChild(item);
  setTimeout(close, Math.min(9000, 2400 + text.length * 40));
}

export async function copyText(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied!");
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast("Copied with fallback"); }
    catch (err) { toast("Copy failed"); }
    ta.remove();
  }
}

export function downloadText(filename, text) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = String(filename || "file.txt").replace(/[\\/:*?"<>|]/g, "_");
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function autoGrow(el) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = (el.scrollHeight) + "px";
}

export function sleep(ms) { 
  return new Promise(r => setTimeout(r, ms)); 
}

export function setTransport(text, color) {
  const el = $("transportStatus");
  if (!el) return;
  el.textContent = text;
  el.style.color = color || "#8fa7cf";
}

export function updateLoopStatus(text) {
  const el = $("loopStatus");
  if (el) el.textContent = "Loop: " + text;
}

// Replacement for window.prompt(), which Electron does not support.
// Renders the shared #askDialog from index.html as a modal.
// Returns the entered string, or null if the user cancels.
let askPending = null;
export function askUser(label, defaultValue = '') {
  return new Promise((resolve) => {
    const dialog = $('askDialog');
    const input = $('askDialogInput');
    const labelEl = $('askDialogLabel');
    const okBtn = $('askDialogOkBtn');
    const cancelBtn = $('askDialogCancelBtn');

    if (dialog.open) { dialog.close(); if (askPending) askPending(null); }   // never leave the earlier caller waiting forever
    askPending = resolve;
    labelEl.textContent = label;
    input.value = defaultValue;

    okBtn.onclick = () => { dialog.close(); resolve(input.value); };
    cancelBtn.onclick = () => { dialog.close(); resolve(null); };
    input.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); okBtn.click(); }
      else if (e.key === 'Escape') { e.preventDefault(); cancelBtn.click(); }
    };

    dialog.oncancel = (e) => { e.preventDefault(); cancelBtn.click(); };
    dialog.showModal();
    input.focus();
    input.select();
  });
}