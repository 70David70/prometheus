// forge/js/core/prometheus-md.js
// Pure string manipulation for PROMETHEUS.md file format.
// No DOM dependencies, no store dependencies. Easily unit-testable.

// The directory listing is regenerated for every prompt; it must not be saved as project memory.
export function stripGenerated(text) {
    const s = String(text || '');
    const a = s.indexOf('----- PROMETHEUS PROJECT TREE START -----');
    const b = a >= 0 ? s.indexOf('----- PROMETHEUS PROJECT TREE END -----', a) : -1;
    if (a < 0 || b < 0) return s;
    return (s.slice(0, a) + s.slice(b + '----- PROMETHEUS PROJECT TREE END -----'.length)).replace(/\n{3,}/g, '\n\n').trim();
}

export function formatPrometheusMd(state) {
    return [
        '# PROMETHEUS PROJECT MEMORY',
        '',
        '## PROJECT BRIEF / CURRENT OBJECTIVE',
        state.project || '',
        '',
        '## ARCHITECTURE / IMPORTANT FILES / COMMANDS',
        stripGenerated(state.manifest),
        '',
        '## DECISIONS / CONSTRAINTS / DO-NOTS',
        state.decisions || '',
        '',
        '## GOTCHAS / TESTING / VERIFICATION',
        state.gotchas || '',
        '',
        '## STATE / OPERATING PHILOSOPHY',
        state.philosophy || ''
    ].join('\n');
}

export function parsePrometheusMd(text) {
    if (!text) return {};
    const result = {};
    const sections = {
        'PROJECT BRIEF / CURRENT OBJECTIVE': 'project',
        'ARCHITECTURE / IMPORTANT FILES / COMMANDS': 'manifest',
        'DECISIONS / CONSTRAINTS / DO-NOTS': 'decisions',
        'GOTCHAS / TESTING / VERIFICATION': 'gotchas',
        'STATE / OPERATING PHILOSOPHY': 'philosophy'
    };
    
    let currentKey = null;
    let currentText = [];
    
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
        const headerMatch = line.match(/^##\s+(.+)$/);
        const knownKey = headerMatch ? sections[headerMatch[1].trim()] : null;
        if (knownKey) {
            if (currentKey) result[currentKey] = currentText.join('\n').trim();
            currentKey = knownKey;
            currentText = [];
        } else if (currentKey) {
            currentText.push(line);
        }
    }
    if (currentKey) result[currentKey] = currentText.join('\n').trim();
    return result;
}

// Line limits per memory field (same numbers as the compact template).
export const MEMORY_LIMITS = { project: 8, manifest: 40, decisions: 30, gotchas: 30, philosophy: 10 };

// Normalises an AI-supplied memory object: accepts arrays, maps state -> philosophy,
// and hard-caps runaway fields at twice the limit. Returns { memory, warnings }.
export function clampMemory(mem) {
  const src = (mem && typeof mem === 'object' && !Array.isArray(mem)) ? { ...mem } : {};
  if (src.state && !src.philosophy) src.philosophy = src.state;
  const memory = {}, warnings = [];
  for (const [key, limit] of Object.entries(MEMORY_LIMITS)) {
    let v = src[key];
    if (Array.isArray(v)) v = v.join('\n');
    if (typeof v !== 'string' || !v.trim()) continue;
    const lines = v.replace(/\r\n/g, '\n').trim().split('\n');
    const cap = limit * 2;
    if (lines.length > limit) warnings.push(key + ' (' + lines.length + ' lines, limit ' + limit + ')');
    memory[key] = lines.length > cap
      ? lines.slice(0, cap).join('\n') + '\n[Prometheus: trimmed, field exceeded ' + cap + ' lines]'
      : lines.join('\n');
  }
  return { memory, warnings };
}