'use strict';
// 主题氛围切换: 4 套配色覆盖层, 只改语义令牌 + 同步明暗 class, 不动布局。
// 依赖 app.js 的 applyThemeState/currentThemeState(故加载顺序排在 app.js 之后),
// 以及 persist.js 的 storeGet/storeSet。
(function () {
  var KEY = 'uiMood';
  var VALID = ['default', 'aurora', 'cyber', 'mint', 'butter'];
  var DARK_MOODS = ['aurora', 'cyber'];
  var current = 'default';

  function readPref() {
    try { var v = storeGet(KEY); return VALID.indexOf(v) >= 0 ? v : 'default'; } catch (e) { return 'default'; }
  }
  function savePref(v) { try { storeSet(KEY, v); } catch (e) {} }

  function syncMoodUi() {
    document.querySelectorAll('#themePopover [data-mood]').forEach(function (el) {
      var on = el.getAttribute('data-mood') === current;
      el.classList.toggle('on', on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  // 只清除氛围令牌, 不动明暗 —— 供明暗/强调色/风格按钮调用(它们要自己设明暗)。
  function clearMoodOnly() {
    current = 'default';
    document.body.removeAttribute('data-mood');
    savePref('default');
    syncMoodUi();
  }

  function setMood(mood) {
    if (VALID.indexOf(mood) < 0) mood = 'default';
    current = mood;
    if (mood === 'default') document.body.removeAttribute('data-mood');
    else document.body.setAttribute('data-mood', mood);

    // 氛围自带明暗: 深色氛围加 body.dark, 浅色氛围移除。
    // 用 applyThemeState 走统一入口(保留当前强调色), 不手写 class 避免与 syncThemeUi 打架。
    var wantDark = DARK_MOODS.indexOf(mood) >= 0;
    if (typeof applyThemeState === 'function' && document.body.classList.contains('dark') !== wantDark) {
      var accent = 'blue';
      if (typeof currentThemeState === 'function') {
        var st = currentThemeState();
        if (st && st.accent === 'violet') accent = 'violet';
      }
      applyThemeState({ mode: wantDark ? 'dark' : 'light', accent: accent }, false);
    }
    savePref(mood);
    syncMoodUi();
  }

  // 全局入口: 供主题弹窗按钮 onclick 调用
  window.pickThemeMood = function (mood) { setMood(mood); };

  // 明暗/强调色/风格按钮被点时, 退出氛围回到基础配色(否则氛围令牌会盖过新选的明暗)。
  ['pickThemeMode', 'pickThemeAccent', 'pickUiStyle'].forEach(function (name) {
    if (typeof window[name] !== 'function') return;
    var orig = window[name];
    window[name] = function () {
      if (current !== 'default') clearMoodOnly();
      return orig.apply(this, arguments);
    };
  });

  // 初始化: app.js 已按 uiTheme 设好明暗, 这里再叠加保存的氛围(会按氛围需要同步明暗)。
  function init() {
    var pref = readPref();
    if (pref !== 'default') setMood(pref);
    else syncMoodUi();
  }
  init();
})();
