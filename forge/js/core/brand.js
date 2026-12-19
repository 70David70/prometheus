import brand from '/brand.json' with { type: 'json' };
export const APP_NAME = brand.appName;
// The config folder name follows the rebrand (forge/brand.json). Legacy fallback only.
export const CONFIG_DIR_NAME = brand.configDirName || 'qwen-cockpit';
export const TOKEN_PATH_HINT = '~/.config/' + CONFIG_DIR_NAME + '/bridge-token';