// tests/reply-test.txt.js
'use strict';
const assert = require('assert');
const { userFacingText: u } = require('../server/reply-text.js');
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok - ' + name); };

t('summary only', () => assert.strictEqual(u('STATUS: READY\nSUMMARY: Hi! Tell me what you’d like to build.'), 'Hi! Tell me what you’d like to build.'));
t('a command reply shows only the summary', () => assert.strictEqual(
  u('STATUS: READY\nSUMMARY: I’ll list the files in the current folder.\nCOMMANDS:\n```bash\ncmd /c dir /b /a-d\n```'),
  'I’ll list the files in the current folder.'));
t('a multi-line summary stops at the next header', () => assert.strictEqual(
  u('STATUS: DONE\nSUMMARY: Line one.\nLine two.\nVERIFICATION: ran it.'), 'Line one.\nLine two.'));
t('NEED_INFO adds the questions and drops the machine block', () => assert.strictEqual(
  u('STATUS: NEED_INFO\nSUMMARY: Need a decision.\nQUESTIONS:\nWhich engine?\nMACHINE BLOCK:\n```json\n{"status":"NEED_INFO"}\n```'),
  'Need a decision.\n\nWhich engine?'));
t('a plain answer without headers is unchanged', () => assert.strictEqual(u('Just a plain answer.\nSecond line.'), 'Just a plain answer.\nSecond line.'));
t('markdown headers and bold headers work', () => assert.strictEqual(
  u('### SUMMARY\nDone.\n**COMMANDS:**\n```bash\nls\n```'), 'Done.'));
t('"PLAN B:" is prose, not a header', () => assert.ok(u('SUMMARY: Use plan A.\nPLAN B: fallback.').includes('PLAN B')));
t('a header-looking line inside a code fence is not a header', () => assert.ok(
  u('SUMMARY: Example below.\n```\nSTATUS: DONE\n```').includes('STATUS: DONE')));
t('the native tool error line is dropped', () => assert.strictEqual(u('Tool read_code does not exists.\nSTATUS: READY\nSUMMARY: Hello.'), 'Hello.'));
t('no SUMMARY: the text before the first header is used, never an action block', () => assert.strictEqual(
  u('Sure, here you go.\nSTATUS: READY\nFILES:\n```js\n// FILE: a.js\nx\n```'), 'Sure, here you go.'));
t('empty input gives an empty string', () => assert.strictEqual(u(''), ''));
console.log(n + ' passed');