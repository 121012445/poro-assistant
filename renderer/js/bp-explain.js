'use strict';
// v1.8.0 F1：BP 建议理由溯源 —— 点击任一推荐卡即可展开数据依据与口径
(function () {
  const FOOT = '口径：Pick 分 = 0.6×自身版本强度 + Σ对位优势（同位置权重 1.0，其他位置 0.35，样本 <50 场不计）'
    + ' + 阵容补位分；Ban 分结合敌方强度与克制关系。数据来源 OP.GG 韩服排位，仅做建议。';

  function toggle(card) {
    if (!card || !card.classList.contains('bp-card')) return;
    let panel = card.nextElementSibling;
    if (panel && panel.classList.contains('bp-explain')) {
      panel.remove();
      return;
    }
    const why = card.getAttribute('title') || '暂无对位明细';
    panel = document.createElement('div');
    panel.className = 'bp-explain';
    panel.textContent = '依据：' + why + ' ｜ ' + FOOT;
    card.insertAdjacentElement('afterend', panel);
  }

  document.addEventListener('click', e => {
    const card = e.target && e.target.closest ? e.target.closest('.bp-card') : null;
    if (!card) return;
    // 仅在 BP 建议容器内生效，避免影响其它同名卡片
    if (!card.closest('#bpAdvisorBody, #bpFloatingBody, .bp-cols, .bp-overlay')) return;
    toggle(card);
  });

  window.PoroBPExplain = { toggle, FOOT };
})();
