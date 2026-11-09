// forge/js/ui/tools-modal.js  —  grouped tool list, a real run form, and a clear result.
import { $ } from './dom.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const runs = [];   // this session only

function groupOf(t) {
  const explicit = t.plugin || t.pluginId || t.source || t.server || t.provider;
  if (explicit) return String(explicit);
  const m = /^(.+?)(?:__|::|:|\.)/.exec(String(t.name || ''));
  return m ? m[1] : 'Other tools';
}
// Heuristic from the tool name only: used for a label, never for safety decisions.
function isReadOnly(t) {
  if (typeof t.readOnly === 'boolean') return t.readOnly;   // real signal from the server's annotations
  const n = String(t.name || '').replace(/^.*(__|::|:|\.)/, '');
  return /^(read|list|get|search|find|tree|directory|stat|info|view|show|check|describe|query)/i.test(n);
}
function resultText(data) {
  const r = data && data.success === false ? (data.error || data.result) : (data ? data.result : undefined);
  if (r == null) return data && data.error ? String(data.error) : '(no result returned)';
  if (typeof r === 'string') return r;
  if (Array.isArray(r.content)) {
    const t = r.content.map((c) => (c && c.text != null) ? c.text : JSON.stringify(c)).join('\n');
    if (t) return t;
  }
  try { return JSON.stringify(r, null, 2); } catch (e) { return String(r); }
}

