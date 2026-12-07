//forge/js/core/permissions.js
// Permission manager for Phase 18
// Tracks allowed directories and permission mode

import { isAbsolutePath, normalizePath, stripTrailingSlash, isDriveRoot, pathInside } from './paths.js';

const SETTINGS_KEY = 'prometheus-permissions';

let cachedSettings = null;

/**
 * Load settings from localStorage
 */
function loadSettings() {
  if (cachedSettings) return cachedSettings;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    cachedSettings = raw ? JSON.parse(raw) : {};
  } catch (e) {
    cachedSettings = {};
  }
  return cachedSettings;
}

/**
 * Save settings to localStorage
 */
function saveSettings(settings) {
  cachedSettings = settings;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (e) {
    console.error('Failed to save permission settings:', e);
  }
}

/**
 * Get the permission mode: 'manual' or 'auto'
 * @returns {string}
 */
export function getPermissionMode() {
  const settings = loadSettings();
  return settings.permissionMode || 'manual';
}

/**
 * Set the permission mode
 * @param {string} mode - 'manual' or 'auto'
 */
export function setPermissionMode(mode) {
  if (mode !== 'manual' && mode !== 'auto') {
    throw new Error('Invalid permission mode: ' + mode);
  }
  const settings = loadSettings();
  settings.permissionMode = mode;
  saveSettings(settings);
}

/**
 * Get the list of additional allowed directories
 * @returns {string[]}
 */
export function getAdditionalDirs() {
  const settings = loadSettings();
  return (settings.additionalDirectories || []).slice();
}

/**
 * Add a directory to the allowed list
 * @param {string} dir - absolute path
 */
// Shared validation for an additional directory (read-only or write).
function validateDirInput(dir) {
  const raw = typeof dir === 'string' ? dir.trim() : '';
  if (!raw) {
    throw new Error('Invalid directory path');
  }
  if (!isAbsolutePath(raw)) {
    throw new Error('Use a full path starting with / (example: /home/you/notes) or a drive letter (example: C:\\Users\\you\\notes).');
  }
  const clean = stripTrailingSlash(raw);
  if (!clean || isDriveRoot(clean)) {
    throw new Error('The whole filesystem (/) or a whole drive (C:\\) cannot be added.');
  }
  if (normalizePath(clean).split('/').includes('..')) {
    throw new Error('Paths containing ".." are not allowed.');
  }
  return clean;
}

export function addDirectory(dir) {
  const clean = validateDirInput(dir);
  const settings = loadSettings();
  if (!settings.additionalDirectories) {
    settings.additionalDirectories = [];
  }
  if (!settings.additionalDirectories.includes(clean)) {
    settings.additionalDirectories.push(clean);
    saveSettings(settings);
  }
}

/**
 * Remove a directory from the allowed list
 * @param {string} dir - absolute path
 */
export function removeDirectory(dir) {
  const settings = loadSettings();
  if (settings.additionalDirectories) {
    settings.additionalDirectories = settings.additionalDirectories.filter(d => d !== dir);
    saveSettings(settings);
  }
}

/**
 * Get all allowed directories (project root + additional)
 * @returns {string[]}
 */
export function getAllowedDirs() {
  const projectPath = document.getElementById('projectPath')?.value?.trim() || '';
  const additional = getAdditionalDirs();
  return [stripTrailingSlash(projectPath), ...additional.map(stripTrailingSlash)].filter(Boolean);   // a trailing slash made every in-project absolute path look outside
}

/**
 * Check if a path is inside an allowed directory
 * @param {string} path - absolute path to check
 * @returns {boolean}
 */
export function isPathAllowed(path) {
  if (!path || typeof path !== 'string') return false;
  // A path that is neither POSIX-absolute (/...) nor Windows-absolute (C:\...)
  // is project-relative: filesystem.js always writes it inside the project
  // folder (bridge root or linked folder).
  if (!isAbsolutePath(path)) return true;
  const allowed = getAllowedDirs();
  for (const dir of allowed) {
    if (pathInside(path, dir)) {
      return true;
    }
  }
  return false;
}

// ---------- B3: read-only directory consents ----------
// A read consent grants READ access only — it never grants write access.
// Write access still implies read (a folder you may write to you may read),
// which is exactly the pre-B3 behaviour, so no migration of stored data is needed.

export function getReadDirs() {
  const settings = loadSettings();
  return (settings.readDirectories || []).slice();
}

export function addReadDir(dir) {
  const clean = validateDirInput(dir);
  const settings = loadSettings();
  if (!settings.readDirectories) {
    settings.readDirectories = [];
  }
  if (!settings.readDirectories.includes(clean)) {
    settings.readDirectories.push(clean);
    saveSettings(settings);
  }
}

export function removeReadDir(dir) {
  const settings = loadSettings();
  if (settings.readDirectories) {
    settings.readDirectories = settings.readDirectories.filter(d => d !== dir);
    saveSettings(settings);
  }
}

// Read access = project root + read-only consents + write consents (write implies read).
export function isReadAllowed(path) {
  if (!path || typeof path !== 'string') return false;
  if (!isAbsolutePath(path)) return true;
  const projectPath = document.getElementById('projectPath')?.value?.trim() || '';
  const dirs = [stripTrailingSlash(projectPath), ...getReadDirs().map(stripTrailingSlash), ...getAdditionalDirs().map(stripTrailingSlash)].filter(Boolean);
  for (const dir of dirs) {
    if (pathInside(path, dir)) {
      return true;
    }
  }
  return false;
}

// The folder list to send with a READ request: read-only consents + write consents.
// (A WRITE request still sends only getAdditionalDirs(), so read access never widens write.)
export function getReadAccessDirs() {
  return [...new Set([...getReadDirs(), ...getAdditionalDirs()])];
}
