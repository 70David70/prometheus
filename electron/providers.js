// electron/providers.js
// The AI chat sites that can be connected from the tab bar's picker.
// One entry per site. "id" must be unique and must not be "forge".
// Each site keeps its own saved login, based on its id.
// "note" is optional text shown next to the name in the picker.
// "capabilities.projects" says whether this site has a project/dock system
// that Prometheus can automate. It also drives two things in transport.js and
// main.js: (1) which agents get the DOCK_* code paths, (2) which newly-connected
// agents get auto-docked to the current Forge project. When you write DeepSeek's
// adapter, flip its flag to true here AND add its selectors in extension/adapters.js.
module.exports = [
  { id: 'qwen', label: 'Qwen', url: 'https://chat.qwen.ai/',
    capabilities: { projects: true } },
  { id: 'deepseek', label: 'DeepSeek', url: 'https://chat.deepseek.com/',
    note: 'no adapter yet', capabilities: { projects: false } }
];