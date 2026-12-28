'use strict';
// 首页第三批增量层（挑战称号墙 / 赛后 LP 提示 / 界面密度缩放 / 折叠摘要英雄头像同步）：
//   ① 挑战称号墙：只读 /lol-challenges/v2/titles/local-player 与 summary-player-data，
//      在首页 Hero 与折叠摘要里给入口，点开弹层按来源/等级/关键词浏览全部称号。
//   ② 赛后 LP 提示：只读 /lol-ranked/v1/current-ranked-stats 与
//      current-lp-change-notification（204 视作无变更），比对排位快照得出本局 LP 变动并弹提示。
//   ③ 界面密度缩放：紧凑 / 标准 / 宽松，写 body[data-poro-density]，存 localStorage；
//      首页折叠条与 Ctrl+K 命令面板均可切换。
// 全部是增量 DOM + CSS 变量，不改动 home.js 数据逻辑、事件绑定、热键、支付与下单。
(function () {
  const PANEL = 'playerPanel';
  const CHALLENGE_KEY = 'poroChallengeTitlesV1';
  const LP_SNAP_KEY = 'poroLpSnapshotV1';
  const LP_LAST_KEY = 'poroLpLastV1';
  const CHALLENGE_TTL = 30 * 60 * 1000;
  const LP_INTERVAL = 20000;
  const CHALLENGE_INTERVAL = 30 * 60 * 1000;

  const DENSITIES = window.poroUiDensity.labels;
  const LEVELS = ['NONE', 'IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
  const LEVEL_CN = {
    NONE: '称号', IRON: '黑铁', BRONZE: '青铜', SILVER: '白银', GOLD: '黄金',
    PLATINUM: '铂金', DIAMOND: '钻石', MASTER: '大师', GRANDMASTER: '宗师', CHALLENGER: '王者'
  };
  const TYPE_CN = {
    CHALLENGE: '挑战', CHAMPION_MASTERY: '英雄成就', EVENT: '活动', DEFAULT: '默认'
  };
  const QUEUE_CN = {
    RANKED_SOLO_5x5: '单双排', RANKED_FLEX_SR: '灵活组排'
  };
  const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
  const DIV_IDX = { IV: 0, III: 1, II: 2, I: 3 };

  function $(s, root) { return (root || document).querySelector(s); }
  function $$(s, root) { return Array.from((root || document).querySelectorAll(s)); }
  function readJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? fallback : v; }
    catch (e) { return fallback; }
  }
  function saveJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
  function lcuGet(path) {
    try {
      const api = window.lolAPI;
      if (!api || typeof api.lcuRequest !== 'function') return Promise.resolve(null);
      return api.lcuRequest('GET', path).catch(() => null);
    } catch (e) { return Promise.resolve(null); }
  }
  function okData(r) { return r && typeof r === 'object' && !r.__error ? r : null; }
  function log(msg) { try { if (window.lolAPI && lolAPI.debugLog) lolAPI.debugLog('[HOME-BATCH3] ' + msg); } catch (e) {} }

  // ==========================================================================
  // ③ 界面密度缩放
  // ==========================================================================
  function applyDensityDom() {
    const density = window.poroGetUiDensity();
    $$('.b3-den-btn').forEach(el => {
      if (el.dataset.den === density) return;
      el.dataset.den = density;
      el.textContent = DENSITIES[density];
      el.title = '界面密度 · ' + DENSITIES[density] + '，点击选择密度';
      el.setAttribute('aria-label', el.title);
    });
  }
  window.addEventListener('poro:density-change', ({ detail }) => {
    applyDensityDom();
    showDensityTip(detail);
  });
  window.poroShowLpToast = showLpToast;
  window.poroLpTick = lpTick;

  let densityTipTimer = null;
  function showDensityTip({ value, dirty, silent }) {
    const tip = $('#b3DensityTip');
    if (!tip) return;
    clearTimeout(densityTipTimer);
    const retry = $('button', tip);
    const wasPending = !retry.hidden;
    retry.hidden = !dirty;
    tip.classList.toggle('is-show', dirty || !silent);
    if (silent && !dirty) return;
    $('span', tip).textContent = '界面密度 · ' + DENSITIES[value] +
      (dirty ? ' 仅本次有效，可重试保存' : wasPending ? ' 已保存' : '');
    if (!dirty) densityTipTimer = setTimeout(() => tip.classList.remove('is-show'), 1600);
  }

  function ensureDensityUI() {
    const panel = document.getElementById(PANEL);
    if (!panel) return;
    const head = $('.hr-acc-head', panel);
    if (head && !$('.b3-den-btn', head)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'b3-den-btn';
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.setAttribute('aria-controls', 'b3DensityPop');
      btn.setAttribute('aria-expanded', 'false');
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleDensityPop(btn);
      });
      head.appendChild(btn);
    }
    if (!$('#b3DensityPop')) {
      const pop = document.createElement('div');
      pop.id = 'b3DensityPop';
      pop.className = 'b3-den-pop';
      pop.hidden = true;
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', '界面密度');
      pop.innerHTML = '<div class="b3-den-pop-title">界面密度<small>全局生效 · 本机记忆</small></div>'
        + '<div class="b3-den-opts" role="group" aria-label="界面密度"></div>'
        + '<div class="b3-den-pop-tip">紧凑显示更多内容，宽松增加间距。</div>';
      window.poroUiDensity.bindChoices($('.b3-den-opts', pop), 'b3-den-opt', () => {
        densityAnchor?.focus({ preventScroll: true });
        closeDensityPop();
      });
      document.body.appendChild(pop);
    }
    if (!$('#b3DensityTip')) {
      const tip = document.createElement('div');
      tip.id = 'b3DensityTip';
      tip.className = 'b3-den-tip';
      tip.innerHTML = '<span role="status"></span><button type="button" hidden>重试保存</button>';
      $('button', tip).addEventListener('click', window.poroUiDensity.retry);
      document.body.appendChild(tip);
      if (window.poroDensityDirty()) showDensityTip({ value: window.poroGetUiDensity(), dirty: true });
    }
    applyDensityDom();
  }
  let densityAnchor = null;
  function toggleDensityPop(anchor) {
    const pop = $('#b3DensityPop');
    if (!pop) return;
    if (!pop.hidden && densityAnchor === anchor) { closeDensityPop(); return; }
    densityAnchor = anchor;
    const r = anchor.getBoundingClientRect();
    pop.hidden = false;
    const w = pop.offsetWidth || 216;
    pop.style.top = Math.min(window.innerHeight - pop.offsetHeight - 12, r.bottom + 8) + 'px';
    pop.style.left = Math.max(12, Math.min(window.innerWidth - w - 12, r.right - w)) + 'px';
    anchor.setAttribute('aria-expanded', 'true');
    applyDensityDom();
    $('.b3-den-opt[aria-pressed=true]', pop)?.focus({ preventScroll: true });
  }
  function closeDensityPop() {
    const pop = $('#b3DensityPop');
    if (pop) pop.hidden = true;
    if (densityAnchor) densityAnchor.setAttribute('aria-expanded', 'false');
    densityAnchor = null;
  }
  document.addEventListener('click', (e) => {
    const pop = $('#b3DensityPop');
    if (!pop || pop.hidden) return;
    if (pop.contains(e.target) || e.target.closest('.b3-den-btn')) return;
    closeDensityPop();
  });
  window.addEventListener('resize', closeDensityPop);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !densityAnchor) return;
    const anchor = densityAnchor;
    closeDensityPop();
    anchor.focus({ preventScroll: true });
  });

  applyDensityDom();

  // ==========================================================================
  // ① 挑战称号墙
  // ==========================================================================
  let challengeCache = readJSON(CHALLENGE_KEY, null);
  let challengeLoading = null;
  let titleState = { q: '', type: 'all', level: 'all', limit: 48, selected: null };

  function levelRank(lv) { const i = LEVELS.indexOf(lv || 'NONE'); return i < 0 ? 0 : i; }
  function levelCn(lv) { return LEVEL_CN[lv || 'NONE'] || '称号'; }
  function typeCn(t) { return TYPE_CN[t] || '称号'; }
  function fmtDate(d) {
    const m = String(d || '').match(/^(\d{4})(\d{2})(\d{2})/);
    return m ? (m[1] + '.' + m[2] + '.' + m[3]) : '';
  }
  function fmtNum(n) { return num(n).toLocaleString('zh-CN'); }

  function normTitles(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.map((x, i) => {
      const cd = x && x.challengeTitleData;
      const lv = (cd && cd.level) || 'NONE';
      return {
        id: (x && x.contentId) || ('t' + i),
        name: (x && x.name) || '',
        level: LEVELS.includes(lv) ? lv : 'NONE',
        type: (x && x.titleAcquisitionType) || 'DEFAULT',
        challengeName: (cd && cd.challengeName) || (x && x.titleAcquisitionName) || '',
        desc: (cd && cd.challengeDescription) || (x && x.titleRequirementDescription) || '',
        permanent: !!(x && x.isPermanentTitle),
        date: fmtDate(x && x.purchaseDate)
      };
    }).filter(t => t.name).sort((a, b) => (levelRank(b.level) - levelRank(a.level)) || (b.date > a.date ? 1 : -1));
  }

  async function loadChallenge(force) {
    if (challengeCache && !force && Date.now() - (challengeCache.t || 0) < CHALLENGE_TTL) return challengeCache;
    if (challengeLoading) return challengeLoading;
    challengeLoading = (async () => {
      const [titlesRaw, summaryRaw] = await Promise.all([
        lcuGet('/lol-challenges/v2/titles/local-player'),
        lcuGet('/lol-challenges/v1/summary-player-data/local-player')
      ]);
      const titles = normTitles(okData(titlesRaw));
      const summary = okData(summaryRaw);
      if (!titles.length) return challengeCache || null;
      challengeCache = {
        t: Date.now(),
        titles,
        summary: summary ? {
          level: summary.overallChallengeLevel || 'NONE',
          score: num(summary.totalChallengeScore),
          next: num(summary.pointsUntilNextRank),
          percentile: num(summary.positionPercentile),
          categories: Array.isArray(summary.categoryProgress) ? summary.categoryProgress : []
        } : null
      };
      saveJSON(CHALLENGE_KEY, challengeCache);
      renderChallengeEntries();
      if ($('#b3TitleModal') && !$('#b3TitleModal').hidden) renderTitleModal();
      return challengeCache;
    })().catch(e => { log('challenge load failed: ' + (e && e.message)); return challengeCache || null; })
      .finally(() => { challengeLoading = null; });
    return challengeLoading;
  }
  window.poroOpenTitles = () => openTitleModal();

  function ensureChallengeEntries() {
    const panel = document.getElementById(PANEL);
    if (!panel) return;
    const heroInfo = $('.hr-hero .home-info', panel);
    if (heroInfo && !$('.b3-title-entry', heroInfo)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'b3-title-entry';
      btn.addEventListener('click', () => openTitleModal());
      heroInfo.appendChild(btn);
    }
    const accBody = $('.hr-acc-body', panel);
    if (accBody && !$('.b3-title-strip', accBody)) {
      const strip = document.createElement('section');
      strip.className = 'b3-title-strip';
      strip.innerHTML = '<div class="b3-title-strip-head"><b>挑战称号</b><span class="b3-title-strip-meta"></span>'
        + '<button type="button" class="b3-title-strip-more">查看称号墙</button></div>'
        + '<div class="b3-title-strip-row"></div>';
      $('.b3-title-strip-more', strip).addEventListener('click', () => openTitleModal());
      accBody.appendChild(strip);
    }
    renderChallengeEntries();
  }

  function renderChallengeEntries() {
    const data = challengeCache;
    const entry = $('.b3-title-entry');
    const strip = $('.b3-title-strip');
    if (!data || !data.titles.length) {
      if (entry && !entry.hidden) entry.hidden = true;
      if (strip && !strip.hidden) strip.hidden = true;
      return;
    }
    const s = data.summary || {};
    const lv = s.level && s.level !== 'NONE' ? s.level : (data.titles[0] ? data.titles[0].level : 'NONE');
    if (entry) {
      // 内容不变时不重写 innerHTML：否则自身 MutationObserver 会每帧回收再重挂, 按钮持续闪烁
      const html = '<span class="b3-gem b3-lv-' + esc(lv.toLowerCase()) + '">◆</span>'
        + '<b>' + esc(levelCn(lv)) + '</b><span>' + data.titles.length + ' 个称号</span>';
      if (entry.dataset.rendered !== html) {
        entry.innerHTML = html;
        entry.dataset.rendered = html;
      }
      entry.hidden = false;
      const title = s.score ? ('挑战等级 ' + levelCn(lv) + ' · ' + fmtNum(s.score) + ' 分 · 点击查看称号墙') : '点击查看挑战称号墙';
      if (entry.title !== title) entry.title = title;
    }
    if (strip) {
      strip.hidden = false;
      const meta = $('.b3-title-strip-meta', strip);
      const metaText = (s.score ? (levelCn(lv) + ' · ' + fmtNum(s.score) + ' 分') : (data.titles.length + ' 个已解锁'));
      if (meta && meta.textContent !== metaText) meta.textContent = metaText;
      const row = $('.b3-title-strip-row', strip);
      const top = data.titles.slice(0, 6);
      const rowHtml = top.map(t =>
        '<button type="button" class="b3-mini-title" data-id="' + esc(t.id) + '" title="' + esc(t.desc || t.challengeName || t.name) + '">'
        + '<span class="b3-gem b3-lv-' + esc(t.level.toLowerCase()) + '">◆</span>'
        + '<span class="b3-mini-title-name">' + esc(t.name) + '</span></button>'
      ).join('');
      if (row && row.dataset.rendered !== rowHtml) {
        row.innerHTML = rowHtml;
        row.dataset.rendered = rowHtml;
        $$('.b3-mini-title', row).forEach(b => b.addEventListener('click', () => openTitleModal(b.dataset.id)));
      }
    }
  }

  function ensureTitleModal() {
    if ($('#b3TitleModal')) return;
    const modal = document.createElement('div');
    modal.id = 'b3TitleModal';
    modal.className = 'b3-title-modal';
    modal.hidden = true;
    modal.innerHTML =
      '<div class="b3-title-box" role="dialog" aria-modal="true" aria-label="挑战称号墙">'
        + '<div class="b3-title-head">'
          + '<div><b>挑战称号墙</b><small class="b3-title-head-sub"></small></div>'
          + '<button type="button" class="b3-title-close" aria-label="关闭">×</button>'
        + '</div>'
        + '<div class="b3-title-overview"></div>'
        + '<div class="b3-title-toolbar">'
          + '<input type="text" class="b3-title-search" placeholder="搜索称号 / 挑战名称…" aria-label="搜索称号">'
          + '<div class="b3-title-tabs">'
            + '<button type="button" data-type="all" class="is-active">全部</button>'
            + '<button type="button" data-type="CHALLENGE">挑战</button>'
            + '<button type="button" data-type="CHAMPION_MASTERY">英雄成就</button>'
            + '<button type="button" data-type="EVENT">活动</button>'
          + '</div>'
          + '<select class="b3-title-level" aria-label="按等级筛选"><option value="all">全部等级</option>'
            + LEVELS.filter(l => l !== 'NONE').map(l => '<option value="' + l + '">' + LEVEL_CN[l] + '</option>').join('')
          + '</select>'
        + '</div>'
        + '<div class="b3-title-grid"></div>'
        + '<div class="b3-title-foot"><span class="b3-title-count"></span><button type="button" class="b3-title-more">显示更多</button></div>'
        + '<div class="b3-title-detail" hidden></div>'
      + '</div>';
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('.b3-title-close')) closeTitleModal(); });
    $('.b3-title-search', modal).addEventListener('input', (e) => {
      titleState.q = e.target.value.trim().toLowerCase(); titleState.limit = 48; renderTitleModal();
    });
    $$('.b3-title-tabs button', modal).forEach(b => b.addEventListener('click', () => {
      titleState.type = b.dataset.type; titleState.limit = 48;
      $$('.b3-title-tabs button', modal).forEach(x => x.classList.toggle('is-active', x === b));
      renderTitleModal();
    }));
    $('.b3-title-level', modal).addEventListener('change', (e) => {
      titleState.level = e.target.value; titleState.limit = 48; renderTitleModal();
    });
    $('.b3-title-more', modal).addEventListener('click', () => { titleState.limit += 48; renderTitleModal(); });
  }
  function openTitleModal(selectedId) {
    ensureTitleModal();
    const modal = $('#b3TitleModal');
    modal.hidden = false;
    if (selectedId) titleState.selected = selectedId;
    titleState.limit = Math.max(48, titleState.limit);
    renderTitleModal();
    loadChallenge(true);
  }
  function closeTitleModal() {
    const modal = $('#b3TitleModal');
    if (modal) modal.hidden = true;
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('#b3TitleModal') && !$('#b3TitleModal').hidden) {
      e.stopPropagation(); closeTitleModal();
    }
  });

  function renderTitleModal() {
    const data = challengeCache;
    const modal = $('#b3TitleModal');
    if (!data || !modal) return;
    const s = data.summary || {};
    const lv = s.level && s.level !== 'NONE' ? s.level : 'NONE';
    $('.b3-title-head-sub', modal).textContent = '已解锁 ' + data.titles.length + ' 个称号';
    const cats = (s.categories || []).slice(0, 5);
    $('.b3-title-overview', modal).innerHTML =
      '<div class="b3-ov-main"><span class="b3-gem b3-lv-' + esc(lv.toLowerCase()) + '">◆</span>'
        + '<div><b>' + esc(levelCn(lv)) + '</b><small>挑战等级</small></div></div>'
      + '<div class="b3-ov-stat"><b>' + fmtNum(s.score) + '</b><small>挑战总分</small></div>'
      + '<div class="b3-ov-stat"><b>' + (s.percentile ? ('前 ' + s.percentile + '%') : '--') + '</b><small>全服排名</small></div>'
      + '<div class="b3-ov-stat"><b>' + (s.next ? fmtNum(s.next) : '--') + '</b><small>距下一档</small></div>'
      + (cats.length ? '<div class="b3-ov-cats">' + cats.map(c =>
          '<span><em>' + esc(catCn(c.category)) + '</em> ' + esc(levelCn(c.level)) + ' · ' + fmtNum(c.current) + '</span>'
        ).join('') + '</div>' : '');

    const q = titleState.q, type = titleState.type, lvFilter = titleState.level;
    const hits = data.titles.filter(t => {
      if (type !== 'all' && t.type !== type) return false;
      if (lvFilter !== 'all' && t.level !== lvFilter) return false;
      if (q && !(t.name + ' ' + t.challengeName + ' ' + t.desc).toLowerCase().includes(q)) return false;
      return true;
    });
    const visible = hits.slice(0, titleState.limit);
    $('.b3-title-grid', modal).innerHTML = visible.length ? visible.map(t =>
      '<button type="button" class="b3-title-card' + (titleState.selected === t.id ? ' is-selected' : '') + '" data-id="' + esc(t.id) + '">'
        + '<span class="b3-gem b3-lv-' + esc(t.level.toLowerCase()) + '">◆</span>'
        + '<span class="b3-title-card-n"><b>' + esc(t.name) + '</b>'
          + '<small>' + esc(t.challengeName || typeCn(t.type)) + '</small></span>'
        + '<span class="b3-title-card-m">' + esc(levelCn(t.level)) + (t.permanent ? ' · 永久' : '') + '</span>'
        + (t.date ? '<span class="b3-title-card-d">' + esc(t.date) + '</span>' : '')
      + '</button>'
    ).join('') : '<div class="b3-title-empty">没有符合条件的称号</div>';
    $$('.b3-title-card', modal).forEach(b => b.addEventListener('click', () => {
      titleState.selected = b.dataset.id;
      const t = data.titles.find(x => x.id === b.dataset.id);
      const det = $('.b3-title-detail', modal);
      if (t) {
        det.hidden = false;
        det.innerHTML = '<b>' + esc(t.name) + '</b> <span class="b3-gem b3-lv-' + esc(t.level.toLowerCase()) + '">◆</span> '
          + esc(levelCn(t.level)) + ' · ' + esc(typeCn(t.type))
          + (t.date ? ' · 获得于 ' + esc(t.date) : '')
          + (t.desc ? '<div class="b3-title-detail-desc">' + esc(t.desc) + '</div>' : '');
      }
      $$('.b3-title-card', modal).forEach(x => x.classList.toggle('is-selected', x === b));
    }));
    $('.b3-title-count', modal).textContent = '显示 ' + visible.length + ' / ' + hits.length + ' 个';
    const more = $('.b3-title-more', modal);
    more.hidden = visible.length >= hits.length;
    more.textContent = '显示更多（剩余 ' + Math.max(0, hits.length - visible.length) + '）';
  }
  function catCn(c) {
    return ({ COLLECTION: '收藏', TEAMWORK: '团队协作', EXPERTISE: '专精', VETERANCY: '资历', IMAGINATION: '创意' })[c] || c;
  }

  // ==========================================================================
  // ② 赛后 LP 提示
  // ==========================================================================
  let lastLpReason = '';
  function rankAbs(q) {
    const ti = TIERS.indexOf(q.tier);
    if (ti < 0) return null;
    const lp = num(q.leaguePoints);
    if (!(q.division in DIV_IDX)) return ti * 500 + lp;
    return ti * 500 + DIV_IDX[q.division] * 100 + lp;
  }
  function pickQueue(q) {
    return { tier: q.tier, division: q.division, leaguePoints: num(q.leaguePoints), wins: num(q.wins), losses: num(q.losses), queueType: q.queueType };
  }
  function rankLabel(q) {
    if (!q) return '';
    const tier = ({ IRON: '黑铁', BRONZE: '青铜', SILVER: '白银', GOLD: '黄金', PLATINUM: '铂金', EMERALD: '翡翠', DIAMOND: '钻石', MASTER: '大师', GRANDMASTER: '宗师', CHALLENGER: '王者' })[q.tier] || q.tier || '';
    const div = q.division && q.division !== 'NA' ? ' ' + q.division : '';
    return tier + div + ' ' + q.leaguePoints + ' LP';
  }
  async function officialLpDelta() {
    const r = okData(await lcuGet('/lol-ranked/v1/current-lp-change-notification'));
    if (!r || typeof r !== 'object') return null;
    const delta = ['lpChange', 'lpDelta', 'leaguePointsDelta', 'delta', 'change', 'amount', 'lp']
      .map(k => num(r[k])).find(v => v !== 0) || 0;
    if (!delta) return null;
    return { delta, queueType: r.queueType || r.queue || '' };
  }
  async function lpTick() {
    const r = okData(await lcuGet('/lol-ranked/v1/current-ranked-stats'));
    if (!r || !Array.isArray(r.queues)) return;
    const cur = {};
    r.queues.forEach(q => { if (q && q.tier && QUEUE_CN[q.queueType]) cur[q.queueType] = pickQueue(q); });
    if (!Object.keys(cur).length) return;
    const now = Date.now();
    const snap = readJSON(LP_SNAP_KEY, null);
    if (snap && snap.queues && now - (snap.t || 0) < 12 * 3600 * 1000) {
      for (const qt of Object.keys(cur)) {
        const a = snap.queues[qt], b = cur[qt];
        if (!a || !b) continue;
        const games = (b.wins + b.losses) - (a.wins + a.losses);
        if (games < 1) continue;
        lastLpReason = 'games:' + (b.wins + b.losses) + ':' + qt;
        const official = await officialLpDelta();
        let delta = null;
        if (official && (!official.queueType || official.queueType === qt)) delta = official.delta;
        if (delta == null) {
          const x = rankAbs(a), y = rankAbs(b);
          if (x != null && y != null) delta = y - x;
        }
        if (delta == null || delta === 0) continue;
        const promoted = TIERS.indexOf(b.tier) > TIERS.indexOf(a.tier)
          || (a.division in DIV_IDX && b.division in DIV_IDX && DIV_IDX[b.division] > DIV_IDX[a.division]);
        const demoted = TIERS.indexOf(b.tier) < TIERS.indexOf(a.tier)
          || (a.division in DIV_IDX && b.division in DIV_IDX && DIV_IDX[b.division] < DIV_IDX[a.division]);
        const rec = {
          t: now, queueType: qt, delta, promoted: !!promoted, demoted: !!demoted,
          before: rankLabel(a), after: rankLabel(b), games
        };
        saveJSON(LP_LAST_KEY, rec);
        showLpToast(rec);
        renderLpChip();
        break;
      }
    }
    saveJSON(LP_SNAP_KEY, { t: now, queues: cur });
  }

  function ensureLpToast() {
    if ($('#b3LpToast')) return;
    const el = document.createElement('div');
    el.id = 'b3LpToast';
    el.className = 'b3-lp-toast';
    el.hidden = true;
    el.innerHTML = '<button type="button" class="b3-lp-close" aria-label="关闭">×</button>'
      + '<div class="b3-lp-top"><span class="b3-lp-label">赛后 LP 变动</span><span class="b3-lp-queue"></span></div>'
      + '<div class="b3-lp-main"><b class="b3-lp-delta"></b><span class="b3-lp-detail"></span></div>';
    $('.b3-lp-close', el).addEventListener('click', () => { el.hidden = true; });
    el.addEventListener('click', (e) => { if (!e.target.closest('.b3-lp-close')) el.hidden = true; });
    document.body.appendChild(el);
  }
  let lpToastTimer = null;
  function showLpToast(rec) {
    ensureLpToast();
    const el = $('#b3LpToast');
    const up = rec.delta > 0;
    el.classList.toggle('is-gain', up);
    el.classList.toggle('is-loss', !up);
    $('.b3-lp-queue', el).textContent = QUEUE_CN[rec.queueType] || '排位';
    $('.b3-lp-delta', el).textContent = (up ? '+' : '') + rec.delta + ' LP';
    $('.b3-lp-detail', el).textContent = (rec.promoted ? '晋级 · ' : '') + (rec.demoted ? '降级 · ' : '')
      + (rec.before && rec.after ? (rec.before + ' → ' + rec.after) : '');
    el.hidden = false;
    clearTimeout(lpToastTimer);
    lpToastTimer = setTimeout(() => { el.hidden = true; }, 15000);
    if (rec.t) renderLpChip();
  }
  function renderLpChip() {
    const heroInfo = $('.hr-hero .home-info');
    if (!heroInfo) return;
    const rec = readJSON(LP_LAST_KEY, null);
    const fresh = rec && Date.now() - (rec.t || 0) < 24 * 3600 * 1000 && rec.delta;
    let chip = $('.b3-lp-chip', heroInfo);
    if (!fresh) { if (chip) chip.remove(); return; }
    if (!chip) {
      chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'b3-lp-chip';
      chip.addEventListener('click', () => showLpToast(rec));
      heroInfo.appendChild(chip);
    }
    chip.classList.toggle('is-gain', rec.delta > 0);
    chip.classList.toggle('is-loss', rec.delta < 0);
    const lpText = (rec.delta > 0 ? '+' : '') + rec.delta + ' LP';
    if (chip.textContent !== lpText) chip.textContent = lpText;
    chip.title = (QUEUE_CN[rec.queueType] || '排位') + ' · ' + (rec.before || '') + ' → ' + (rec.after || '')
      + ' · 点击查看赛后变动';
  }

  // ==========================================================================
  // ④ 首页常用英雄头像 / 中文名离线兜底（含折叠摘要 chip）
  //    DDragon 不可达时 champion.json 与 PNG 全挂，行内只剩英文 ID + 占位图，
  //    chip 又复制了行内占位图。改从 LCU 本地只读 champion-summary.json 取中文名
  //    与数字 ID，头像走 CommunityDragon（DDragon 失败时第二顺位兜底）。
  // ==========================================================================
  const CHAMP_SUMMARY_PATH = '/lol-game-data/assets/v1/champion-summary.json';
  const CDG_ICON_BASE = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/champion-icons/';
  let champIndex = null;
  let champIndexLoading = false;
  let champIndexFailAt = 0;

  function champKeyFromSrc(src) {
    const m = String(src || '').match(/(?:champion-icons|img\/champion)\/([A-Za-z0-9_]+)\.png/i);
    return m ? m[1] : '';
  }
  function isPlaceholderSrc(src) { return /^data:image\/svg\+xml/i.test(String(src || '')); }
  function champHeadUrl(key) {
    try { if (typeof champImg === 'function') return champImg(key); } catch (e) {}
    const cdn = typeof CDN !== 'undefined' && CDN ? CDN : 'https://ddragon.leagueoflegends.com/cdn';
    const v = typeof version !== 'undefined' ? version : '';
    return cdn + '/' + v + '/img/champion/' + key + '.png';
  }
  function buildChampIndex(list) {
    const idx = { byId: {}, byAlias: {}, byCn: {}, byTitle: {} };
    (list || []).forEach(x => {
      const id = Number(x && x.id);
      if (!Number.isFinite(id) || id <= 0) return;
      const alias = String(x.alias || x.key || '').trim();
      // 排除模式专属变体（如 Jade_Aatrox / KingPoro_*），避免覆盖正式英雄的中文名与头像
      if (id >= 60000 || /_/.test(alias)) return;
      const cn = String(x.description || x.title || '').trim();
      const title = String(x.name || '').trim();
      const entry = { id, alias, cn: cn || title, title, icon: CDG_ICON_BASE + id + '.png' };
      idx.byId[String(id)] = entry;
      if (alias) idx.byAlias[alias.toLowerCase()] = entry;
      if (cn) idx.byCn[cn] = entry;
      if (title) idx.byTitle[title] = entry;
    });
    return idx;
  }
  function ensureChampIndex() {
    if (champIndex) return;
    if (champIndexLoading || Date.now() - champIndexFailAt < 5000) return;
    champIndexLoading = true;
    Promise.resolve()
      .then(() => lcuGet(CHAMP_SUMMARY_PATH))
      .then(raw => {
        if (Array.isArray(raw) && raw.length > 10) return buildChampIndex(raw);
        // LCU 不在时退回已缓存的 DDragon 字典
        const dict = allChampions || {};
        return buildChampIndex(Object.keys(dict).map(k => Object.assign({}, dict[k], {
          id: dict[k] && dict[k].key, alias: k, description: dict[k] && dict[k].title, name: dict[k] && dict[k].name
        })));
      })
      .then(idx => {
        champIndex = idx && Object.keys(idx.byId).length > 10 ? idx : null;
        if (!champIndex) champIndexFailAt = Date.now();
        syncHomeChampVisuals();
      })
      .catch(() => { champIndexFailAt = Date.now(); })
      .finally(() => { champIndexLoading = false; });
  }
  function findChampEntry(text, srcKey) {
    if (!champIndex) return null;
    const t = String(text || '').trim(), tl = t.toLowerCase(), sk = String(srcKey || '').trim();
    return champIndex.byAlias[tl] || champIndex.byCn[t] || champIndex.byTitle[t]
      || champIndex.byId[sk] || champIndex.byAlias[sk.toLowerCase()] || null;
  }
  function applyChampAvatar(img, entry, name) {
    if (!img || !entry) return;
    const uid = String(entry.id);
    if (img.dataset.b3Fail === uid) return;
    if (img.dataset.b3Icon === uid && !isPlaceholderSrc(img.src)) return;
    img.dataset.b3Icon = uid;
    // P5：常用英雄头像优先展示默认皮肤经典原画；未启用或不可用时沿用原有经典图标链
    try {
      if (window.PoroSkinAvatars && window.PoroSkinAvatars.apply(img, entry, name)) return;
    } catch (e) {}
    const ddUrl = entry.alias ? champHeadUrl(entry.alias) : '';
    img.onerror = () => {
      if (ddUrl && img.src !== ddUrl && !/b3dd=1/.test(img.src)) {
        img.src = ddUrl + (ddUrl.indexOf('?') >= 0 ? '&' : '?') + 'b3dd=1';
      } else {
        img.onerror = null;
        img.dataset.b3Fail = uid;
        try { if (typeof placeholder === 'function') img.src = placeholder(name || entry.alias || entry.cn); } catch (e) {}
      }
    };
    img.src = entry.icon;
    img.alt = name || entry.cn || entry.alias || '';
  }
  function syncHomeChampVisuals() {
    ensureChampIndex();
    const panel = document.getElementById(PANEL);
    if (!panel || !champIndex) return;
    const rows = $$('.home-champ-row', panel);
    const chips = $$('.hr-acc-preview .hr-chip', panel);
    if (!rows.length) return;
    rows.forEach((row, idx) => {
      const label = $('.home-champ-row-name', row);
      const rowImg = $('img', row);
      const chip = chips[idx];
      const chipImg = chip && $('img', chip);
      const chipB = chip && $('b', chip);
      const rawName = (label && label.textContent.trim()) || '';
      const srcKey = champKeyFromSrc(rowImg && rowImg.src) || champKeyFromSrc(chipImg && chipImg.src);
      const entry = findChampEntry(rawName, srcKey);
      if (!entry) return;
      const name = entry.cn || entry.title || entry.alias || rawName;
      if (label && rawName !== name) label.textContent = name;
      if (chipB && /^[A-Za-z0-9_ ]+$/.test(chipB.textContent.trim())) chipB.textContent = name;
      applyChampAvatar(rowImg, entry, name);
      if (chipImg) applyChampAvatar(chipImg, entry, name);
      if (chip) chip.title = name + ' · ' + ((row.querySelector('.home-champ-row-count') || {}).textContent || '').trim();
    });
  }

  // ==========================================================================
  // 初始化与低频刷新
  // ==========================================================================
  function syncAll() {
    try {
      ensureDensityUI();
      ensureChallengeEntries();
      renderLpChip();
      syncHomeChampVisuals();
    } catch (e) { log('sync failed: ' + (e && e.message)); }
  }
  function init() {
    syncAll();
    loadChallenge(false);
    lpTick();
    setInterval(lpTick, LP_INTERVAL);
    setInterval(() => loadChallenge(false), CHALLENGE_INTERVAL);
    let scheduled = false;
    const panel = document.getElementById(PANEL);
    if (panel) {
      new MutationObserver(() => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => { scheduled = false; syncAll(); });
      // 只监听 panel 直接子节点（首页整页重渲染会替换 .home-layout）：
      // 若开 subtree 或监听属性, syncAll 自身写入 DOM 会反过来触发 syncAll, 形成每帧自激循环
      }).observe(panel, { childList: true });
    }
    setInterval(syncAll, 2500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
