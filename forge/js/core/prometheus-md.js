// forge/js/prometheus-md.js
// Pure string manipulation for PROMETHEUS.md file format.
// No DOM dependencies, no store dependencies. Easily unit-testable.

export function formatPrometheusMd(state) {
    return [
        '# PROMETHEUS PROJECT MEMORY',
        '',
        '## PROJECT BRIEF / CURRENT OBJECTIVE',
        state.project || '',
        '',
        '## ARCHITECTURE / IMPORTANT FILES / COMMANDS',
        state.manifest || '',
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