// forge/js/bridge.js
// Bridge communication: settings persistence, health checks, command execution,
// path discovery, project tree loading, and file read API calls.
// NOTE: SETTINGS_KEY is a legacy identifier and must NOT be renamed.

import { $, toast, autoGrow } from './dom.js';
import { scheduleSave } from './state.js';

const SETTINGS_KEY = "qwen-cockpit-settings";

export const bridgeSettings = { url: "http://127.0.0.1:4321", token: "" };
let bridgeConnected = false;

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) Object.assign(bridgeSettings, JSON.parse(raw));
  } catch (e) {}
  if ($("bridgeUrl")) $("bridgeUrl").value = bridgeSettings.url;
  if ($("bridgeToken")) $("bridgeToken").value = bridgeSettings.token;
}

export function saveSettings() {
  bridgeSettings.url = ($("bridgeUrl").value || "http://127.0.0.1:4321").trim().replace(/\/+$/, "");
  bridgeSettings.token = ($("bridgeToken").value || "").trim();
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(bridgeSettings)); } catch (e) {}
}

export function bridgeHeaders() {
  return { "Content-Type": "application/json", "X-Bridge-Token": bridgeSettings.token };
}

export async function checkBridgeConnection(quiet) {
  const el = $("bridgeStatus");
  try {
    const res = await fetch(bridgeSettings.url + "/health");
    if (!res.ok) throw new Error("bad status");
    const data = await res.json();

    if (data.tokenRequired && !bridgeSettings.token) {
      bridgeConnected = false;
      document.body.style.borderTop = "3px solid #a16207";
      if (el) el.textContent = "Bridge online, but a token is required.";
      if (!quiet) toast("Enter your bridge token");
      return false;
    }

    bridgeConnected = true;
    document.body.style.borderTop = "3px solid #166534";
    if (el) el.textContent = "Connected. Default cwd: " + (data.cwd || "?");
    if (!quiet) toast("Bridge connected");
    return true;
  } catch (e) {
    bridgeConnected = false;
    document.body.style.borderTop = "3px solid #7f1d1d";
    if (el) el.textContent = "Bridge offline. Start it, then click Test Bridge.";
    if (!quiet) toast("Bridge offline");
    return false;
  }
}

export async function executeCommand(command) {
  saveSettings();

  if (!(await checkBridgeConnection(true))) {
    alert("Bridge is offline or the token is missing.\n\nStart it:\n  systemctl --user start qwen-bridge\nThen click Test Bridge.");
    return;
  }

  const cwd = ($("projectPath").value || "").trim();
  toast("Running: " + command);

  try {
    const res = await fetch(bridgeSettings.url + "/run", {
      method: "POST",
      headers: bridgeHeaders(),
      body: JSON.stringify({ command: command, cwd: cwd })
    });
    const data = await res.json();

    if (res.status === 401) {
      alert("Bridge rejected the token.\n\nGet it with:\ncat ~/.config/qwen-cockpit/bridge-token");
      return;
    }

    if (res.status === 403) {
      $("reportOutput").value = "COMMAND: " + command + "\nBLOCKED BY BRIDGE: " + (data.error || "not whitelisted");
      const r = document.querySelector('input[name="stepStatus"][value="failed"]');
      if (r) r.checked = true;
      toast("Blocked: " + (data.error || "not whitelisted"));
      return;
    }

    if (res.status === 400) {
      $("reportOutput").value = "COMMAND: " + command + "\nBRIDGE ERROR: " + (data.error || "bad request");
      const r2 = document.querySelector('input[name="stepStatus"][value="failed"]');
      if (r2) r2.checked = true;
      toast("Bridge error: " + (data.error || ""));
      return;
    }

    const report =
      "COMMAND: " + command +
      "\nWORKING DIR: " + (data.cwd || cwd || "(bridge default)") +
      "\nEXIT CODE: " + data.code +
      "\n\nSTDOUT:\n" + (data.stdout || "(empty)") +
      "\n\nSTDERR:\n" + (data.stderr || "(empty)");

    $("reportOutput").value = report;

    const isSuccess = data.code === 0;
    const radio = document.querySelector('input[name="stepStatus"][value="' + (isSuccess ? "success" : "failed") + '"]');
    if (radio) radio.checked = true;

    toast(isSuccess ? "Command succeeded!" : "Command failed (exit " + data.code + ")");
    $("reportOutput").scrollIntoView({ behavior: "smooth", block: "center" });

    window.CockpitAPI.emit('commandExecuted', { command: command, cwd: cwd, result: data });
  } catch (err) {
    alert("Bridge request failed: " + err.message);
  }
}

