// forge/js/core/safety.js
// Safety classifier for permission system (Phase 18)
// Evaluates actions for danger level in auto mode

import { isAbsolutePath, pathInside } from './paths.js';
import { dangerousMatch, rmPolicyForCommand } from '../../../shared/command-policy.mjs';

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
export function classifyAction(action, allowedDirs, ctx) {
if (!action || !action.type) {
return { allowed: false, reason: 'Invalid action', danger: 'high' };
}
// Commands: the rm policy decides first (HTR-03); the corpus covers the rest.
if (action.type === 'command' && action.command) {
const c = ctx || {};
const rmp = rmPolicyForCommand(action.command, { cwd: c.projectRoot, projectRoot: c.projectRoot, allowedDirs, home: c.home });
if (rmp.verdict === 'block') return { allowed: false, reason: 'Dangerous command: ' + rmp.reason, danger: 'high', rm: 'block' };
if (rmp.verdict === 'root-ask') return { allowed: false, reason: rmp.reason, danger: 'high', rm: 'root-ask' };
if (rmp.verdict === 'ask') return { allowed: false, reason: rmp.reason, danger: 'medium', rm: 'ask', rmTargets: rmp.targets };
if (rmp.verdict === 'allow') return { allowed: true, reason: 'rm inside the project', danger: 'low', rm: 'allow' };
const d = dangerousMatch(action.command);
if (d) return { allowed: false, reason: `Dangerous command: ${d.why}`, danger: 'high' };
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