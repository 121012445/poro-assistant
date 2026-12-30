'use strict';
// v1.8.0 S5：场景预设 / 练习计划 / 自动 BP 名单的导入导出（纯文本 JSON，不含隐私）
(function () {
  const ALLOW = /^(autoBPHeroes|autoBPRules|practiceGoal.*|poroHighRiskUnlocked|poroBroadcastLevel|poroLang|poroOnboardedV2|toolsPresets|autoBPMode|autoBPPosition)$/;
  const PRIVACY = /puuid|summoner|nickname|gameName|tagLine|account|email|token|key/i;

  function exportPack() {
    const pack = { type: 'poro-preset-pack', version: 1, exportedAt: new Date().toISOString(), items: {} };
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !ALLOW.test(k) || PRIVACY.test(k)) continue;
        pack.items[k] = localStorage.getItem(k);
      }
    } catch (e) {}
    return pack;
  }
  function importPack(text) {
    let pack;
    try { pack = JSON.parse(String(text || '')); } catch (e) { return { ok: false, error: '不是有效的 JSON' }; }
    if (!pack || pack.type !== 'poro-preset-pack' || !pack.items || typeof pack.items !== 'object') {
      return { ok: false, error: '不是 Poro 配置包' };
    }
    let count = 0;
    for (const [k, v] of Object.entries(pack.items)) {
      if (!ALLOW.test(k) || PRIVACY.test(k) || typeof v !== 'string' || v.length > 20000) continue;
      try { localStorage.setItem(k, v); count++; } catch (e) {}
    }
    return { ok: count > 0, count };
  }
  function download(name, obj) {
    try {
      const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      return true;
    } catch (e) { return false; }
  }
  window.PoroSharePreset = { exportPack, importPack, download };
})();