export async function openTools({ showModal, fetchTools, executeTool, getCwd, onResult, toast }) {
  showModal('Tools & plugins', '<div id="toolsRoot"></div>');
  const root = $('toolsRoot');
  if (!root) return;
  const modal = root.closest('.modal-content');
  if (modal) modal.classList.add('wide');
  const body = el('div');
  root.append(body);
  body.append(el('p', 'hint', 'Loading tools…'));

  let tools = [];
  try { tools = await fetchTools(); }
  catch (e) {
    body.textContent = '';
    body.append(el('p', 'placeholder-text', 'Could not load tools: ' + e.message + '. Open Settings → Connection and test the bridge.'));
    return;
  }

  function renderResult(host, tool, args, ok, text, ms) {
    host.textContent = '';
    const box = el('div', 'tl-result');
    const hd = el('div', 'tl-result-head');
    hd.append(el('span', 'pill ' + (ok ? 'ok' : 'bad'), ok ? '✓ Success' : '✕ Failed'), el('span', 'set-desc', ms + ' ms'), el('span', 'sp'));
    const copy = el('button', 'mini', 'Copy');
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(text); toast('Result copied'); } catch (e) { toast('Copy failed'); } });
    const chat = el('button', 'mini', 'Add to chat');
    chat.addEventListener('click', () => { onResult(tool.name, args, ok, text); toast('Added to the chat'); });
    hd.append(copy, chat);
    const pre = el('pre', '', text.length > 20000 ? text.slice(0, 20000) + '\n… (cut, copy to get everything)' : text);
    box.append(hd, pre);
    host.append(box);
    box.scrollIntoView({ block: 'nearest' });
  }

  function showRun(tool, preset) {
    body.textContent = '';
    const back = el('button', 'tl-back', '← All tools');
    back.addEventListener('click', showList);
    body.append(back, el('h3', 'tl-title', tool.name), el('p', 'hint', tool.description || ''));

    const props = (tool.parameters && tool.parameters.properties) || {};
    const required = new Set((tool.parameters && tool.parameters.required) || []);
    const cwd = getCwd();
    const fields = {};
    const form = el('div', 'tl-form');

    for (const [key, sch] of Object.entries(props)) {
      if (key === 'cwd') continue;
      const wrap = el('label', 'tl-field');
      wrap.append(el('span', 'tl-label', key + (required.has(key) ? ' *' : '')));
      let input;
      if (Array.isArray(sch.enum)) {
        input = el('select');
        if (!required.has(key)) input.append(new Option('(not set)', ''));
        for (const v of sch.enum) input.append(new Option(String(v), String(v)));
      } else if (sch.type === 'boolean') {
        input = el('input'); input.type = 'checkbox';
      } else if (sch.type === 'number' || sch.type === 'integer') {
        input = el('input'); input.type = 'number';
      } else if (sch.type === 'array' || sch.type === 'object') {
        input = el('textarea'); input.placeholder = 'JSON, e.g. ' + (sch.type === 'array' ? '["a", "b"]' : '{"key": "value"}');
      } else {
        input = el('input'); input.type = 'text';
        if (cwd && /path|file|dir|folder|source|destination/i.test(key)) input.value = cwd + '/';
      }
      const pv = preset && preset[key];
      if (pv !== undefined) {
        if (input.type === 'checkbox') input.checked = !!pv;
        else input.value = (typeof pv === 'object') ? JSON.stringify(pv) : String(pv);
      }
      wrap.append(input);
      if (sch.description) wrap.append(el('span', 'set-desc', sch.description));
      fields[key] = { input, sch };
      form.append(wrap);
    }
    if ('cwd' in props) form.append(el('div', 'set-desc', cwd ? 'Runs in: ' + cwd : 'No project path set yet (Settings → Project folder).'));
    if (!Object.keys(fields).length && !('cwd' in props)) form.append(el('div', 'set-desc', 'This tool takes no parameters.'));
    body.append(form);

    const err = el('div', 'tl-err');
    const go = el('button', 'btn-primary', 'Run tool');
    const out = el('div');
    body.append(go, err, out);

    go.addEventListener('click', async () => {
      err.textContent = '';
      const args = {}, errs = [];
      for (const [k, { input, sch }] of Object.entries(fields)) {
        if (sch.type === 'boolean' && !Array.isArray(sch.enum)) { args[k] = input.checked; continue; }
        const raw = input.value;
        if (raw === '') { if (required.has(k)) errs.push(k + ' is required'); continue; }
        if (sch.type === 'number' || sch.type === 'integer') {
          const n = Number(raw);
          if (Number.isNaN(n)) { errs.push(k + ' must be a number'); continue; }
          args[k] = n;
        } else if (sch.type === 'array' || sch.type === 'object') {
          try { args[k] = JSON.parse(raw); } catch (e) { errs.push(k + ' must be valid JSON'); }
        } else args[k] = raw;
      }
      if ('cwd' in props) { if (!cwd) errs.push('Set the project path first (Settings → Project folder).'); else args.cwd = cwd; }
      if (errs.length) { err.textContent = errs.join('  ·  '); return; }

      go.disabled = true; go.textContent = 'Running…'; out.textContent = '';
      const t0 = performance.now();
      let ok = false, text = '';
      try { const data = await executeTool(tool.name, args); ok = data && data.success === true; text = resultText(data); }
      catch (e) { text = 'Network error: ' + e.message; }
      const ms = Math.round(performance.now() - t0);
      runs.unshift({ tool, args, ok, text, ms, at: Date.now() });
      runs.length = Math.min(runs.length, 10);
      renderResult(out, tool, args, ok, text, ms);
      go.disabled = false; go.textContent = 'Run again';
    });
  }

  function showList() {
    body.textContent = '';
    const search = el('input', 'tl-search');
    search.type = 'text';
    search.placeholder = 'Search ' + tools.length + ' tools…';
    body.append(search);

    const groups = new Map();
    for (const t of tools) { const g = groupOf(t); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(t); }

    const list = el('div');
    body.append(list);
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      list.textContent = '';
      let shown = 0;
      for (const [name, items] of groups) {
        const hit = items.filter((t) => !q || (t.name + ' ' + (t.description || '')).toLowerCase().includes(q));
        if (!hit.length) continue;
        shown += hit.length;
        const d = el('details', 'tool-group');
        d.open = !!q || groups.size === 1 || items.length <= 3;
        const s = el('summary');
        const reads = items.filter(isReadOnly).length;
        s.append(el('span', '', name), el('span', 'tl-count', items.length + ' tools · ' + reads + ' read-only · ' + (items.length - reads) + ' may change things'));
        d.append(s);
        const rows = el('div', 'tl-rows');
        for (const t of hit) {
          const r = el('div', 'tool-row');
          const tx = el('div', 'tx');
          tx.append(el('div', 'nm', t.name), el('div', 'ds', t.description || ''));
          const run = el('button', '', 'Run…');
          run.addEventListener('click', () => showRun(t));
          r.append(tx, el('span', 'tl-tag' + (isReadOnly(t) ? '' : ' write'), isReadOnly(t) ? 'read-only' : 'may change files'), run);
          rows.append(r);
        }
        d.append(rows);
        list.append(d);
      }
      if (!shown) list.append(el('p', 'placeholder-text', 'No tools match.'));
    };
    search.addEventListener('input', draw);
    draw();

    if (runs.length) {
      body.append(el('div', 'section-label', 'Recent runs'));
      for (const r of runs.slice(0, 5)) {
        const line = el('div', 'tl-recent');
        line.append(el('span', 'pill ' + (r.ok ? 'ok' : 'bad'), r.ok ? '✓' : '✕'), el('span', '', r.tool.name), el('span', 'set-desc', r.ms + ' ms · ' + new Date(r.at).toLocaleTimeString()));
        line.addEventListener('click', () => { showRun(r.tool, r.args); renderResult(body.lastElementChild, r.tool, r.args, r.ok, r.text, r.ms); });
        body.append(line);
      }
    }

    const ui = Object.values((window.CockpitAPI && window.CockpitAPI._plugins) || {});
    if (ui.length) {
      body.append(el('div', 'section-label', 'UI plugins'));
      for (const p of ui) body.append(el('div', 'tl-recent', p.name + '  v' + p.version));
    }
  }
  showList();
}