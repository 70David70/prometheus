// electron/providers.js
// One entry per AI chat site. "id" must be unique and must not be "forge".
// Each site gets its own saved login, based on its id.
module.exports = [
  { id: 'qwen', label: 'Qwen', url: 'https://chat.qwen.ai/' },
  { id: 'deepseek', label: 'DeepSeek', url: 'https://chat.deepseek.com/' }
];