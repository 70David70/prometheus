// FILE: shared/command-policy.mjs
// ONE command policy corpus for Forge (core/safety.js), the bridge
// (server/server.js) and the web-dev plugin (lib/process.js). HTR-02 / F-048:
// the three copies had drifted — the plugin still carried the broad \bsu\s and
// \bdd\b patterns that F-068 narrowed elsewhere. Pure data + pure functions, no
// DOM and no Node APIs, so the browser and the bridge run the exact same code.
//
// Guardrail, NOT a sandbox (INV-10). HTR-03 owns the rm consent policy; this
// module only hard-blocks. The corpus is the union of the bridge list and the
// Forge list: tightening only, never a loosening (except the F-068 su/dd
// narrowing, which is the intended fix).

export const DANGEROUS_PATTERNS = [
{ re: /\bsudo\b/i, why: 'privilege escalation (sudo)' },
{ re: /(^|\|)\s*su(\s|$)/i, why: 'user switch (su)' },
{ re: /\brm\s+(-\w+\s+)*-\w*r/i, why: 'recursive rm' },
{ re: /\brm\s+(-\w+\s+)*(~|\$HOME)\b/i, why: 'rm of home directory' },
{ re: /\brm\s+(-\w+\s+)*\/(\s|$)/i, why: 'rm of root directory' },
{ re: /\brm\s+(-\w+\s+)*\/etc\b/i, why: 'rm of /etc' },
{ re: /\brm\s+(-\w+\s+)*\/usr\b/i, why: 'rm of /usr' },
{ re: /\brm\s+(-\w+\s+)*\/var\b/i, why: 'rm of /var' },
{ re: /\bmkfs/i, why: 'filesystem format (mkfs)' },
{ re: /\bdd\s[^|]*\bof=/i, why: 'raw disk tool (dd)' },
{ re: /\b(shred|wipe|scrub)\b/i, why: 'secure erase tool' },
{ re: /\b(shutdown|reboot|halt|poweroff)\b/i, why: 'power control' },
{ re: /\bchown\b/i, why: 'ownership change (chown)' },
{ re: /\bchmod\s+(-\w+\s+)*\d{3,4}\s+(~|\$HOME|\*|\/)/, why: 'chmod on home/root/star' },
{ re: /\b(useradd|userdel|usermod|passwd)\b/i, why: 'account management' },
{ re: /\bcrontab\b/i, why: 'scheduled task (crontab)' },
{ re: /(iptables|nftables|\bufw\b|firewall-cmd)/i, why: 'firewall modification' },
{ re: /\/dev\/(sd[a-z]|nvme|hd[a-z]|disk|mmcblk|xvd)/i, why: 'raw block device' },
{ re: /\/etc\/(passwd|shadow|sudoers|hosts)\b/i, why: 'critical system file' },
{ re: /\/boot\//i, why: 'boot partition' },
{ re: /(\.ssh\b|\.gnupg\b|\.aws\b|\.netrc\b|id_(rsa|ed25519|ecdsa)\b|qwen-cockpit|\.prometheus-chrome|\.config\/google-chrome|\.config\/prometheus)/i, why: 'secrets or the Prometheus profile' },
{ re: /\bkill(all)?\s+(-\w+\s+)*1\b/i, why: 'kill PID 1 (init)' },
{ re: /:\(\)\s*\{/, why: 'fork bomb' },
{ re: /\b(curl|wget)\b[^|]*\|\s*(ba|z|da)?sh/i, why: 'piping remote script into a shell' },
{ re: /\bfind\b[^|]*\s-(exec|execdir|ok|okdir|delete)\b/i, why: 'find with -exec/-delete' }
];

// Returns the first matching pattern, or null. Callers keep their own message
// format; the corpus and the matching are single-sourced.
export function dangerousMatch(command) {
const c = String(command == null ? '' : command);
for (const d of DANGEROUS_PATTERNS) {
if (d.re.test(c)) return d;
}
return null;
}

// =====================================================================
// HTR-03 — rm policy (decision HTR-D1, hard-block corpus 12.0.3).
// Pure and platform-neutral. Forge calls it lexically; the bridge also
// injects a filesystem resolver so symlinks and unresolvable targets fail
// closed. Verdicts: allow | ask | root-ask | block. 'block' can NEVER be
// lifted by consent, mode or a saved rule (INV-09, defense in depth).
// =====================================================================
const RM_SYS = ['/etc','/usr','/bin','/sbin','/lib','/lib64','/boot','/dev','/proc','/sys','/var'];
const RM_WIN_SYS = ['c:/windows','c:/program files','c:/program files (x86)','c:/programdata'];
const RM_WIN_USERS = 'c:/users';   // the container itself only; a user's own folders beneath it are ordinary project space
const RM_HOME = /^(\/(home|users)\/[^/]+|\/root|[a-z]:\/users\/[^/]+)\/?$/i;
const RM_HOME_BOX = /^(\/(home|users)|[a-z]:\/users)\/?$/i;
const RM_SECRET = /(\.ssh\b|\.gnupg\b|\.aws\b|\.netrc\b|id_(rsa|ed25519|ecdsa)\b|\.config\/(prometheus|qwen-cockpit|google-chrome)|\.prometheus-chrome)/i;

const rmNorm = (p) => String(p == null ? '' : p).replace(/\\/g, '/');
const rmIsAbs = (p) => p.startsWith('/') || /^[a-z]:\//i.test(p);
function rmCollapse(p) {
p = rmNorm(p);
const drive = /^([a-z]:)\//i.exec(p);
const unc = p.startsWith('//');
let prefix, rest;
if (drive) { prefix = drive[1].toLowerCase() + '/'; rest = p.slice(drive[0].length); }
else if (unc) { const s = p.split('/').filter(Boolean); prefix = '//' + (s[0] || '') + '/' + (s[1] || '') + '/'; rest = s.slice(2).join('/'); }
else { prefix = '/'; rest = p.replace(/^\/+/, ''); }
const out = [];
for (const seg of rest.split('/')) {
if (!seg || seg === '.') continue;
if (seg === '..') { out.pop(); continue; }
out.push(seg);
}
return prefix + out.join('/');
}
function rmRootOf(p) {
const drive = /^([a-z]:)\//i.exec(p);
if (drive) return drive[1].toLowerCase() + '/';
if (p.startsWith('//')) { const s = p.split('/').filter(Boolean); return '//' + (s[0] || '') + '/' + (s[1] || '') + '/'; }
return '/';
}
// Quote-aware operand split. Forbidden shell chars are already excluded upstream.
function rmTokens(seg) {
const out = []; let cur = '', q = null, has = false;
for (const c of String(seg || '')) {
if (q) { if (c === q) q = null; else cur += c; continue; }
if (c === '\'' || c === '"') { q = c; has = true; continue; }
if (/\s/.test(c)) { if (has || cur) { out.push(cur); cur = ''; has = false; } continue; }
cur += c; has = true;
}
if (has || cur) out.push(cur);
return out;
}
// Recognises a bare `rm` or `git rm` segment and extracts flags + targets.
export function parseRmSegment(seg) {
const toks = rmTokens(String(seg || '').trim());
if (!toks.length) return null;
let i = 0, gitRm = false;
if (toks[0] === 'git') { if (toks[1] !== 'rm') return null; gitRm = true; i = 2; }
else if (toks[0] === 'rm') i = 1;
else return null;
const flags = { recursive: false, force: false, noPreserveRoot: false };
const targets = []; let endFlags = false;
for (; i < toks.length; i++) {
const t = toks[i];
if (!endFlags && t === '--') { endFlags = true; continue; }
if (!endFlags && t.startsWith('-') && t !== '-') {
if (t === '--recursive') flags.recursive = true;
else if (t === '--force') flags.force = true;
else if (t === '--no-preserve-root') flags.noPreserveRoot = true;
else if (/^-[a-z]+$/i.test(t)) { if (/r/i.test(t)) flags.recursive = true; if (/f/i.test(t)) flags.force = true; }
continue;
}
targets.push(t);
}
return { isRm: true, gitRm, flags, targets };
}
// The whole-command verdict. Returns {verdict:'not-rm'} when no rm is present.
export function rmPolicyForCommand(command, opts) {
const o = opts || {};
const cwd = rmNorm(o.cwd || o.projectRoot || '').replace(/\/+$/, '');
const projectRoot = o.projectRoot ? rmCollapse(rmNorm(o.projectRoot)) : (cwd ? rmCollapse(cwd) : '');
const roots = [projectRoot, ...(o.allowedDirs || []).map((d) => rmCollapse(rmNorm(d)))].filter(Boolean);
const home = o.home ? rmCollapse(rmNorm(o.home)) : '';
const appRoot = o.appRoot ? rmCollapse(rmNorm(o.appRoot)) : '';
const configDirs = (o.configDirs || []).map((d) => rmCollapse(rmNorm(d)));
const resolve = typeof o.resolve === 'function' ? o.resolve : null;
const blk = (reason) => ({ verdict: 'block', reason });
const under = (low, dir) => low === dir || low.startsWith(dir + '/');

function classify(raw) {
let t = String(raw || '').trim();
if (!t) return { verdict: 'allow', resolved: '' };
if (/\$\(|`|\$\{(?!HOME\})/.test(t)) return blk('rm target uses command substitution; refused (fail closed).');
if (t === '~' || t.startsWith('~/') || t === '$HOME' || t.startsWith('$HOME/') || t === '${HOME}' || t.startsWith('${HOME}/')) {
const rest = t.replace(/^~|^\$\{HOME\}|^\$HOME/, '');
if (!rest || rest === '/') return blk('rm of the home directory is always refused.');
if (!home) return blk('rm of a home-relative path cannot be verified here; refused.');
t = home + rest;
}
const hasGlob = /[*?]|\[[^\]]*\]/.test(t);
let base = t;
if (hasGlob) {
const idx = t.search(/[*?[]/);
const slash = t.lastIndexOf('/', idx);
base = slash >= 0 ? t.slice(0, slash + 1) : '';
const pattern = slash >= 0 ? t.slice(slash + 1) : t;
if (/^\./.test(pattern)) return blk('rm glob that could match dotfiles (.git, .env) is refused.');
}
if (!cwd && !rmIsAbs(rmNorm(base || t))) return blk('rm of a relative path needs a project folder; refused.');
let resolved = rmCollapse(rmIsAbs(rmNorm(base || t)) ? rmNorm(base || t) : (cwd + '/' + rmNorm(base || t)));
let low = resolved.toLowerCase();
const root = rmRootOf(resolved);
if (resolved === root || resolved === root.replace(/\/$/, '')) return blk('rm of a filesystem/drive root is always refused.');
if (RM_SYS.some((d) => under(low, d))) return blk('rm of a system directory (' + resolved + ') is always refused.');
if (RM_WIN_SYS.some((d) => under(low, d))) return blk('rm of a Windows system folder is always refused.');
if (low === RM_WIN_USERS) return blk('rm of the C:/Users container is always refused.');
if (RM_HOME.test(low) || RM_HOME_BOX.test(low)) return blk('rm of a home directory is always refused.');
if (RM_SECRET.test(resolved)) return blk('rm of secrets or the Prometheus config is always refused.');
if (resolved.split('/').includes('.git')) return blk('rm inside .git is always refused.');
if (appRoot && under(low, appRoot.toLowerCase())) return blk('rm of the Prometheus app folder is always refused.');
if (configDirs.some((c) => under(low, c.toLowerCase()))) return blk('rm of the config folder is always refused.');
if (projectRoot && projectRoot.toLowerCase().startsWith(low.replace(/\/$/, '') + '/')) return blk('rm of an ancestor of the project root is always refused.');
if (resolve) {
const info = resolve(resolved) || {};
if (info.isSymlink) return blk('rm of a symlinked target is refused.');
if (info.unresolvable) return blk('rm target cannot be resolved; refused (fail closed).');
if (info.real) {
const rl = info.real.toLowerCase();
if (RM_SYS.some((d) => under(rl, d)) || RM_HOME.test(rl) || info.real.split('/').includes('.git')) return blk('rm target resolves into a protected location.');
resolved = info.real; low = rl;
}
}
if (projectRoot && low === projectRoot.toLowerCase()) return { verdict: 'root-ask', reason: 'Deleting the project root itself needs an explicit confirmation.', resolved };
if (roots.some((r) => r && under(low, r.toLowerCase()))) return { verdict: 'allow', resolved };
if (rmNorm(raw).split('/').includes('..')) return blk('rm escaping the allowed folders via ".." is refused.');
return { verdict: 'ask', reason: 'rm outside the project needs permission: ' + resolved, resolved };
}

let saw = false, worst = 'allow', reason = '', targets = [];
for (const seg of String(command || '').split('|')) {
const p = parseRmSegment(seg);
if (!p) continue;
saw = true;
if (p.flags.noPreserveRoot) return blk('rm --no-preserve-root is always refused.');
for (const raw of p.targets) {
const r = classify(raw);
if (r.verdict === 'block') return r;
if (r.verdict === 'root-ask') { worst = 'root-ask'; reason = r.reason; }
else if (r.verdict === 'ask') { if (worst === 'allow') { worst = 'ask'; reason = r.reason; } targets.push(r.resolved); }
}
}
return saw ? { verdict: worst, reason, targets } : { verdict: 'not-rm' };
}

// =====================================================================
// HTR-04 — project-binary path policy (decision HTR-D2).
// Same rails as the rm policy: a binary (and its workdir) must resolve inside
// the project or an approved folder; protected locations are refused in every
// mode. Forge calls it lexically; the bridge injects a resolver for symlinks.
// Verdicts: allow | ask | block. argv arguments are NOT checked here — they
// never meet a shell, so the character filter does not apply to them.
// =====================================================================
export function binaryPolicy(opts) {
const o = opts || {};
const cwd = o.cwd ? rmCollapse(rmNorm(o.cwd)) : '';
const projectRoot = o.projectRoot ? rmCollapse(rmNorm(o.projectRoot)) : cwd;
const roots = [projectRoot, ...(o.allowedDirs || []).map((d) => rmCollapse(rmNorm(d)))].filter(Boolean);
const home = o.home ? rmCollapse(rmNorm(o.home)) : '';
const appRoot = o.appRoot ? rmCollapse(rmNorm(o.appRoot)) : '';
const configDirs = (o.configDirs || []).map((d) => rmCollapse(rmNorm(d)));
const resolve = typeof o.resolve === 'function' ? o.resolve : null;
const under = (low, dir) => low === dir || low.startsWith(dir + '/');
const blk = (reason) => ({ verdict: 'block', reason });

function checkPath(raw, label) {
let t = String(raw || '').trim();
if (!t) return blk(label + ' is empty.');
if (/\$\(|`|\$\{/.test(t)) return blk(label + ' uses shell substitution; argv mode takes a literal path.');
if (t === '~' || t.startsWith('~/')) return blk(label + ' uses ~; pass an absolute path.');
if (!cwd && !rmIsAbs(rmNorm(t))) return blk(label + ' is relative but no project folder is set.');
let resolved = rmCollapse(rmIsAbs(rmNorm(t)) ? rmNorm(t) : (cwd + '/' + rmNorm(t)));
let low = resolved.toLowerCase();
const root = rmRootOf(resolved);
if (resolved === root || resolved === root.replace(/\/$/, '')) return blk(label + ' points at a filesystem/drive root.');
if (RM_SYS.some((d) => under(low, d))) return blk(label + ' is in a system directory.');
if (RM_WIN_SYS.some((d) => under(low, d))) return blk(label + ' is in a Windows system folder.');
if (low === RM_WIN_USERS) return blk(label + ' is the C:/Users container.');
if (RM_HOME.test(low) || RM_HOME_BOX.test(low)) return blk(label + ' is a home directory.');
if (RM_SECRET.test(resolved)) return blk(label + ' points at secrets or the Prometheus config.');
if (resolved.split('/').includes('.git')) return blk(label + ' is inside .git.');
if (appRoot && under(low, appRoot.toLowerCase())) return blk(label + ' is inside the Prometheus app folder.');
if (configDirs.some((c) => under(low, c.toLowerCase()))) return blk(label + ' is inside the config folder.');
if (resolve) {
const info = resolve(resolved) || {};
if (info.isSymlink && !info.real) return blk(label + ' is a symlink that cannot be resolved.');
if (info.real) {
const rl = info.real.toLowerCase();
if (RM_SYS.some((d) => under(rl, d)) || RM_SECRET.test(info.real) || info.real.split('/').includes('.git')) return blk(label + ' resolves into a protected location.');
resolved = info.real; low = rl;
}
}
if (roots.some((r) => r && under(low, r.toLowerCase()))) return { verdict: 'allow', resolved };
if (rmNorm(raw).split('/').includes('..')) return blk(label + ' escapes the allowed folders via "..".');
return { verdict: 'ask', reason: label + ' is outside the project and allowed folders: ' + resolved, resolved };
}

const bin = checkPath(o.path, 'Binary');
if (bin.verdict === 'block') return bin;
const wd = o.workdir ? checkPath(o.workdir, 'workdir') : { verdict: 'allow' };
if (wd.verdict === 'block') return wd;
if (bin.verdict === 'ask' || wd.verdict === 'ask') return { verdict: 'ask', reason: bin.verdict === 'ask' ? bin.reason : wd.reason, resolved: bin.resolved };
return { verdict: 'allow', resolved: bin.resolved };
}