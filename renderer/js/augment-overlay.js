'use strict';
(function () {
  const panel = document.querySelector('.panel');
  const list = document.getElementById('list');
  const champion = document.getElementById('champion');
  const state = document.getElementById('state');
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  function compact(value) {
    const n = Number(value) || 0;
    return n >= 10000 ? (n / 10000).toFixed(n >= 100000 ? 1 : 2).replace(/\.0$/, '') + '万场' : n.toLocaleString('zh-CN') + '场';
  }

  function gainInfo(item) {
    const gain = item.gainReliable === true && item.gain != null && Number.isFinite(Number(item.gain))
      ? Number(item.gain) : null;
    const gainText = gain == null ? '参考不足' : ((gain >= 0 ? '+' : '') + (gain * 100).toFixed(1) + '百分点');
    const gainClass = gain == null ? 'unknown' : (gain > 0.001 ? 'positive' : (gain < -0.001 ? 'negative' : 'neutral'));
    return { gain, gainText, gainClass };
  }
  function rateText(item) {
    return item.winRate != null && Number.isFinite(Number(item.winRate))
      ? (Number(item.winRate) * 100).toFixed(2) + '%' : '--';
  }

  // 贴卡上方横条: 按 slot 把三条评分放进三张卡对应的格子; 空槽留位, 保证与卡面一一对齐。
  function renderCards(items) {
    const bySlot = new Map();
    items.forEach(it => {
      const s = Math.max(0, Math.min(2, Number(it.slot) || 0));
      if (!bySlot.has(s)) bySlot.set(s, it);
    });
    let html = '';
    for (let slot = 0; slot < 3; slot++) {
      const item = bySlot.get(slot);
      if (!item) { html += '<div class="cs-cell empty"></div>'; continue; }
      const { gainText, gainClass } = gainInfo(item);
      const rate = rateText(item);
      const sample = Number(item.games) > 0 ? compact(item.games) : '暂无样本';
      html += '<div class="cs-cell">' +
        '<span class="cs-name" title="' + esc(item.name) + '">' + esc(item.name) + '</span>' +
        '<span class="cs-score ' + gainClass + '">' + esc(gainText) + '</span>' +
        '<span class="cs-sub">胜率 ' + esc(rate) + ' · ' + esc(sample) + '</span>' +
      '</div>';
    }
    list.innerHTML = html;
  }

  function renderCorner(items) {
    list.innerHTML = items.map((item, index) => {
      const rate = rateText(item);
      const { gainText, gainClass } = gainInfo(item);
      const sample = Number(item.games) > 0 ? compact(item.games) : '暂无样本';
      return '<div class="item' + (index === 0 ? ' best' : '') + '">' +
        '<span class="rank">' + (index + 1) + '</span>' +
        '<img class="icon" src="' + esc(item.icon) + '">' +
        '<span class="copy"><span class="name">' + esc(item.name) + '</span><small>' + esc(item.reason || '英雄阶段胜率排序') + '</small></span>' +
        '<span class="meta" title="历史胜率相对英雄基准的差值，并非本局获胜概率提升"><b class="gain ' + gainClass + '">' + gainText + '</b><span>胜率 ' + rate + ' · ' + sample + '</span><em class="confidence ' + esc(item.confidenceLevel || 'low') + '">' + esc(item.confidenceLabel || '') + '</em></span>' +
      '</div>';
    }).join('');
  }

  function render(data) {
    const d = data || {};
    const items = Array.isArray(d.items) ? d.items : [];
    const cardsMode = d.mode === 'cards';
    if (panel) panel.classList.toggle('cards-mode', cardsMode);
    // 评分胶囊宽度跟随下方卡片实际宽度; 拿不到时回退到占满整格 (100%)。
    if (cardsMode && Number(d.cardW) > 0) {
      document.documentElement.style.setProperty('--cs-cell-w', Math.round(Number(d.cardW)) + 'px');
    } else {
      document.documentElement.style.removeProperty('--cs-cell-w');
    }
    champion.textContent = d.champion || '';
    state.textContent = d.state || 'F6 重新识别 · 仅提示，不会自动选择';
    if (cardsMode) renderCards(items);
    else renderCorner(items);
  }
  if (window.lolAPI?.onAugmentOverlayData) window.lolAPI.onAugmentOverlayData(render);
})();
