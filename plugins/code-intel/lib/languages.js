// plugins/code-intel/lib/languages.js
'use strict';
// One entry per language family. To support a new language, add an entry here; nothing else changes.
//  symbols: [{ re, kind, name? }]  first match per line wins; `name` = capture group index (default 1)
//  imports: global regexes whose group 1 is an import specifier (used to rank files by how many others use them)
//  style:   how a block ends: 'brace' | 'indent'
//  maxIndent: deeper definitions (local helpers) are not listed
const languages = [
  {
    id: 'javascript', exts: ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx'], style: 'brace', maxIndent: 4,
    symbols: [
      { re: /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: 'class' },
      { re: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[(<]/, kind: 'function' },
      { re: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/, kind: 'function' },
      { re: /^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/, kind: 'type' },
      { re: /^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/, kind: 'const' },
      { re: /^\s{2,}(?:(?:public|private|protected|static|async|get|set|readonly)\s+)*(?!(?:if|for|while|switch|catch|function|return|else|await|new)\b)([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{]+)?\{\s*$/, kind: 'method' }
    ],
    imports: [/(?:from\s*|import\s*\(?\s*|require\(\s*)['"]([^'"]+)['"]/g]
  },
  {
    id: 'python', exts: ['.py'], style: 'indent', maxIndent: 8,
    symbols: [
      { re: /^\s*class\s+(\w+)/, kind: 'class' },
      { re: /^\s*(?:async\s+)?def\s+(\w+)\s*\(/, kind: 'function' }
    ],
    imports: [/^\s*from\s+([\w.]+)\s+import/gm, /^\s*import\s+([\w.]+)/gm]
  },
  {
    id: 'c', exts: ['.c', '.h', '.cpp', '.hpp', '.cc', '.cxx'], style: 'brace', maxIndent: 4,
    symbols: [
      { re: /^\s*(?:typedef\s+)?(?:struct|class|enum|union|namespace)\s+(\w+)/, kind: 'type' },
      { re: /^(?!\s)(?!(?:if|for|while|switch|return|else|do|typedef|#)\b)[A-Za-z_][\w\s*&:<>,~]*?[\s*&]([A-Za-z_~]\w*)\s*\([^;{}]*\)\s*(?:const\s*)?(?:noexcept\s*)?\{?\s*$/, kind: 'function' }
    ],
    imports: [/^\s*#include\s*"([^"]+)"/gm]
  },
  {
    id: 'go', exts: ['.go'], style: 'brace', maxIndent: 1,
    symbols: [
      { re: /^func\s+(?:\([^)]*\)\s*)?(\w+)\s*[(\[]/, kind: 'function' },
      { re: /^type\s+(\w+)\s+(?:struct|interface)/, kind: 'type' }
    ],
    imports: []
  },
  {
    id: 'rust', exts: ['.rs'], style: 'brace', maxIndent: 4,
    symbols: [
      { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+(\w+)/, kind: 'function' },
      { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|mod|type)\s+(\w+)/, kind: 'type' },
      { re: /^\s*impl(?:<[^>]*>)?\s+([\w:]+)/, kind: 'impl' }
    ],
    imports: []
  },
  {
    id: 'gdscript', exts: ['.gd'], style: 'indent', maxIndent: 4,
    symbols: [
      { re: /^class_name\s+(\w+)/, kind: 'class' },
      { re: /^\s*class\s+(\w+)/, kind: 'class' },
      { re: /^\s*(?:static\s+)?func\s+(\w+)/, kind: 'function' },
      { re: /^\s*signal\s+(\w+)/, kind: 'signal' }
    ],
    imports: []
  },
  {
    id: 'jvm', exts: ['.java', '.cs', '.kt'], style: 'brace', maxIndent: 8,
    symbols: [
      { re: /^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|partial|data|open)\s+)*(?:class|interface|enum|record|struct|object)\s+(\w+)/, kind: 'class' },
      { re: /^\s*(?:(?:public|private|internal|override|suspend|inline)\s+)*fun\s+(?:<[^>]+>\s*)?(?:[\w.]+\.)?(\w+)\s*\(/, kind: 'function' },
      { re: /^\s*(?:(?:public|private|protected|internal|static|final|abstract|override|virtual|async|synchronized)\s+)+[\w<>\[\],.?]+(?:\s+[\w<>\[\],.?]+)*\s+(\w+)\s*\([^;)]*\)?[^;]*\{?\s*$/, kind: 'method' }
    ],
    imports: []
  },
  {
    id: 'ruby', exts: ['.rb'], style: 'indent', maxIndent: 6,
    symbols: [
      { re: /^\s*(?:class|module)\s+([\w:]+)/, kind: 'class' },
      { re: /^\s*def\s+(?:self\.)?([\w?!=]+)/, kind: 'function' }
    ],
    imports: []
  },
  {
    id: 'php', exts: ['.php'], style: 'brace', maxIndent: 6,
    symbols: [
      { re: /^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait)\s+(\w+)/, kind: 'class' },
      { re: /^\s*(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+(\w+)/, kind: 'function' }
    ],
    imports: []
  }
];

const byExt = new Map();
const byId = new Map();
for (const l of languages) { byId.set(l.id, l); for (const e of l.exts) byExt.set(e, l); }

function languageFor(rel) {
  const i = rel.lastIndexOf('.');
  return i < 0 ? null : (byExt.get(rel.slice(i).toLowerCase()) || null);
}

module.exports = { languages, languageFor, byId };