// providers/qwen/dom-hooks.js
// Qwen-specific page hooks. Runs after adapter.js (see build-ai-preload.js).
//
// A new Qwen chat always starts at the same URL for a given project. We do not
// guess that URL: the first time we probe a project's page while it shows no
// replies, we RECORD the URL. A later probe that sees the same URL = new chat.
(function () {
  const adapter = globalThis.CockpitAdapters.find(a => a.id === 'qwen');
  if (!adapter) return;

  const KEY = 'prometheus:landing-url:';
  const here = () => location.origin + location.pathname;   // ignore ?query and #hash

  function readSaved(key) { try { return localStorage.getItem(key) || ''; } catch (e) { return ''; } }
  function writeSaved(key, v) { try { localStorage.setItem(key, v); return true; } catch (e) { return false; } }

  function detectSession(ctx) {
    const { assistantRoots, log, project } = ctx;
    if (!project) return { newSession: false, detail: 'no project selected' };

    const key = KEY + project;
    const url = here();
    const saved = readSaved(key);
    const empty = assistantRoots().length === 0;

    if (!saved) {
      if (!empty) return { newSession: false, detail: 'no landing URL recorded yet; page already has replies' };
      if (!writeSaved(key, url)) return { newSession: false, detail: 'could not store the landing URL' };
      log('Recorded new-chat URL for project "' + project + '": ' + url);
      return { newSession: true, detail: 'recorded landing URL ' + url };
    }
    return { newSession: url === saved, detail: 'url=' + url + ' recorded=' + saved };
  }

  adapter.hooks = Object.assign(adapter.hooks || {}, { detectSession });
})();