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