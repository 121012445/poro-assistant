// 可信度与只读配装预览增量层（P3）
// ① 全局口径标签：数据源 / 版本 / 样本量 常驻可查，结论卡角落轻量标注
// ② 只读 OP.GG 配装推荐面板：仅读取既有 getOpggBuild 数据，绝不写入 LCU（符文/技能/装备方案）
// 纯增量：不改动首页/工具箱原有 DOM 与事件绑定，异常自动降级，随时可回退。
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const BADGE_KEY = 'poroP3SrcBadge';
  const CACHE_MS = 10 * 60 * 1000;
  const buildCache = new Map();
  const MODE_LABELS = { ranked: '峡谷', aram: '大乱斗', aram_mayhem: '海斗', urf: '无限火力' };
  const POS_LABELS = { auto: '自动', top: '上单', jungle: '打野', mid: '中单', adc: '下路', support: '辅助', none: '不分路' };
  const SPELL_NAMES = { 1: '净化', 3: '虚弱', 4: '闪现', 6: '幽灵疾步', 7: '治疗术', 11: '惩戒', 12: '传送', 13: '清晰术', 14: '引燃', 21: '屏障', 32: '标记（雪球）' };
  const STYLE_NAMES = { 8000: '精密', 8100: '主宰', 8200: '坚决', 8300: '启迪', 8400: '巫术' };

  function log(msg) {
    try { if (window.lolAPI && lolAPI.debugLog) lolAPI.debugLog('[PORO-P3] ' + msg); } catch (e) {}
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
  function getPref(key, dflt) {
    try { const v = typeof storeGet === 'function' ? storeGet(key) : localStorage.getItem(key); return v == null || v === '' ? dflt : v; }
    catch (e) { return dflt; }
  }
  function setPref(key, val) {
    try { if (typeof storeSet === 'function') storeSet(key, String(val)); else localStorage.setItem(key, String(val)); } catch (e) {}
  }
  function badgeEnabled() { return getPref(BADGE_KEY, '1') !== '0'; }
  function setBadgeEnabled(on) { setPref(BADGE_KEY, on ? '1' : '0'); syncSourceBadges(true); }
  function ddBase() {
    try {
      const cdn = typeof CDN !== 'undefined' && CDN ? CDN : 'https://ddragon.leagueoflegends.com/cdn';
      const v = typeof version !== 'undefined' && version ? version : '';
      return (cdn + '/' + v).replace(/\/+$/, '');
    } catch (e) { return 'https://ddragon.leagueoflegends.com/cdn'; }
  }
  function gameVersion() {
    try { return (typeof version !== 'undefined' && version) ? version : ''; } catch (e) { return ''; }
  }
  function opggVersion() {
    try { return (typeof opggMap === 'object' && opggMap && opggMap.version) || window.__poroP3OpggVer || ''; }
    catch (e) { return window.__poroP3OpggVer || ''; }
  }
  function recentGameCount() {
    try {
      const m = (typeof matchHistory !== 'undefined' && Array.isArray(matchHistory)) ? matchHistory
        : (typeof gameHistory !== 'undefined' && Array.isArray(gameHistory)) ? gameHistory
        : (window._poroMatchHistory || null);
      if (Array.isArray(m) && m.length) return m.length;
    } catch (e) {}
    try {
      const t = ($('#hrGamesNote') || $('#poroHrGamesNote') || {}).textContent || '';
      const hit = String(t).match(/近\s*(\d+)\s*场/);
      if (hit) return Number(hit[1]);
    } catch (e) {}
    return 0;
  }
  function sourceOf() {
    const n = recentGameCount();
    return {
      local: '本机战绩库' + (n ? ' · 近 ' + n + ' 场' : ' · 实时读取'),
      live: 'LCU 只读 · 本局实时',
      opgg: 'OP.GG' + (opggVersion() ? ' · v' + esc(opggVersion()) : ' · 公开数据')
    };
  }

  // ==========================================================================
  // ① 全局口径标签
  // ==========================================================================
  function injectProvenanceChip() {
    const bar = $('#windowBar');
    if (!bar || $('#poroProvenanceChip')) return;
    const chip = document.createElement('button');
    chip.id = 'poroProvenanceChip';
    chip.type = 'button';
    chip.className = 'poro-p3-chip';
    chip.title = '查看数据口径与可信度说明';
    chip.innerHTML = '<span class="poro-p3-chip-dot" aria-hidden="true"></span><span class="poro-p3-chip-text">口径 · 本机战绩库</span>';
    chip.onclick = openProvenanceModal;
    const controls = $('.window-controls', bar);
    if (controls && controls.parentNode) bar.insertBefore(chip, controls);
    else bar.appendChild(chip);
  }

  function updateProvenanceChip() {
    const chip = $('#poroProvenanceChip');
    if (!chip) return;
    const txt = $('.poro-p3-chip-text', chip);
    if (txt) txt.textContent = '口径 · ' + (recentGameCount() ? '近 ' + recentGameCount() + ' 场' : '本机战绩库');
  }

  const SRC_TARGETS = [
    ['#playerPanel .hr-strip', 'local', 'hrStrip'],
    ['#playerPanel .home-champ-row', 'local', 'homeChamp'],
    ['#page-live .poro-p2-alert', 'live', 'liveAlert']
  ];

  function syncSourceBadges(force) {
    const on = badgeEnabled();
    const src = sourceOf();
    SRC_TARGETS.forEach(([sel, kind, tag]) => {
    $$(sel).forEach(box => {
      const r = box.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      let badge = $('.poro-p3-src', box);
        if (!on) { if (badge) badge.remove(); return; }
        if (!badge) {
          if (!force && box.dataset.p3SrcOff === '1') return;
          badge = document.createElement('span');
          badge.className = 'poro-p3-src';
          badge.dataset.p3Tag = tag;
          box.appendChild(badge);
        }
        const cs = getComputedStyle(box);
        if (cs.position === 'static') box.style.position = 'relative';
        badge.textContent = src[kind];
        badge.title = '数据口径：' + src[kind];
        box.dataset.p3SrcDone = '1';
      });
    });
  }

  function closeProvenanceModal() {
    const el = $('#poroProvenanceModal');
    if (el) el.hidden = true;
  }

  function openProvenanceModal() {
    let modal = $('#poroProvenanceModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'poroProvenanceModal';
      modal.className = 'poro-p3-modal';
      document.body.appendChild(modal);
      modal.addEventListener('click', e => {
        if (e.target === modal) { closeProvenanceModal(); return; }
        const btn = e.target.closest('[data-p3-act]');
        if (!btn) return;
        const act = btn.getAttribute('data-p3-act');
        if (act === 'close') closeProvenanceModal();
        else if (act === 'badge') setBadgeEnabled(!badgeEnabled());
        else if (act === 'skinavatars') {
          if (window.PoroSkinAvatars) window.PoroSkinAvatars.toggle();
          renderProvenanceModal();
        }
        else if (act === 'loadout') { closeProvenanceModal(); openLoadoutView(); }
      });
    }
    renderProvenanceModal();
    modal.hidden = false;
  }

  function renderProvenanceModal() {
    const modal = $('#poroProvenanceModal');
    if (!modal) return;
    const src = sourceOf();
    const rows = [
      ['本机战绩库', src.local, '首页战绩、常用英雄与走势均来自本机 LCU 只读战绩，不含第三方推算值。'],
      ['对局实时数据', src.live, '选人/实时页玩家状态来自当前客户端会话，随本局变化，不跨局留存。'],
      ['OP.GG 数据', src.opgg + ' · 客户端数据版本 ' + esc(gameVersion() || '未加载'), '配装推荐面板只读 OP.GG 公开聚合数据；数据版本与样本量随条目展示。']
    ].map(([name, meta, desc]) =>
      '<div class="poro-p3-prov-row"><div class="poro-p3-prov-head"><b>' + esc(name) + '</b><span>' + esc(meta) + '</span></div>' +
      '<p>' + esc(desc) + '</p></div>').join('');
    const on = badgeEnabled();
    modal.innerHTML =
      '<div class="poro-p3-panel">' +
      '<div class="poro-p3-head"><b>数据口径与可信度</b><button type="button" class="poro-p3-close" data-p3-act="close" aria-label="关闭">×</button></div>' +
      '<p class="poro-p3-sub">每张结论都知道自己从哪来。Poro 不上传战绩、不读写游戏进程，仅通过本地客户端接口读取数据。</p>' +
      '<div class="poro-p3-prov-list">' + rows + '</div>' +
      '<div class="poro-p3-prov-foot">' +
      '<label class="poro-p3-switch"><input type="checkbox" data-p3-act="badge"' + (on ? ' checked' : '') + '> 结论卡角落显示口径角标</label>' +
      (window.PoroSkinAvatars
        ? '<label class="poro-p3-switch"><input type="checkbox" data-p3-act="skinavatars"' + (window.PoroSkinAvatars.enabled() ? ' checked' : '') + '> 常用英雄用经典原画（默认皮肤）</label>'
        : '') +
      '<button type="button" class="poro-p3-btn" data-p3-act="loadout">只读配装推荐</button>' +
      '</div></div>';
  }

  // ==========================================================================
  // ② 只读 OP.GG 配装推荐面板
  // ==========================================================================
  function championName(id) {
    try {
      const hit = (typeof champNumMap === 'object' && champNumMap) ? champNumMap[String(id)] : null;
      if (hit && hit.name) return hit.name;
    } catch (e) {}
    try {
      const a = window.PoroAssets && window.PoroAssets.lookup(String(id));
      if (a && a.cn) return a.cn;
    } catch (e) {}
    return '英雄 #' + id;
  }
  function itemName(id) {
    try {
      const it = (typeof allItems === 'object' && allItems) ? (allItems[String(id)] || allItems[id]) : null;
      if (it && it.name) return it.name;
    } catch (e) {}
    return '装备 #' + id;
  }
  function itemIconUrl(id) {
    return ddBase() + '/img/item/' + id + '.png';
  }
  function itemChip(id) {
    const wrap = document.createElement('span');
    wrap.className = 'poro-p3-item';
    const img = document.createElement('img');
    img.src = itemIconUrl(id);
    img.alt = '';
    img.loading = 'lazy';
    img.title = itemName(id);
    img.onerror = () => {
      // 网络不可达时降级为文字 chip，不留下坏图影响界面体检
      const txt = document.createElement('span');
      txt.className = 'poro-p3-item-txt';
      txt.textContent = itemName(id);
      if (img.parentNode) img.parentNode.replaceChild(txt, img);
    };
    wrap.appendChild(img);
    return wrap;
  }
  function itemRow(title, ids, rate) {
    if (!ids || !ids.length) return '';
    return '<div class="poro-p3-build-row"><div class="poro-p3-build-label">' + esc(title) +
      (rate ? '<span>' + esc(rate) + '</span>' : '') + '</div><div class="poro-p3-items" data-p3-items="' + esc(ids.join(',')) + '"></div></div>';
  }
  function fillItemRows(root) {
    $$('[data-p3-items]', root).forEach(box => {
      const ids = String(box.getAttribute('data-p3-items') || '').split(',').map(Number).filter(n => n > 0).slice(0, 8);
      box.innerHTML = '';
      ids.forEach(id => box.appendChild(itemChip(id)));
    });
  }
  function champAvatar(id) {
    const wrap = document.createElement('span');
    wrap.className = 'poro-p3-avatar';
    let entry = null;
    try { entry = window.PoroAssets && window.PoroAssets.lookup(String(id)); } catch (e) {}
    const src = (entry && entry.icon) || (ddBase() + '/img/champion/' + (entry ? entry.alias : '') + '.png');
    const img = document.createElement('img');
    img.alt = '';
    img.onerror = () => {
      const txt = document.createElement('span');
      txt.className = 'poro-p3-avatar-txt';
      txt.textContent = championName(id).slice(0, 2);
      if (img.parentNode) img.parentNode.replaceChild(txt, img);
    };
    img.src = src;
    wrap.appendChild(img);
    return wrap;
  }
  function pct(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? (n * 100).toFixed(1) + '%' : '';
  }

  function resolveChampion(q) {
    const raw = String(q || '').trim();
    if (!raw) return 0;
    if (/^\d+$/.test(raw)) return Number(raw);
    try {
      const hit = window.PoroAssets && window.PoroAssets.lookup(raw);
      if (hit && hit.id) return hit.id;
    } catch (e) {}
    try {
      const dict = typeof allChampions === 'object' && allChampions ? allChampions : {};
      const key = Object.keys(dict).find(k => String(dict[k] && (dict[k].title || dict[k].name) || '').toLowerCase() === raw.toLowerCase());
      if (key && Number(dict[key] && dict[key].key) > 0) return Number(dict[key].key);
    } catch (e) {}
    try {
      const numMap = typeof champNumMap === 'object' && champNumMap ? champNumMap : {};
      const tl = raw.toLowerCase();
      const hit = Object.keys(numMap).find(k => {
        const c = numMap[k] || {};
        return String(c.name || '').toLowerCase() === tl || String(c.title || '').toLowerCase() === tl || String(c.id || '').toLowerCase() === tl;
      });
      if (hit && Number(hit) > 0) return Number(hit);
    } catch (e) {}
    return 0;
  }

  async function guessChampion() {
    try {
      const sel = await window.lolAPI.lcuRequest('GET', '/lol-champ-select/v1/session/my-selection');
      if (sel && !sel.__error && Number(sel.championId) > 0) return Number(sel.championId);
    } catch (e) {}
    try {
      const sess = await window.lolAPI.lcuRequest('GET', '/lol-champ-select/v1/session');
      const me = sess && sess.myTeam && sess.myTeam.find(p => p && window._myPuuid && p.puuid === window._myPuuid);
      if (me && Number(me.championId) > 0) return Number(me.championId);
    } catch (e) {}
    return 0;
  }
  const POS_ALIAS = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', MID: 'mid', BOTTOM: 'adc', ADC: 'adc', UTILITY: 'support', SUPPORT: 'support' };
  async function guessModeAndPos() {
    let mode = 'ranked', pos = 'auto';
    try {
      if (window.lolAPI && window.lolAPI.lcuRequest) {
        const flow = await window.lolAPI.lcuRequest('GET', '/lol-gameflow/v1/session');
        const q = flow && flow.gameData && flow.gameData.queue;
        if (typeof opggModeForQueue === 'function' && q) {
          const m = opggModeForQueue(q.id, q.gameMode || (flow.map && flow.map.gameMode));
          if (m) mode = m;
        }
        if (mode === 'ranked') {
          const sess = await window.lolAPI.lcuRequest('GET', '/lol-champ-select/v1/session');
          const me = sess && sess.myTeam && sess.myTeam.find(p => p && window._myPuuid && p.puuid === window._myPuuid);
          const p = me && POS_ALIAS[String(me.assignedPosition || '').toUpperCase()];
          if (p) pos = p;
        }
      }
    } catch (e) {}
    return { mode, pos };
  }
  async function fetchBuild(mode, id, pos) {
    if (!window.lolAPI || typeof window.lolAPI.getOpggBuild !== 'function') return { __error: 'OP.GG 数据接口未就绪' };
    const realPos = mode === 'ranked' ? (pos === 'auto' ? '' : pos) : 'none';
    const key = mode + '|' + id + '|' + realPos;
    const hit = buildCache.get(key);
    if (hit && Date.now() - hit.t < CACHE_MS) return hit.data;
    try {
      const data = await window.lolAPI.getOpggBuild(mode, id, realPos);
      if (data && !data.__error) {
        if (data.version) window.__poroP3OpggVer = data.version;
        buildCache.set(key, { t: Date.now(), data });
      }
      return data;
    } catch (e) { return { __error: e && e.message ? e.message : '数据源不可达' }; }
  }

  function closeLoadoutView() {
    const el = $('#poroLoadoutModal');
    if (el) el.hidden = true;
  }

  function openLoadoutView(championHint) {
    let modal = $('#poroLoadoutModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'poroLoadoutModal';
      modal.className = 'poro-p3-modal';
      document.body.appendChild(modal);
      modal.addEventListener('click', e => {
        if (e.target === modal) { closeLoadoutView(); return; }
        const btn = e.target.closest('[data-p3-act]');
        if (btn) {
          const act = btn.getAttribute('data-p3-act');
          if (act === 'close') closeLoadoutView();
          else if (act === 'query') doQuery();
          else if (act === 'tools') { closeLoadoutView(); if (typeof window.poroNavigateTo === 'function') window.poroNavigateTo('tools', 'opggLoadout_runes'); }
        }
      });
      modal.addEventListener('keydown', e => {
        if (e.key === 'Escape') { closeLoadoutView(); e.stopPropagation(); }
        if (e.key === 'Enter' && e.target && e.target.id === 'poroP3ChampInput') doQuery();
      });
    }
    const hint = championHint ? resolveChampion(championHint) : 0;
    renderLoadoutShell();
    const input = $('#poroP3ChampInput', modal);
    if (input) input.value = hint ? championName(hint) : '';
    modal.hidden = false;
    if (hint) doQuery();
    else Promise.all([guessChampion(), guessModeAndPos()]).then(([id, g]) => {
      const inp = $('#poroP3ChampInput'), m = $('#poroP3ModeSel'), p = $('#poroP3PosSel');
      if (m) m.value = g.mode;
      if (p) p.value = g.pos;
      if (m && p) { p.disabled = m.value !== 'ranked'; }
      if (inp && !inp.value.trim() && id) {
        inp.value = championName(id);
        inp.placeholder = '例如：' + championName(id) + ' / ' + id;
      }
    });
  }

  function renderLoadoutShell() {
    const modal = $('#poroLoadoutModal');
    if (!modal) return;
    const modeSelVal = ($('#poroP3ModeSel', modal) || {}).value || 'ranked';
    const posSelVal = ($('#poroP3PosSel', modal) || {}).value || 'auto';
    const inputVal = ($('#poroP3ChampInput', modal) || {}).value || '';
    const modeOpts = Object.keys(MODE_LABELS).map(k => '<option value="' + k + '"' + (k === modeSelVal ? ' selected' : '') + '>' + MODE_LABELS[k] + '</option>').join('');
    const posOpts = Object.keys(POS_LABELS).map(k => '<option value="' + k + '"' + (k === posSelVal ? ' selected' : '') + '>' + POS_LABELS[k] + '</option>').join('');
    const body = $('#poroP3LoadoutBody', modal);
    const oldHtml = body ? body.innerHTML : '';
    modal.innerHTML =
      '<div class="poro-p3-panel poro-p3-loadout-panel">' +
      '<div class="poro-p3-head"><b>配装推荐 · 只读预览</b><button type="button" class="poro-p3-close" data-p3-act="close" aria-label="关闭">×</button></div>' +
      '<p class="poro-p3-sub">只读展示 OP.GG 聚合数据，<b>不写入符文页、召唤师技能或装备方案</b>；不影响热键、支付与下单。</p>' +
      '<div class="poro-p3-form">' +
      '<input id="poroP3ChampInput" type="text" placeholder="输入英雄中文名 / 英文名 / ID" value="' + esc(inputVal) + '" autocomplete="off">' +
      '<select id="poroP3ModeSel" aria-label="模式">' + modeOpts + '</select>' +
      '<select id="poroP3PosSel" aria-label="分路">' + posOpts + '</select>' +
      '<button type="button" class="poro-p3-btn poro-p3-btn-primary" data-p3-act="query">查询配装</button>' +
      '</div>' +
      '<div id="poroP3LoadoutBody" class="poro-p3-loadout-body">' + oldHtml + '</div>' +
      '<div class="poro-p3-loadout-foot"><span>数据源 · OP.GG' + (opggVersion() ? ' · v' + esc(opggVersion()) : '') + '</span>' +
      '<button type="button" class="poro-p3-btn" data-p3-act="tools">前往自动符文设置</button></div>' +
      '</div>';
    const posSel = $('#poroP3PosSel', modal);
    const modeSel = $('#poroP3ModeSel', modal);
    if (posSel && modeSel) {
      const sync = () => { posSel.disabled = modeSel.value !== 'ranked'; };
      modeSel.onchange = sync;
      sync();
    }
    const body2 = $('#poroP3LoadoutBody', modal);
    if (body2) fillItemRows(body2);
  }

  async function doQuery() {
    const modal = $('#poroLoadoutModal');
    const body = $('#poroP3LoadoutBody');
    if (!modal || !body) return;
    const q = ($('#poroP3ChampInput', modal) || {}).value || '';
    const mode = ($('#poroP3ModeSel', modal) || {}).value || 'ranked';
    const pos = ($('#poroP3PosSel', modal) || {}).value || 'auto';
    const id = resolveChampion(q);
    if (!id) {
      body.innerHTML = '<div class="poro-p3-empty">请输入有效英雄名或数字 ID（例如：悠米、Sona 或 350）。</div>';
      return;
    }
    body.innerHTML = '<div class="poro-p3-empty">正在读取 OP.GG 配装数据…</div>';
    const data = await fetchBuild(mode, id, pos);
    if (!data || data.__error) {
      body.innerHTML = '<div class="poro-p3-empty">OP.GG 暂无该英雄/分路数据或数据源不可达（' + esc((data && data.__error) || '无数据') + '）。<br>仅影响只读预览，不影响 Poro 其他功能。</div>';
      return;
    }
    renderBuild(data, mode, pos, id);
  }

  function renderBuild(data, mode, pos, id) {
    const body = $('#poroP3LoadoutBody');
    if (!body) return;
    const name = championName(data.championId || id);
    const modeText = MODE_LABELS[data.mode || mode] || MODE_LABELS[mode] || '';
    const posText = POS_LABELS[data.position || pos] || POS_LABELS[pos] || '';
    const samples = Math.max(Number(data.runes && data.runes.games) || 0, Number(data.skills && data.skills.games) || 0);
    const ver = data.version || opggVersion() || gameVersion();
    const prov = 'OP.GG · ' + modeText + (posText && posText !== '自动' && posText !== '不分路' ? ' · ' + posText : '') +
      (ver ? ' · v' + esc(ver) : '') + (samples ? ' · 样本 ' + samples.toLocaleString() + ' 场' : '') +
      (data.buildMode === 'aram' && data.mode === 'aram_mayhem' ? ' · 大乱斗口径（海斗暂无专属配装）' : '');

    const blocks = Array.isArray(data.itemBlocks) ? data.itemBlocks : [];
    const starter = blocks.find(b => b.title === '出门装');
    const boots = blocks.find(b => b.title === '鞋子');
    const cores = blocks.filter(b => /^核心出装/.test(b.title || ''));
    const prism = blocks.find(b => b.title === '棱彩装备');
    const late = blocks.find(b => b.title === '后期可选');
    let buildHtml = '';
    if (cores.length) {
      buildHtml += cores.slice(0, 2).map(b => {
        const rate = String(b.title || '').match(/\(([^)]+)\)/);
        return itemRow(b.title, b.items, rate ? rate[1] : '');
      }).join('');
    } else {
      // 兼容其他结构: 无 core 分组时把前两个分组当主要出装
      buildHtml += blocks.slice(0, 2).map(b => itemRow(b.title, b.items, '')).join('');
    }
    buildHtml += itemRow('出门装', starter && starter.items) + itemRow('鞋子', boots && boots.items);
    buildHtml += itemRow('棱彩装备', prism && prism.items) + itemRow('后期可选', late && late.items);
    if (!buildHtml) buildHtml = '<div class="poro-p3-empty">暂无出装数据</div>';

    let runeHtml = '<div class="poro-p3-empty">暂无符文数据</div>';
    if (data.runes) {
      const r = data.runes;
      const style = STYLE_NAMES[r.primaryStyleId] ? STYLE_NAMES[r.primaryStyleId] + ' / ' + (STYLE_NAMES[r.subStyleId] || r.subStyleId) : r.primaryStyleId + ' / ' + r.subStyleId;
      runeHtml = '<div class="poro-p3-kv"><span>符文系</span><b>' + esc(style) + '</b></div>' +
        '<div class="poro-p3-kv"><span>选择率 / 样本</span><b>' + esc(pct(r.pickRate) || '—') + (r.games ? ' · ' + r.games.toLocaleString() + ' 场' : '') + '</b></div>' +
        '<div class="poro-p3-kv"><span>符文 ID</span><b class="poro-p3-mono">' + esc((r.perkIds || []).join(' · ')) + '</b></div>';
    }
    let spellHtml = '<div class="poro-p3-empty">暂无技能数据</div>';
    if (data.spells && data.spells.ids) {
      spellHtml = '<div class="poro-p3-kv"><span>召唤师技能</span><b>' +
        data.spells.ids.map(x => esc(SPELL_NAMES[x] || ('#' + x))).join(' + ') + '</b></div>' +
        (pct(data.spells.pickRate) ? '<div class="poro-p3-kv"><span>选择率</span><b>' + esc(pct(data.spells.pickRate)) + '</b></div>' : '');
    }
    let skillHtml = '<div class="poro-p3-empty">暂无加点数据</div>';
    if (data.skills) {
      skillHtml = '<div class="poro-p3-kv"><span>主升顺序</span><b class="poro-p3-mono">' + esc(data.skills.primary || '—') + '</b></div>' +
        (data.skills.order && data.skills.order.length
          ? '<div class="poro-p3-kv"><span>前 9 级</span><b class="poro-p3-mono">' + esc(data.skills.order.slice(0, 9).join('›')) + '</b></div>' : '') +
        (pct(data.skills.pickRate) ? '<div class="poro-p3-kv"><span>选择率</span><b>' + esc(pct(data.skills.pickRate)) + '</b></div>' : '');
    }

    const head = document.createElement('div');
    head.className = 'poro-p3-build-head';
    head.appendChild(champAvatar(data.championId || id));
    const meta = document.createElement('div');
    meta.className = 'poro-p3-build-meta';
    const title = document.createElement('b');
    title.textContent = name + ' · ' + modeText + (posText && posText !== '自动' && posText !== '不分路' ? ' · ' + posText : '');
    const provEl = document.createElement('span');
    provEl.className = 'poro-p3-prov-line';
    provEl.textContent = prov;
    meta.appendChild(title);
    meta.appendChild(provEl);
    head.appendChild(meta);

    body.innerHTML =
      '<div class="poro-p3-build-grid">' +
      '<div class="poro-p3-build-main"><div class="poro-p3-sec-title">推荐出装</div>' + buildHtml + '</div>' +
      '<div class="poro-p3-build-side">' +
      '<div class="poro-p3-sec-title">符文</div>' + runeHtml +
      '<div class="poro-p3-sec-title">召唤师技能</div>' + spellHtml +
      '<div class="poro-p3-sec-title">技能加点</div>' + skillHtml +
      '</div></div>';
    const headHost = body.insertBefore(head, body.firstChild);
    fillItemRows(headHost.parentNode);
    const foot = $('#poroP3LoadoutBody .poro-p3-prov-line');
    if (foot) foot.title = '口径：' + prov + ' · 只读预览，不写入客户端';
  }

  // ==========================================================================
  // 入口注入：浮窗指挥台 / 诊断中心 / 命令面板
  // ==========================================================================
  function injectLoadoutEntries() {
    const hubFoot = $('#poroOverlayHub .poro-res-foot');
    if (hubFoot && !$('#poroP3HubLoadout')) {
      const btn = document.createElement('button');
      btn.id = 'poroP3HubLoadout';
      btn.type = 'button';
      btn.className = 'poro-res-btn';
      btn.textContent = '配装推荐（只读）';
      btn.onclick = () => openLoadoutView();
      hubFoot.insertBefore(btn, hubFoot.firstChild);
    }
    const diag = $('#diagnosticsOutput');
    if (diag && !$('#poroP3DiagLoadout')) {
      const btn = document.createElement('button');
      btn.id = 'poroP3DiagLoadout';
      btn.type = 'button';
      btn.className = 'btn-secondary';
      btn.textContent = '配装推荐（只读）';
      btn.onclick = () => openLoadoutView();
      const auditBtn = $('[onclick*="poroRunUiAudit"]', diag.parentNode) || $('#poroUiAuditCard');
      if (auditBtn && auditBtn.parentNode) auditBtn.parentNode.insertBefore(btn, auditBtn.nextSibling);
      else diag.parentNode.appendChild(btn);
    }
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if ($('#poroProvenanceModal') && !$('#poroProvenanceModal').hidden) { closeProvenanceModal(); e.stopPropagation(); }
      else if ($('#poroLoadoutModal') && !$('#poroLoadoutModal').hidden) { closeLoadoutView(); e.stopPropagation(); }
    }
  });

  window.poroOpenProvenance = openProvenanceModal;
  window.poroSetSourceBadge = setBadgeEnabled;
  window.poroOpenLoadoutView = openLoadoutView;
  window.poroP3State = { badgeEnabled, cacheSize: () => buildCache.size };

  function wrapOverlayHub() {
    if (typeof window.poroOpenOverlayHub !== 'function' || window.poroOpenOverlayHub.__p3Wrapped) return;
    const orig = window.poroOpenOverlayHub;
    const wrapped = function () {
      const r = orig.apply(this, arguments);
      injectLoadoutEntries();
      return r;
    };
    wrapped.__p3Wrapped = true;
    window.poroOpenOverlayHub = wrapped;
  }

  function init() {
    injectProvenanceChip();
    updateProvenanceChip();
    syncSourceBadges();
    injectLoadoutEntries();
    wrapOverlayHub();
    try {
      const mo = new MutationObserver(() => {
        if ($('#poroOverlayHub')) injectLoadoutEntries();
      });
      mo.observe(document.body, { childList: true });
    } catch (e) {}
  }
  setTimeout(() => { try { init(); } catch (e) { log('init failed: ' + e.message); } }, 420);
  setInterval(() => {
    try { injectProvenanceChip(); updateProvenanceChip(); syncSourceBadges(); injectLoadoutEntries(); } catch (e) {}
  }, 1600);
})();