export async function findProjectPath(dirNameGuess) {
  saveSettings();

  if (!(await checkBridgeConnection(true))) {
    alert("Bridge is offline. Start it first, then click Test Bridge.");
    return;
  }

  const guess = dirNameGuess || "";
  const name = prompt("Search your home folder for a directory named:", guess);
  if (!name || !name.trim()) return;

  toast("Searching for " + name.trim() + " ...");

  try {
    const res = await fetch(
      bridgeSettings.url + "/find?name=" + encodeURIComponent(name.trim()),
      { headers: bridgeHeaders() }
    );
    const data = await res.json();
    const matches = data.matches || [];

    if (!matches.length) { toast("No folder found with that name."); return; }

    if (matches.length === 1) {
      $("projectPath").value = matches[0];
      scheduleSave();
      toast("Project path set");
      return;
    }

    const list = matches.map(function (m, i) { return (i + 1) + ". " + m; }).join("\n");
    const choice = prompt("Multiple matches. Type a number:\n\n" + list, "1");
    const idx = parseInt(choice, 10) - 1;

    if (matches[idx]) {
      $("projectPath").value = matches[idx];
      scheduleSave();
      toast("Project path set");
    }
  } catch (err) {
    alert("Search failed: " + err.message);
  }
}

export async function fetchFileContent(path, cwd) {
  const res = await fetch(bridgeSettings.url + "/read", {
    method: "POST",
    headers: bridgeHeaders(),
    body: JSON.stringify({ path: path, cwd: cwd })
  });
  const data = await res.json().catch(function () { return {}; });
  if (!res.ok || data.error) {
    return { path: path, ok: false, error: data.error || ("HTTP " + res.status) };
  }
  return { path: data.path || path, ok: true, content: data.content };
}

export async function loadRequestedFiles(paths) {
  if (!paths || !paths.length) return;
  const cwd = ($("projectPath").value || "").trim();
  if (!cwd) {
    toast("Set a Project path so requested files can be loaded");
    return;
  }
  if (!(await checkBridgeConnection(true))) {
    toast("Bridge offline — cannot load requested files");
    return;
  }
  toast("Loading " + paths.length + " requested file(s)...");
  const blocks = [];
  let okCount = 0;
  for (const p of paths) {
    const r = await fetchFileContent(p, cwd);
    if (r.ok) {
      blocks.push("// FILE: " + r.path + "\n" + r.content);
      okCount++;
    } else {
      blocks.push("// FILE: " + p + "\n// ERROR: could not read — " + r.error);
    }
  }
  $("currentCode").value = blocks.join("\n\n");
  autoGrow($("currentCode"));

  // Since the "action" was reading files (not running a terminal command),
  // we auto-populate the report box so the AI knows we fulfilled its request.
  const loadedList = paths.join(", ");
  $("reportOutput").value = "Loaded the requested files: " + loadedList + "\n\nThey are now available in RELEVANT CODE above. Please proceed with the next step.";
  autoGrow($("reportOutput"));

  // Auto-select the "Success" radio button
  const successRadio = document.querySelector('input[name="stepStatus"][value="success"]');
  if (successRadio) successRadio.checked = true;

  scheduleSave();
  toast("Loaded " + okCount + "/" + paths.length + " file(s). Report prepared!");
}

export async function loadProjectTree() {
  if (!(await checkBridgeConnection(true))) {
    $("treeStatus").textContent = "Bridge offline";
    toast("Bridge offline — cannot load tree");
    return;
  }
  const cwd = ($("projectPath").value || "").trim();
  if (!cwd) {
    $("treeStatus").textContent = "Set a project path first";
    toast("Set a Project path first");
    return;
  }
  $("treeStatus").textContent = "Loading...";
  try {
    const res = await fetch(
      bridgeSettings.url + "/tree?cwd=" + encodeURIComponent(cwd) + "&depth=3",
      { headers: bridgeHeaders() }
    );
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok || data.error) {
      $("treeStatus").textContent = data.error || ("HTTP " + res.status);
      toast("Tree failed: " + (data.error || res.status));
      return;
    }
    const tree = data.tree || "(empty)";
    $("manifest").value = "PROJECT TREE (auto-generated):\n" + tree;
    autoGrow($("manifest"));
    $("treeStatus").textContent = "Loaded into FILE MANIFEST" + (data.truncated ? " (truncated)" : "");
    scheduleSave();
    toast("Project tree loaded into FILE MANIFEST");
  } catch (err) {
    $("treeStatus").textContent = "Error: " + err.message;
    toast("Tree error: " + err.message);
  }
}