// server/v1-session-mapper.js
// OCM-03: Session mapper for the /v1 facade
// Bridges opencode's stateless message arrays with our stateful browser tabs.
// - Binds sessions via X-Prometheus-Session header (authoritative) or fallback hash
// - Computes message deltas (only sends what's new)
// - Detects prefix resets (compaction) and triggers fresh chats
// - Refuses ambiguous matches instead of guessing
// - Routes auxiliary requests (titles, compaction) away from the coding tab

'use strict';

const crypto = require('crypto');

function hashMessages(messages) {
  const hash = crypto.createHash('sha256');
  for (const msg of messages) {
    if (msg.role === 'system') continue; // dates and instructions change between requests
    hash.update(JSON.stringify([msg.role, contentText(msg.content), msg.tool_calls || null, msg.tool_call_id || null]) + '\n');
  }
  return hash.digest('hex');
}

function computeDelta(messages, lastIndex) {
  return messages.slice(lastIndex);
}

// OCM-03 (14.2 rule 2): translate the delta into the text we inject into the
// tab. role:user -> task text; role:tool -> ACTION REPORT; role:assistant is
// skipped (it is already in the tab); role:system is only for a fresh chat and
// is handled by the caller, never here.
function deltaToPrompt(delta) {
  const parts = [];
  for (const msg of delta || []) {
    if (!msg) continue;
    const text = contentText(msg.content);
    if (!text.trim()) continue;
    if (msg.role === 'user') parts.push(text);
    else if (msg.role === 'tool') parts.push('ACTION REPORT:\n' + text);
  }
  return parts.join('\n\n').trim();
}

// Facade model ids are "<provider>/<site-model>" (see buildModelList in
// v1-facade.js). Split on the FIRST slash so later slashes stay in the site
// model; a bare id has no site model.
function parseProviderFromModel(model) {
  const s = String(model || '');
  const i = s.indexOf('/');
  if (i === -1) return { providerId: s, siteModel: '' };
  return { providerId: s.slice(0, i), siteModel: s.slice(i + 1) };
}

function isAuxiliaryRequest(messages) {
  // Heuristic: auxiliary requests are short and contain title/summary keywords
  if (messages.length !== 1) return false;
  const content = (messages[0].content || '').toLowerCase();
  return /title|summary|short name|generate.*name/i.test(content);
}

class SessionMapper {
  constructor() {
    this.sessions = new Map(); // sessionId -> binding
    this.hashIndex = new Map(); // hash -> sessionId[]
  }

  getOrCreateSession(sessionId, messages) {
    // 1. Explicit session ID (from X-Prometheus-Session header)
    if (sessionId) {
      if (!this.sessions.has(sessionId)) {
        const binding = {
          sessionId,
          tabId: null, // filled when we open/select a tab
          lastMessageIndex: 0,
          lastHash: null,
          createdAt: Date.now()
        };
        this.sessions.set(sessionId, binding);
        
        // Index the current messages
        const hash = hashMessages(messages);
        if (!this.hashIndex.has(hash)) {
          this.hashIndex.set(hash, []);
        }
        this.hashIndex.get(hash).push(sessionId);
      }
      return this.sessions.get(sessionId);
    }

    // 2. Fallback: longest-common-prefix hash match
    const hash = hashMessages(messages);
    const candidates = this.hashIndex.get(hash) || [];
    
    if (candidates.length === 0) {
      // New session, generate an ID
      const newId = 'session-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
      const binding = {
        sessionId: newId,
        tabId: null,
        lastMessageIndex: 0,
        lastHash: hash,
        createdAt: Date.now()
      };
      this.sessions.set(newId, binding);
      this.hashIndex.set(hash, [newId]);
      return binding;
    }
    
    if (candidates.length === 1) {
      // Unique match
      return this.sessions.get(candidates[0]);
    }
    
    // Ambiguous: refuse
    throw new Error('Ambiguous session match: multiple sessions have this prefix. Use X-Prometheus-Session header to disambiguate.');
  }

  isPrefixReset(binding, messages) {
    // Check if the current messages are a prefix-reset (compaction/new session)
    if (binding.lastMessageIndex === 0) return false;
    
    // If current message count is less than last index, it's a reset
    if (messages.length < binding.lastMessageIndex) return true;
    
    // Check if the prefix matches
    const currentHash = hashMessages(messages.slice(0, binding.lastMessageIndex));
    return currentHash !== binding.lastHash;
  }

  updateSession(binding, messages) {
    binding.lastMessageIndex = messages.length;
    binding.lastHash = hashMessages(messages);
  }

  clear() {
    this.sessions.clear();
    this.hashIndex.clear();
  }
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(p => (p && p.type === 'text' && typeof p.text === 'string') ? p.text : '').filter(Boolean).join('\n');
}

module.exports = { SessionMapper, computeDelta, hashMessages, isAuxiliaryRequest, deltaToPrompt, parseProviderFromModel, contentText };