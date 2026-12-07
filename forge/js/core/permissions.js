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
export function addDirectory(dir) {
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
