// 图标兜底：Node 测试 require 本文件时 icons.js 不在作用域（同 home.js 的守卫）。
if (typeof poroIcon !== 'function') { globalThis.poroIcon = () => '<svg class="pi"></svg>'; }

// loadStore 完成后统一恢复外观。旧 theme 只作回退，启动不改写已有配置。
function applyTheme() {
  applyUiTheme(storeGet('uiTheme') || storeGet('theme'), false, storeGet('uiMood'));
  restoreUiStyle();
  const picks = pendingThemePicks;
  pendingThemePicks = null;
  picks?.forEach(pickThemeOption);
}

