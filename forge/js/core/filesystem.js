// forge/js/core/filesystem.js
// Browser filesystem: IndexedDB directory-handle persistence, File System Access API,
// safe relative-path handling, file writes, and patch application.
// NOTE: the IndexedDB database name "cockpit-fs" is a legacy identifier
// and must NOT be renamed without a migration plan.

import { $, toast, downloadText } from '../ui/dom.js';
import { bridgeSettings, bridgeHeaders } from '../agent/bridge.js';
import { getAdditionalDirs, getReadAccessDirs } from './permissions.js';
import { isAbsolutePath, normalizePath, stripTrailingSlash, pathInside } from './paths.js';
import { getProjectPath, getProjectName } from './project.js';
import { fileStats, compareWrite } from './write-stats.js';

let projectDirHandle = null;

// One saved folder handle per workspace (the dropdown value is the workspace name).
function dirKey() {
  return "projectDir:" + getProjectName();
}

export function getProjectDirHandle() { return projectDirHandle; }
export function setProjectDirHandle(handle) { projectDirHandle = handle; }

function openFsDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("cockpit-fs", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("handles");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value) {
  const db = await openFsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("handles", "readwrite");
    tx.objectStore("handles").put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGet(key) {
  const db = await openFsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("handles", "readonly");
    const req = tx.objectStore("handles").get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function updateDirStatus() {
  const el = $("dirStatus");
  if (!el) return;

  if (!("showDirectoryPicker" in window)) {
    el.textContent = "File System Access API not supported. Use Chrome/Edge. Fallback: downloads.";
    return;
  }

  if (!projectDirHandle) {
    el.textContent = "No project folder linked.";
    return;
  }

  let permission = "unknown";
  try {
    if (projectDirHandle.queryPermission) {
      permission = await projectDirHandle.queryPermission({ mode: "readwrite" });
    }
  } catch (e) {}

  if (permission === "granted") {
    el.textContent = "Linked: " + projectDirHandle.name;
  } else {
    el.textContent = "Linked: " + projectDirHandle.name + " (permission needed on write)";
  }
}

export async function restoreDirectoryHandle() {
  projectDirHandle = null;
  try {
    const handle = await idbGet(dirKey());
    if (handle) projectDirHandle = handle;
  } catch (e) {}
  await updateDirStatus();
}

// Keep the linked folder when a project is renamed (handles are saved under the project name).
export async function renameDirHandle(oldName, newName) {
  try {
    const h = await idbGet("projectDir:" + oldName);
    if (h) await idbSet("projectDir:" + newName, h);
  } catch (e) {}
}

export async function selectProjectDirectory() {
  if (!("showDirectoryPicker" in window)) {
    toast("File System Access API not supported.");
    return;
  }

  try {
    projectDirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
    try {
      await idbSet(dirKey(), projectDirHandle);
    } catch (e) {}
    await updateDirStatus();
    toast("Folder linked: " + projectDirHandle.name);
  } catch (err) {
    if (err && err.name !== "AbortError") {
      toast("Folder selection failed.");
    }
  }
}

// Files go through the bridge whenever a command path and token exist. No browser permission is involved.
function bridgeCwd() {
  const cwd = getProjectPath();
  return (cwd && bridgeSettings.token) ? cwd : "";
}
export function hasProjectFiles() { return !!bridgeCwd() || !!projectDirHandle; }

async function bridgeWrite(path, content) {
  const cwd = bridgeCwd();
  if (!cwd) return null;
  // An absolute path OUTSIDE the project root is sent as-is, together with the
  // folders the user allowed; the server re-validates both (Phase 18). Every
  // other path keeps the old project-relative behaviour. W2: Windows absolute
  // paths (C:\...) count as absolute, so they are no longer silently rewritten
  // into project-relative paths.
  const raw = normalizePath(path);
  const root = stripTrailingSlash(cwd);
  const outside = isAbsolutePath(raw) && !pathInside(raw, root);
  let sendPath;
  let extra = null;
  if (outside) {
    const parts = raw.split("/").filter(Boolean);
    if (parts.some(p => p === "..")) throw new Error("Unsafe path containing '..'.");
    if (parts.some(p => p.toLowerCase() === ".git")) throw new Error("Writing inside .git is blocked.");
    sendPath = raw;
    extra = getAdditionalDirs();
  } else {
    sendPath = splitSafePath(path).join("/");
  }
  const body = { cwd: cwd, path: sendPath, content: String(content == null ? "" : content) };
  if (extra) body.additionalDirectories = extra;
  let res;
  try {
    res = await fetch(bridgeSettings.url + "/write", {
      method: "POST", headers: bridgeHeaders(),
      body: JSON.stringify(body)
    });
  } catch (e) {
    if (outside) throw new Error("Bridge unreachable; cannot write outside the project folder.");
    return null;   // bridge unreachable: fall back to the folder handle
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(data.error || ("Bridge write failed (HTTP " + res.status + ")"));
  const written = data.path || sendPath;
  window.CockpitAPI.emit('fileWritten', { path: written, content: content });
  return written;
}

async function bridgeRead(path) {
  const cwd = bridgeCwd();
  if (!cwd) return null;
  // Phase 18: an absolute path OUTSIDE the project root is sent as-is with the
  // allowed folders; the server re-validates. Everything else stays project-relative.
  // W2: Windows absolute paths count as absolute too.
  const raw = normalizePath(path);
  const root = stripTrailingSlash(cwd);
  const outside = isAbsolutePath(raw) && !pathInside(raw, root);
  let sendPath;
  let extra = null;
  if (outside) {
    const parts = raw.split("/").filter(Boolean);
    if (parts.some(p => p === "..")) throw new Error("Unsafe path containing '..'.");
    sendPath = raw;
    extra = getReadAccessDirs();
  } else {
    sendPath = splitSafePath(path).join("/");
  }
  const body = { cwd: cwd, path: sendPath };
  if (extra) body.additionalDirectories = extra;
  let res;
  try {
    res = await fetch(bridgeSettings.url + "/read", {
      method: "POST", headers: bridgeHeaders(),
      body: JSON.stringify(body)
    });
  } catch (e) {
    if (outside) throw new Error("Bridge unreachable; cannot read outside the project folder.");
    return null;
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok && typeof data.content === "string") return data.content;
  const msg = data.error || ("Bridge read failed (HTTP " + res.status + ")");
  if (projectDirHandle && /hidden|dot file/i.test(msg)) return null;   // dot files: try the folder handle
  throw new Error(msg);
}

export async function ensureProjectDir() {
  if (bridgeCwd()) return true;   // writes go through the bridge, no permission prompt needed
  if (!("showDirectoryPicker" in window)) return false;

  if (!projectDirHandle) {
    await selectProjectDirectory();
    if (!projectDirHandle) return false;
  }

  try {
    if (projectDirHandle.queryPermission) {
      const current = await projectDirHandle.queryPermission({ mode: "readwrite" });
      if (current === "granted") return true;
    }

    if (projectDirHandle.requestPermission) {
      const requested = await projectDirHandle.requestPermission({ mode: "readwrite" });
      return requested === "granted";
    }

    return true;
  } catch (e) {
    return false;
  }
}

function sanitizePath(p) {
  let s = String(p || "").trim();
  s = s.replace(/^["'`]+|["'`]+$/g, "");
    // An absolute path under the project root becomes a path relative to it.
  const root = getProjectPath().replace(/[\\/]+$/, "").replace(/\\/g, "/");
  const unified = s.replace(/\\/g, "/");
  const winRoot = /^[A-Za-z]:\//.test(root) || root.startsWith("//");   // Windows paths are case-insensitive
  const same = winRoot ? unified.toLowerCase().startsWith(root.toLowerCase() + "/") : unified.startsWith(root + "/");
  if (root && same) s = unified.slice(root.length + 1);
  s = s.replace(/^res:\/\//i, "");
  s = s.replace(/^[\\/]+/, "");
  s = s.replace(/^[A-Za-z]:\\/, "");
  s = s.replace(/\\/g, "/");
  return s;
}

function splitSafePath(p) {
  const clean = sanitizePath(p);
  const parts = clean.split("/").filter(Boolean);

  if (!parts.length) throw new Error("Empty file path.");
  if (parts.some(part => part === "..")) throw new Error("Unsafe path containing '..'.");
  if (parts.some(part => part.toLowerCase() === ".git")) throw new Error("Writing inside .git is blocked.");

  return parts;
}

export async function writeFileByPath(path, content) {
  const viaBridge = await bridgeWrite(path, content);
  if (viaBridge) return viaBridge;
  return writeFileByHandle(path, content);
}

async function writeFileByHandle(path, content) {
  if (!projectDirHandle) throw new Error("No project folder linked.");

  const parts = splitSafePath(path);
  let dir = projectDirHandle;

  for (let i = 0; i < parts.length - 1; i++) {
    dir = await dir.getDirectoryHandle(parts[i], { create: true });
  }

  const fileHandle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();

  window.CockpitAPI.emit('fileWritten', { path: parts.join("/"), content: content });

  return parts.join("/");
}

// Write, then read back and compare. A mismatch is a failure, never a tick.
export async function writeFileVerified(path, content) {
  const text = String(content == null ? '' : content);
  const written = await writeFileByPath(path, text);
  let actual = null;
  try { actual = await readFileByPath(path); } catch (e) { actual = null; }
  const cmp = compareWrite(text, actual);
  return { path: written || path, stats: fileStats(text), cmp, ok: cmp.state !== 'mismatch' };
}

export async function readFileByPath(path) {
  const t = await bridgeRead(path);
  if (t !== null) return t;
  return readFileByHandle(path);
}

async function readFileByHandle(path) {
  if (!projectDirHandle) throw new Error("No project folder linked.");

  const parts = splitSafePath(path);
  let dir = projectDirHandle;

  for (let i = 0; i < parts.length - 1; i++) {
    dir = await dir.getDirectoryHandle(parts[i]);
  }

  const fileHandle = await dir.getFileHandle(parts[parts.length - 1]);
  const file = await fileHandle.getFile();
  return await file.text();
}

function assertUniqueFind(text, find) {
  const first = text.indexOf(find);
  if (first !== -1 && text.indexOf(find, first + find.length) !== -1) {
    throw new Error("FIND text matches more than one place in the file. Include more surrounding lines so it is unique.");
  }
}

export async function applyPatch(patch) {
  if (!patch.find || !patch.find.trim()) throw new Error("FIND text is empty. A patch needs the exact existing code to replace.");
  const original = await readFileByPath(patch.path);
  let updated = null;

  if (original.includes(patch.find)) {
    assertUniqueFind(original, patch.find);
    // Function replacer: a plain string would interpret "$&", "$1", etc.
    updated = original.replace(patch.find, () => patch.replace);
  } else {
    const normOrig = original.replace(/\r\n/g, "\n");
    const normFind = patch.find.replace(/\r\n/g, "\n");
    const normRepl = patch.replace.replace(/\r\n/g, "\n");

    if (!normOrig.includes(normFind)) {
      throw new Error("FIND text not found in file.");
    }

    assertUniqueFind(normOrig, normFind);
    updated = normOrig.replace(normFind, () => normRepl);

    if (original.includes("\r\n")) {
      updated = updated.replace(/\n/g, "\r\n");
    }
  }

  await writeFileByPath(patch.path, updated);
  window.CockpitAPI.emit('patchApplied', { path: patch.path, patch: patch });
}

export async function writeAllFiles(parsed) {
  if (!parsed || !parsed.files.length) {
    toast("No parsed files to write.");
    return;
  }

  if (!("showDirectoryPicker" in window)) {
    if (confirm("This browser cannot write to folders. Download all files instead?")) {
      parsed.files.forEach(f => downloadText(f.filename, f.code));
    }
    return;
  }

  if (!await ensureProjectDir()) {
    toast("Folder permission not granted.");
    return;
  }

  if (!confirm(`Write ${parsed.files.length} file(s) into "${projectDirHandle ? projectDirHandle.name : (getProjectPath() || "the project folder")}"? Existing files will be overwritten.`)) {
    return;
  }

  const ok = [];
  const fail = [];

  for (const file of parsed.files) {
    if (file.isFallback) { fail.push(file.filename + ": no file path was given for this block, not written"); continue; }
    try {
      await writeFileByPath(file.filename, file.code);
      ok.push(file.filename);
    } catch (err) {
      fail.push(file.filename + ": " + err.message);
    }
  }

  alert(
    `Wrote ${ok.length}/${parsed.files.length} file(s).` +
    (fail.length ? `\n\nFailed:\n` + fail.join("\n") : "")
  );
}

export async function applyAllPatches(parsed) {
  if (!parsed || !parsed.patches.length) {
    toast("No parsed patches to apply.");
    return;
  }

  if (!("showDirectoryPicker" in window)) {
    alert("This browser cannot apply patches automatically. Copy patches manually.");
    return;
  }

  if (!await ensureProjectDir()) {
    toast("Folder permission not granted.");
    return;
  }

  if (!confirm(`Apply ${parsed.patches.length} patch(es)?`)) {
    return;
  }

  const ok = [];
  const fail = [];

  for (const patch of parsed.patches) {
    try {
      await applyPatch(patch);
      ok.push(patch.path);
    } catch (err) {
      fail.push(patch.path + ": " + err.message);
    }
  }

  alert(
    `Applied ${ok.length}/${parsed.patches.length} patch(es).` +
    (fail.length ? `\n\nFailed:\n` + fail.join("\n") : "")
  );
}