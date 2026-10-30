// electron/providers.js
// The AI chat sites that can be connected from the tab bar's picker.
// One entry per site. "id" must be unique and must not be "forge".
// Each site keeps its own saved login, based on its id.
// "note" is optional text shown next to the name in the picker.
module.exports = [
  { id: 'qwen', label: 'Qwen', url: 'https://chat.qwen.ai/' },
  { id: 'deepseek', label: 'DeepSeek', url: 'https://chat.deepseek.com/', note: 'no adapter yet' }
];