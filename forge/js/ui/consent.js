// forge/js/ui/consent.js
// Shared consent card for out-of-project access (Phase 18 / B3).
// Lives here — not in loop.js — so both the write path (loop.js) and the read
// path (bridge.js) can show it without a circular import.
//
// kind: 'write' | 'patch' | 'read'
//  - write/patch consent remembers the folder in the WRITE list (additionalDirectories).
//  - read consent remembers the folder in the READ-ONLY list (readDirectories);
//    it never grants write access.

import { $, toast } from './dom.js';
import { addDirectory, addReadDir } from '../core/permissions.js';

export function askOutsidePermission(kind, fullPath) {
  return new Promise((resolve) => {
    const host = $("chatActionHost") || $("checklist");
    const old = $("permissionPromptCard");
    if (old) old.remove();
    const cut = Math.max(fullPath.lastIndexOf("/"), fullPath.lastIndexOf("\\"));
    const dir = cut > 0 ? fullPath.slice(0, cut) : "";
    const isRead = kind === 'read';
    const card = document.createElement("div");
    card.className = "action-card";
    card.id = "permissionPromptCard";
    const title = document.createElement("div");
    title.className = "action-card-title";
    title.textContent = isRead
      ? "Allow reading outside the project?"
      : "Allow " + kind + " outside the project?";
    const pathLine = document.createElement("p");
    pathLine.className = "hint";
    pathLine.style.margin = "0 0 6px";
    pathLine.style.wordBreak = "break-all";
    pathLine.textContent = fullPath;   // untrusted: textContent only
    const note = document.createElement("p");
    note.className = "hint";
    note.style.margin = "0 0 8px";
    note.textContent = dir
      ? (isRead
          ? "Allowing remembers this folder for READ-ONLY access (no writes): " + dir
          : "Allowing remembers this folder in Settings → Permissions: " + dir)
      : "This path has no parent folder to remember.";
    const buttons = document.createElement("div");
    buttons.className = "action-card-buttons";
    const refuseBtn = document.createElement("button");
    refuseBtn.textContent = "Refuse";
    const allowBtn = document.createElement("button");
    allowBtn.className = "btn-primary";
    allowBtn.textContent = isRead ? "Allow read-only & remember folder" : "Allow & remember folder";
    const done = (ok) => { card.remove(); resolve(ok); };
    refuseBtn.addEventListener("click", () => done(false));
    allowBtn.addEventListener("click", () => {
      try {
        if (isRead) { addReadDir(dir); } else { addDirectory(dir); }
      } catch (e) { toast(e.message); done(false); return; }
      done(true);
    });
    buttons.append(refuseBtn, allowBtn);
    card.append(title, pathLine, note, buttons);
    host.insertBefore(card, host.firstChild);
    card.scrollIntoView({ block: "nearest" });
  });
}