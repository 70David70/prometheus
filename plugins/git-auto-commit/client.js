// plugins/git-auto-commit/client.js
(function() {
  const ID = 'git-auto-commit';
  
  CockpitAPI.registerPlugin({
    id: ID,
    name: 'Git Auto-Commit',
    version: '1.0.0',
    onLoad: async (api) => {
      api.log(ID, 'Loaded. Watching for file writes & patches...');
      
      let isGitRepo = null;
      let repoCwd = null;   // isGitRepo is only valid for this folder
      let lastCommitTime = 0;
      
      async function ensureGitAndCommit(reason) {
        const cwd = api.getField('projectPath');
        if (!cwd) {
          api.log(ID, 'No project path set. Skipping.');
          return;
        }
        
        if (repoCwd !== cwd) { repoCwd = cwd; isGitRepo = null; }   // switched project: check again

        // Debounce: don't commit more than once every 3 seconds
        const now = Date.now();
        if (now - lastCommitTime < 3000) return;
        lastCommitTime = now;

        if (isGitRepo === null) {
          api.log(ID, 'Checking git status...');
                    const res = await api.runCommand('git status', { silent: true, cwd, noEvent: true });
          if (res.code !== 0 && (res.stderr || '').includes('not a git repository')) {
            api.log(ID, 'Not a git repo. Initializing...');
            await api.runCommand('git init', { silent: true, cwd, noEvent: true });
            await api.runCommand('git config user.name "Prometheus Agent"', { silent: true, cwd, noEvent: true });
            await api.runCommand('git config user.email "agent@prometheus.local"', { silent: true, cwd, noEvent: true });
            isGitRepo = true;
          } else if (res.code === 0) {
            isGitRepo = true;
          } else {
            api.log(ID, `Git check failed: ${res.error || res.stderr}`);
            isGitRepo = false;
            return;
          }
        }
        
        if (!isGitRepo) return;
        
        const task = api.getField('task') || 'agent update';
        // The bridge refuses ; & ` < > | $( and newlines anywhere in a command, so they must not reach the message.
        const msg = `agent: ${reason} - ${task.slice(0, 50)}`.replace(/[;&`<>|$"'\\\r\n!]+/g, ' ').replace(/\s+/g, ' ').trim();
        
        await api.runCommand('git add . ":(exclude)node_modules" ":(exclude).env" ":(exclude).env.*"', { silent: true, cwd, noEvent: true });   // this folder only, never a parent repo
        const commitRes = await api.runCommand(`git commit -m "${msg}"`, { silent: true, cwd, noEvent: true });
        
        if (commitRes.code === 0) {
          api.log(ID, `✅ Committed: ${msg}`);
          api.toast('Git: Auto-committed');
        } else if ((commitRes.stdout || '').includes('nothing to commit') || (commitRes.stderr || '').includes('nothing to commit')) {
          // Silent fail for nothing to commit
        } else {
          api.log(ID, `Commit failed: ${commitRes.stderr || commitRes.error}`);
        }
      }
      
      let pendingReasons = new Set();
      let commitTimer = null;

      function scheduleCommit(reason) {
        pendingReasons.add(reason);
        if (commitTimer) clearTimeout(commitTimer);
        commitTimer = setTimeout(async () => {
          const reasons = Array.from(pendingReasons).join(', ');
          pendingReasons.clear();
          commitTimer = null;
          await ensureGitAndCommit(reasons);
        }, 1500); // 1.5s debounce to batch all files from one loop turn
      }

      // Hook into the core events
      api.on('fileWritten', (data) => scheduleCommit(`write ${data.path}`));
      api.on('patchApplied', (data) => scheduleCommit(`patch ${data.path}`));
    }
  });
})();