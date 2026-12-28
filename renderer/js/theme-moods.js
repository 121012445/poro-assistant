'use strict';

// 氛围配色自带明暗。只转换状态，不在脚本加载时读取或写入配置。
function resolveThemeMood(mood, mode) {
  switch (mood) {
    case 'aurora':
    case 'cyber':
      return { mood, mode: 'dark' };
    case 'mint':
    case 'butter':
      return { mood, mode: 'light' };
    default:
      return { mood: 'default', mode: mode === 'dark' ? 'dark' : 'light' };
  }
}

function pickThemeMood(mood) {
  pickThemeOption({ mood });
}
