'use strict';
// 选人情报(数据版): 在「实时对局」页的选人态显示敌方阵容 + 可用英雄池,
// 点任意英雄看该英雄适配的强化 TOP10。不新建浮窗, 挂在 #liveGameArea 顶部。
// 数据源全部现成: session.theirTeam(LCU) / benchPoolSnapshot(备战席模块) / hexAugList(海克斯模块)。
(function () {
  const PANEL_ID = 'champIntelPanel';
  let lastSession = null, lastPoolKey = '', toastTimer = null;

  const $ = (s, r) => (r || document).querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function champName(id) {
    if (typeof champNumMap !== 'object' || !champNumMap) return '英雄#' + id;
    const c = champNumMap[String(id)];
    return c ? (c.name || c.title || '英雄#' + id) : '英雄#' + id;
  }
  function champIcon(id) {
    return typeof champImg === 'function' ? champImg(id) : '';
  }

  // 敌方阵容: session.theirTeam 里 championId>0 的
  function enemyPicks(session) {
    const team = session && Array.isArray(session.theirTeam) ? session.theirTeam : [];
    return team.map(p => ({ id: +p.championId || 0, intent: +p.championPickIntent || 0 }))
      .filter(p => p.id || p.intent)
      .map(p => ({ id: p.id || p.intent }));
  }

  // 可用英雄池: 优先 subset(ARAM 抽卡池), 没有就用 pickable
  function availablePool() {
    const pool = (typeof window.benchPoolSnapshot === 'function') ? window.benchPoolSnapshot() : { subset: [], pickable: [] };
    return (pool.subset && pool.subset.length) ? pool.subset : (pool.pickable || []);
  }

  function ensurePanel() {
    let panel = document.getElementById(PANEL_ID);
    if (panel) return panel;
    const area = document.getElementById('liveGameArea');
    if (!area) return null;
    panel = document.createElement('section');
    panel.id = PANEL_ID;
    panel.className = 'champ-intel';
    panel.innerHTML =
      '<div class="ci-head"><b>选人情报</b><span id="ciHint">敌方阵容 · 可用英雄池 · 点英雄看强化</span></div>' +
      '<div class="ci-body">' +
        '<div class="ci-col"><h4>敌方阵容</h4><div id="ciEnemy" class="ci-grid"></div></div>' +
        '<div class="ci-col"><h4>可用英雄池</h4><div id="ciPool" class="ci-grid"></div></div>' +
      '</div>' +
      '<div id="ciAugments" class="ci-augments" hidden></div>';
    area.insertBefore(panel, area.firstChild);
    // 点英雄: 代理
    panel.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-champ]') : null;
      if (!btn) return;
      showAugments(Number(btn.getAttribute('data-champ')));
    });
    return panel;
  }

  function renderChips(container, items, emptyText) {
    if (!container) return;
    if (!items.length) { container.innerHTML = '<div class="ci-empty">' + esc(emptyText) + '</div>'; return; }
    container.innerHTML = items.map(id =>
      '<button type="button" class="ci-chip" data-champ="' + id + '" title="' + esc(champName(id)) + '">' +
        '<img src="' + esc(champIcon(id)) + '" alt="" onerror="this.style.display=\'none\'">' +
        '<span>' + esc(champName(id)) + '</span>' +
      '</button>').join('');
  }

  function showAugments(championId) {
    const box = document.getElementById('ciAugments');
    if (!box || typeof hexAugList !== 'function') return;
    box.hidden = false;
    const name = champName(championId);
    const rows = hexAugList(championId, 'all').slice(0, 10);
    box.innerHTML = '<div class="ci-aug-head"><b>' + esc(name) + ' · 强化 TOP10</b>' +
      '<button type="button" id="ciAugClose" aria-label="关闭">×</button></div>' +
      (rows.length ? '<div class="ci-aug-list">' + rows.map((a, i) =>
        '<div class="ci-aug-row"><span class="ci-aug-rank">' + (i + 1) + '</span>' +
        '<img src="' + esc(a.icon) + '" alt="" onerror="this.style.display=\'none\'">' +
        '<span class="ci-aug-name">' + esc(a.name) + '</span>' +
        '<span class="ci-aug-wr">' + (Number.isFinite(a.winRate) ? (a.winRate * 100).toFixed(2) + '%' : '--') + '</span></div>'
      ).join('') + '</div>' : '<div class="ci-empty">暂无该英雄的强化数据</div>');
    const close = document.getElementById('ciAugClose');
    if (close) close.addEventListener('click', () => { box.hidden = true; });
  }

  function render() {
    const onLivePage = !!(document.querySelector('#page-live.active'));
    const inChampSelect = window._gameflowPhase === 'ChampSelect';
    const panel = document.getElementById(PANEL_ID);
    if (!onLivePage || !inChampSelect) { if (panel) panel.hidden = true; return; }
    ensurePanel();
    const p = document.getElementById(PANEL_ID);
    if (!p) return;
    p.hidden = false;
    const session = lastSession;
    const enemy = session ? enemyPicks(session) : [];
    const pool = availablePool();
    renderChips(document.getElementById('ciEnemy'), enemy, '等待敌方选人');
    renderChips(document.getElementById('ciPool'), pool.slice(0, 30), '暂无可用英雄池');
    document.getElementById('ciHint').textContent =
      '敌方 ' + enemy.length + ' 个 · 可用 ' + pool.length + ' 个 · 点英雄看强化';
  }

  // 监听 LCU 选人事件
  function bind() {
    if (typeof lolAPI === 'undefined') return;
    if (typeof lolAPI.onLcuEvent === 'function') {
      lolAPI.onLcuEvent(({ uri, data }) => {
        if (uri === '/lol-champ-select/v1/session' && data) lastSession = data;
        else if (uri === '/lol-gameflow/v1/gameflow-phase') {
          // 阶段变化后延时重绘(等 session 数据到位)
          setTimeout(render, 100);
        }
      });
    }
    // 进实时页/选人阶段时主动拉一次 session
    const origSwitch = window.switchPage;
    if (typeof origSwitch === 'function') {
      window.switchPage = function (page) {
        const ret = origSwitch.apply(this, arguments);
        if (page === 'live' && window._gameflowPhase === 'ChampSelect') {
          lolAPI.lcuRequest('GET', '/lol-champ-select/v1/session').then(s => {
            if (s && !s.__error) { lastSession = s; render(); }
          }).catch(() => {});
        }
        setTimeout(render, 60);
        return ret;
      };
    }
    setInterval(render, 1200);
  }

  function init() {
    let tries = 0;
    const timer = setInterval(() => {
      if (document.getElementById('liveGameArea') && typeof lolAPI !== 'undefined') {
        clearInterval(timer);
        bind();
        render();
      }
      if (++tries > 60) clearInterval(timer);
    }, 100);
  }
  init();
})();
