// bridge-server/plugin-loader.js
// Scans the plugins directory, validates manifests, and resolves dependency order.

const fs = require('fs');
const path = require('path');

const PLUGINS_DIR = path.join(__dirname, '..', 'plugins');

function validateManifest(manifest, dirName) {
    const errors = [];
    if (!manifest.id || typeof manifest.id !== 'string') errors.push('Missing or invalid "id"');
    if (!manifest.name || typeof manifest.name !== 'string') errors.push('Missing or invalid "name"');
    if (!manifest.version || typeof manifest.version !== 'string') errors.push('Missing or invalid "version"');
    
    if (manifest.environments && typeof manifest.environments === 'object') {
        if (manifest.environments.bridge && !manifest.environments.bridge.entry) {
            errors.push('environments.bridge requires an "entry" file');
        }
    }
    
    if (errors.length > 0) {
        console.warn(`[Plugin Loader] Invalid manifest in ${dirName}: ${errors.join(', ')}`);
        return false;
    }
    return true;
}

function resolveDependencies(manifests) {
    const graph = new Map();      // id -> Set of dependencies
    const inDegree = new Map();   // id -> number of unresolved dependencies
    const manifestMap = new Map(); // id -> manifest

    for (const m of manifests) {
        manifestMap.set(m.id, m);
        graph.set(m.id, new Set(m.dependencies || []));
        inDegree.set(m.id, 0);
    }

    // Calculate in-degrees (only count dependencies that actually exist in our loaded manifests)
    const broken = new Set();
    for (const [id, deps] of graph.entries()) {
        for (const dep of deps) {
            if (graph.has(dep)) {
                inDegree.set(id, (inDegree.get(id) || 0) + 1);
            } else {
                console.warn(`[Plugin Loader] Plugin "${id}" requires missing dependency "${dep}". It will be skipped.`);
                broken.add(id);
            }
        }
    }
    // Mark them only AFTER counting, so a later existing dependency cannot bring them back to 0.
    for (const id of broken) inDegree.set(id, -1);

    // Kahn's Algorithm for Topological Sorting
    const queue = [];
    for (const [id, degree] of inDegree.entries()) {
        if (degree === 0) queue.push(id);
    }

    const sorted = [];
    while (queue.length > 0) {
        const current = queue.shift();
        sorted.push(manifestMap.get(current));

        for (const [id, deps] of graph.entries()) {
            if (deps.has(current)) {
                const newDegree = inDegree.get(id) - 1;
                inDegree.set(id, newDegree);
                if (newDegree === 0) queue.push(id);
            }
        }
    }

    if (sorted.length < manifests.length) {
        console.warn(`[Plugin Loader] Circular dependency detected or unresolvable plugins. Loaded ${sorted.length} of ${manifests.length}.`);
    }

    return sorted;
}

function loadPlugins() {
    if (!fs.existsSync(PLUGINS_DIR)) {
        fs.mkdirSync(PLUGINS_DIR, { recursive: true });
        return [];
    }

    const rawManifests = [];
    const entries = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true });

    for (const entry of entries) {
        if (!entry.isDirectory()) continue; // Ignore loose .js files like the old git-auto-commit.js
        
        const manifestPath = path.join(PLUGINS_DIR, entry.name, 'plugin.json');
        if (!fs.existsSync(manifestPath)) continue;

        try {
            const raw = fs.readFileSync(manifestPath, 'utf8');
            const manifest = JSON.parse(raw);
            manifest._dir = path.join(PLUGINS_DIR, entry.name);
            
            if (validateManifest(manifest, entry.name)) {
                rawManifests.push(manifest);
            }
        } catch (e) {
            console.warn(`[Plugin Loader] Failed to parse ${manifestPath}: ${e.message}`);
        }
    }

    return resolveDependencies(rawManifests);
}

module.exports = { loadPlugins };