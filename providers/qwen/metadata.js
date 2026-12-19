// Node.js metadata for the tab bar and transport layer.
// models: what the model menu offers. id is the name shown on the Qwen page: the background's CDP model switch
// matches that name, so a model Qwen renames or removes fails with a clear message instead of picking the wrong one.
// `more` = under "Expand more models". modelSelect below holds the selectors the background uses (INV-02).
module.exports = {
  id: 'qwen',
  label: 'Qwen',
  url: 'https://chat.qwen.ai/',
  capabilities: { projects: true },
  // Selector data for the background's CDP model switch (provider knowledge stays here, INV-02).
  modelSelect: {
    trigger: '.wms-trigger',
    triggerText: '.wms-trigger__text',
    option: '.wms-list__item[role="option"]',
    optionName: '.wms-list__name-text',
    more: '.wms-more-entry'
  },
  models: [
    { id: 'Qwen3.7-Plus', label: 'Qwen3.7-Plus', note: 'High-performance, text and multimodal' },
    { id: 'Qwen4-Max', label: 'Qwen4-Max', note: 'Flagship Qwen4' },
    { id: 'Qwen3.8-Max', label: 'Qwen3.8-Max', note: 'Flagship Qwen3.8' },
    { id: 'Qwen3.8-Omni-Flash', label: 'Qwen3.8-Omni-Flash', note: 'Native multimodal, fast', more: true },
    { id: 'Qwen3.7-Max', label: 'Qwen3.7-Max', note: 'Flagship Qwen3.7, text only', more: true },
    { id: 'Qwen3.5-Omni-Plus', label: 'Qwen3.5-Omni-Plus', note: 'Native multimodal, Qwen3.5', more: true }
  ]
};