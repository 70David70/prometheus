// forge/js/core/safety.js
// Safety classifier for permission system (Phase 18)
// Evaluates actions for danger level in auto mode

import { isAbsolutePath, pathInside } from './paths.js';

// Commands that ALWAYS require approval, even in auto mode
const DANGEROUS_COMMANDS = [
  { re: /\brm\s+(-\w+\s+)*-\w*r/i, why: 'recursive rm' },
  { re: /\brm\s+(-\w+\s+)*(~|\$HOME)\b/i, why: 'rm of home directory' },
  { re: /\brm\s+(-\w+\s+)*\/(\s|$)/i, why: 'rm of root directory' },
  { re: /\brm\s+(-\w+\s+)*\/etc\b/i, why: 'rm of /etc' },
  { re: /\brm\s+(-\w+\s+)*\/usr\b/i, why: 'rm of /usr' },
  { re: /\brm\s+(-\w+\s+)*\/var\b/i, why: 'rm of /var' },
  { re: /\bsudo\b/i, why: 'privilege escalation' },
  { re: /(^|\|)\s*su(\s|$)/i, why: 'user switch' },
  { re: /\bmkfs/i, why: 'filesystem format' },
  { re: /\bdd\s[^|]*\bof=/i, why: 'raw disk tool' },
  { re: /\b(shred|wipe|scrub)\b/i, why: 'secure erase' },
  { re: /\bchmod\s+(-\w+\s+)*\d{3,4}\s+(~|\$HOME|\*|\/)/, why: 'chmod on home/root/star' },
  { re: /\bchown\b/i, why: 'ownership change' },
];

// A tool call can succeed at the HTTP level and still report failure in its payload
// (web_eval {ok:false}, web_scenario {passed:false}, web_wait_for {satisfied:false} ...).
// Returns a short reason, or '' when the payload does not report a failure.
export function payloadFailure(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return '';
  if (r.ok === false) return String(r.error || 'the tool reported ok:false').slice(0, 160);
  if (r.isError === true) return 'the tool reported isError';
  if (r.passed === false) return 'the tool reported passed:false';
  if (r.satisfied === false) return 'the wait condition was not satisfied (timed out)';
  if (r.expect && r.expect.passed === false) return 'the expect check failed';
  return '';
}

// Tools that are read-only and always allowed
const READ_ONLY_TOOLS = [
  'repo_map', 'search_code', 'find_symbol', 'read_code', 'check_syntax',
  'read_file', 'read_text_file', 'read_media_file', 'read_multiple_files',
  'list_allowed_directories', 'list_directory_with_sizes', 'directory_tree',
  'search_files'
];

/**
 * Classify an action for danger level
 * @param {object} action - {type: 'write'|'patch'|'command'|'tool', path?, command?, toolName?}
 * @param {string[]} allowedDirs - list of allowed directories (project root + additional)
 * @returns {{allowed: boolean, reason: string, danger: 'low'|'medium'|'high'}}
 */
export function classifyAction(action, allowedDirs) {
  if (!action || !action.type) {
    return { allowed: false, reason: 'Invalid action', danger: 'high' };
  }

  // Commands: check against dangerous patterns
  if (action.type === 'command' && action.command) {
    for (const d of DANGEROUS_COMMANDS) {
      if (d.re.test(action.command)) {
        return { 
          allowed: false, 
          reason: `Dangerous command: ${d.why}`, 
          danger: 'high' 
        };
      }
    }
    return { allowed: true, reason: 'Safe command', danger: 'low' };
  }

  // Tools: check if read-only
  if (action.type === 'tool' && action.toolName) {
    if (READ_ONLY_TOOLS.includes(action.toolName)) {
      return { allowed: true, reason: 'Read-only tool', danger: 'low' };
    }
    return { allowed: true, reason: 'Tool execution', danger: 'medium' };
  }

  // File writes/patches: check if path is in allowed directories
  if ((action.type === 'write' || action.type === 'patch') && action.path) {
    const path = String(action.path);
    // A path that is neither POSIX-absolute (/...) nor Windows-absolute (C:\...)
    // is project-relative: filesystem.js always writes it inside the project
    // folder, so it is inside the allowed area.
    if (!isAbsolutePath(path)) {
      return { allowed: true, reason: 'Inside project (relative path)', danger: 'low' };
    }
    for (const dir of allowedDirs || []) {
      if (pathInside(path, dir)) {
        return { allowed: true, reason: 'Inside allowed directory', danger: 'low' };
      }
    }
    return { 
      allowed: false, 
      reason: `Path outside allowed directories: ${path}`, 
      danger: 'medium' 
    };
  }

  // Default: allow with medium danger (prompt in manual mode)
  return { allowed: true, reason: 'Unknown action type', danger: 'medium' };
}