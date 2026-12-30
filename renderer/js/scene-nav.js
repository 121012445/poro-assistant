'use strict';
// v1.8.0 工具箱场景入口 + 数据口径入口
// 保留原有 31 张卡片与风险分级，只改变呈现层：按场景收敛一次看到的开关数量。
(function () {
  const SCENES = [
    { id: 'ranked', name: '排位上分', desc: 'BP 建议 · 复盘 · 练习', words: ['选人助手', 'BP', '复盘', '练习', '成长', '战绩', '排位', '自动化', '对局提示', '战报'] },
    { id: 'aram', name: '大乱斗 / 海斗', desc: '强化资料 · 备战区', words: ['强化', '海斗', '大乱斗', '备战区', '符文', '出装', '对局提示', '战报'] },
    { id: 'abroad', name: '外服开黑', desc: '聊天翻译 · 队友观察', words: ['翻译', '聊天', '队友', ' foreign', '外服', '玩家', '好友', '观察'] },
    { id: 'data', name: '账号与数据', desc: '画像 · 备份 · 诊断', words: ['诊断', '备份', '数据', '账号', '画像', '设置', '合规', '记忆'] }
  ];
  let current = '';

  function cardTitle(card) { return (card.querySelector('h3')?.textContent || '').trim(); }
  function matchScene(title, scene) {
    return scene.words.some(w => title.toLowerCase().includes(w.trim().toLowerCase()));
  }
  function apply(sceneId) {
    current = sceneId || '';
    const page = document.getElementById('page-tools');
    if (!page) return;
    const scene = SCENES.find(s => s.id === current);
    page.querySelectorAll('.tool-card').forEach(card => {
      if (card.classList.contains('legal-card')) return;
      const show = !scene || matchScene(cardTitle(card), scene);
      card.classList.toggle('sc-filtered-off', !show);
    });
    page.querySelectorAll('.sc-entry').forEach(b => b.classList.toggle('active', b.dataset.scene === current));
  }
  function render() {
    const page = document.getElementById('page-tools');
    if (!page || document.getElementById('scEntryRow')) return;
    const guard = document.getElementById('safetyGuard');
    const row = document.createElement('div');
    row.id = 'scEntryRow';
    row.className = 'sc-entry-row';
    row.innerHTML =
      '<button type="button" class="sc-entry active" data-scene=""><b>全部设置</b><small>按风险分级查看 31 项</small></button>' +
      SCENES.map(s => '<button type="button" class="sc-entry" data-scene="' + s.id + '"><b>' + s.name + '</b><small>' + s.desc + '</small></button>').join('');
    row.querySelectorAll('.sc-entry').forEach(b => b.addEventListener('click', () => apply(b.dataset.scene)));
    page.insertBefore(row, guard);

    const note = document.createElement('div');
    note.className = 'sc-data-note';
    note.id = 'scDataNote';
    note.innerHTML = '<b>数据口径</b>：BP 与胜率来自 OP.GG 韩服排位，战绩来自本机 LCU / 国服 SGP；'
      + '样本不足 50 场的对位不计分，分数仅供参考。'
      + ' <button type="button" class="sg-btn" id="scDataDetail">查看完整口径</button>';
    note.querySelector('#scDataDetail').addEventListener('click', () => {
      if (typeof showToast === 'function') {
        showToast('数据口径：Pick 分 = 0.6×自身版本强度 + Σ对位优势（同位置 1.0 / 其他 0.35，样本 <50 不计）；Ban 分结合敌方强度与克制关系；战绩口径见各页顶部说明，更新时间随本机缓存刷新。', 'info');
      }
    });
    page.insertBefore(note, document.getElementById('writeAuditBox'));

    const bar = document.createElement('div');
    bar.className = 'wa-actions';
    bar.innerHTML =
      '<button type="button" class="sg-btn" id="scExportPack">导出配置包</button>' +
      '<button type="button" class="sg-btn" id="scImportPack">导入配置包</button>' +
      '<input type="file" id="scImportFile" accept="application/json,.json" hidden>' +
      '<button type="button" class="sg-btn" id="scLangToggle">' +
      (window.PoroI18n?.current() === 'en' ? '简体中文' : 'English') + '</button>';
    page.insertBefore(bar, document.getElementById('writeAuditBox'));
    bar.querySelector('#scExportPack').addEventListener('click', () => {
      const pack = window.PoroSharePreset?.exportPack?.();
      if (pack && window.PoroSharePreset.download('poro-preset-' + new Date().toISOString().slice(0, 10) + '.json', pack) && typeof toolMsg === 'function') {
        toolMsg('已导出配置包（不含 PUUID / 昵称 / 战绩）');
      }
    });
    const file = bar.querySelector('#scImportFile');
    bar.querySelector('#scImportPack').addEventListener('click', () => file.click());
    file.addEventListener('change', () => {
      const f = file.files && file.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const r = window.PoroSharePreset?.importPack?.(reader.result);
        if (typeof toolMsg === 'function') toolMsg(r && r.ok ? '已导入 ' + r.count + ' 项配置' : '配置包导入失败：' + (r?.error || '无有效项'));
      };
      reader.readAsText(f);
      file.value = '';
    });
    bar.querySelector('#scLangToggle').addEventListener('click', () => {
      window.PoroI18n?.setLocale(window.PoroI18n.current() === 'en' ? 'zh-CN' : 'en');
    });
  }

  window.PoroSceneNav = { SCENES, apply, render, current: () => current };
  if (typeof window !== 'undefined') {
    window.addEventListener('DOMContentLoaded', () => setTimeout(render, 320));
  }
})();
