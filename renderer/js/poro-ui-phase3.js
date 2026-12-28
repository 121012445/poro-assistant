'use strict';

// Poro UI Phase 3 · 真实数据接入与适配层
// 与 Phase 1/2 共用 poroUiPhase1V1 开关；只做增量 DOM 与本地视图状态，
// 不改变 LCU 请求、配置写入、玩家数据、快捷键和外部请求。
(function () {
  const FLAG_KEY = 'poroUiPhase1V1';
  const HEX_MANUAL_KEY = 'poroUiHexManualChampV1';
  const MANUAL_PAGE_KEY = 'poroUiManualPageV1';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  const readFlag = () => { try { const s = localStorage.getItem(FLAG_KEY); return s == null ? true : s === '1'; } catch (e) { return false; } };
  const gen = () => (window.poroSession?.snapshot?.() || {}).generation || 0;
  const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;

  // 轻量 rAF 合并，所有 observer 只监听必要容器，避免主线程反馈循环
  function coalesce(fn) {
    let queued = false;
    return function () {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; fn(); });
    };
  }

  // ---------- 外观：密度直选 ----------
  function makeDensityPicker() {
    const popover = $('#themePopover');
    const trigger = $('#themePickerBtn');
    if (!popover || !trigger || $('#pu3DensityToggle')) return;
    const picker = document.createElement('div');
    picker.id = 'pu3DensityToggle';
    picker.innerHTML = '<div class="theme-group-label">界面密度</div>' +
      '<div class="theme-row" role="group" aria-label="界面密度"></div>';
    popover.appendChild(picker);
    const close = () => {
      popover.hidden = true;
      trigger.focus({ preventScroll: true });
    };
    window.poroUiDensity.bindChoices($('.theme-row', picker), 'theme-opt pu3-density-btn', close);
    trigger.setAttribute('aria-controls', popover.id);
    trigger.setAttribute('aria-expanded', String(!popover.hidden));
    new MutationObserver(() => {
      trigger.setAttribute('aria-expanded', String(!popover.hidden));
      if (popover.hidden) return;
      const current = $('[aria-pressed=true]', picker);
      (current?.getClientRects().length ? current : $('[data-mode]', popover))?.focus();
    }).observe(popover, { attributes: true, attributeFilter: ['hidden'] });
    popover.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    });
  }

  // ---------- 首页：首屏摘要（真实数据） ----------
  function homeOwnerPuuid() {
    try { return String(profileOverride?.puuid || homeGamesOwner || cachedSummoner?.puuid || window._myPuuid || ''); }
    catch (e) { return String(window._myPuuid || ''); }
  }
  function homeStatsFromGames() {
    let games = [];
    try { games = Array.isArray(homeGamesData) ? homeGamesData : []; } catch (e) {}
    const owner = homeOwnerPuuid();
    const rows = [];
    for (const g of games) {
      const ps = Array.isArray(g.participants) ? g.participants : [];
      const me = ps.find(p => p.puuid === owner);
      if (!me) continue;
      const team = ps.filter(p => p.teamId === me.teamId);
      const teamKills = me.teamId != null && team.length > 1 ? team.reduce((s, p) => s + num(p.k), 0) : 0;
      rows.push({ gid: g.gid, win: !!me.win, k: num(me.k), d: num(me.d), a: num(me.a),
        kp: teamKills > 0 ? Math.min(100, Math.round((num(me.k) + num(me.a)) / teamKills * 100)) : null,
        queueId: num(g.queueId), time: num(g.time) });
    }
    const n = rows.length;
    const wins = rows.filter(r => r.win).length;
    const deaths = rows.reduce((s, r) => s + r.d, 0);
    const kpRows = rows.filter(r => r.kp != null);
    return {
      count: n,
      winRate: n ? Math.round(wins / n * 100) : null,
      wins, losses: n - wins,
      kda: deaths > 0 ? ((rows.reduce((s, r) => s + r.k + r.a, 0) / deaths)).toFixed(2) : (n ? 'Perfect' : '--'),
      kp: kpRows.length ? Math.round(kpRows.reduce((s, r) => s + r.kp, 0) / kpRows.length) : null,
      kpCount: kpRows.length,
      rows
    };
  }
  function lpFromPanel() {
    const card = $('#playerPanel .rank-card') || $('#playerPanel .rank-tag');
    const text = card ? card.textContent : '';
    const m = text.match(/(\d+)\s*LP/i);
    return m ? Number(m[1]) : null;
  }
  function lpTrendSvg(rows, lp) {
    // 优先使用本机 PoroLp 采样；没有采样则用最近排位局胜负累积走势，全部来自已加载真实数据
    let pts = [];
    try {
      const samples = window.PoroLp?.getSamples?.(homeOwnerPuuid()) || [];
      if (Array.isArray(samples) && samples.length > 1) {
        pts = samples.slice(-12).map(s => num(s.leaguePoints));
      }
    } catch (e) {}
    if (pts.length < 2) {
      const ranked = rows.filter(r => r.queueId === 420 || r.queueId === 440);
      const basis = (ranked.length >= 2 ? ranked : rows).slice(0, 10).reverse();
      let acc = lp != null ? lp : 0;
      pts = basis.map(r => { acc += r.win ? 16 : -12; return acc; });
    }
    if (pts.length < 2) return '';
    const min = Math.min(...pts), max = Math.max(...pts), span = Math.max(1, max - min);
    const d = pts.map((v, i) => `${(i / (pts.length - 1) * 100).toFixed(1)},${(24 - (v - min) / span * 20).toFixed(1)}`).join(' ');
    return `<svg class="pu3-trend" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="var(--pu3-action)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${d}"/></svg>`;
  }
  function heroTrendMarkup(rows, lp, owner) {
    let samples = [];
    try {
      const got = window.PoroLp?.getSamples?.(owner) || [];
      if (Array.isArray(got)) samples = got.map(s => num(s.leaguePoints));
    } catch (e) {}
    if (samples.length >= 2) {
      const pts = samples.slice(-12);
      const min = Math.min(...pts), max = Math.max(...pts), span = Math.max(1, max - min);
      const d = pts.map((v, i) => `${(i / (pts.length - 1) * 100).toFixed(1)},${(24 - (v - min) / span * 20).toFixed(1)}`).join(' ');
      return `<svg class="pu3-trend" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="var(--pu3-action)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${d}"/></svg>`;
    }
    const recent = rows.slice(0, 10).reverse();
    if (recent.length >= 2) {
      return '<span class="pu3-wl-dots" title="最近 ' + recent.length + ' 场胜负序列">' +
        recent.map(r => `<i class="${r.win ? 'is-win' : 'is-loss'}"></i>`).join('') + '</span>';
    }
    return '<span class="pu3-summary-sub">暂无采样</span>';
  }
  function makeHomeSummary() {
    const panel = $('#playerPanel');
    if (!panel || $('#pu3HomeSummary')) return;
    const el = document.createElement('section');
    el.id = 'pu3HomeSummary';
    el.className = 'pu3-summary';
    el.setAttribute('aria-label', '首屏战绩摘要');
    panel.insertBefore(el, panel.firstChild);
    updateHomeSummary();
  }
  // 升级布局首次迁移：折叠区默认收起，让对局记录回到首屏；之后完全尊重用户手动展开/收起
  const ACC_MIGRATE_KEY = 'pu3HomeAccDefaultV1';
  function ensureAccCollapsedOnce() {
    try {
      if (localStorage.getItem(ACC_MIGRATE_KEY) === '1') return;
      const body = $('#playerPanel .hr-acc-body');
      if (!body) return;
      if (!body.hidden) {
        const toggle = $('#playerPanel .hr-acc-toggle');
        if (toggle) toggle.click();
      }
      localStorage.setItem(ACC_MIGRATE_KEY, '1');
    } catch (e) {}
  }
  // 把 5 项近期摘要并入玩家横卡，首页不再为摘要单独占一行
  function makeHomeHero() {
    const layout = $('#playerPanel .home-layout');
    if (layout) layout.classList.add('pu3-home-opt');
    ensureAccCollapsedOnce();
    const hero = $('#playerPanel .home-header.hr-hero');
    if (!hero || $('#pu3HeroStats')) return;
    const el = document.createElement('div');
    el.id = 'pu3HeroStats';
    el.className = 'pu3-hero-stats';
    el.setAttribute('aria-label', '近期战绩摘要');
    el.innerHTML =
      '<span class="pu3-hero-stat"><i>胜率</i><b data-pu3="wr">--</b></span>' +
      '<span class="pu3-hero-stat"><i>KDA</i><b data-pu3="kda">--</b></span>' +
      '<span class="pu3-hero-stat"><i>参团</i><b data-pu3="kp">--</b></span>' +
      '<span class="pu3-hero-stat"><i>胜点</i><b data-pu3="lp">--</b></span>' +
      '<span class="pu3-hero-trend" data-pu3="trend"></span>' +
      '<button type="button" class="pu3-live-entry" data-pu3="live-entry" hidden>进入实时对局</button>';
    hero.appendChild(el);
  }
  function syncHomeHero() {
    makeHomeHero();
    const el = $('#pu3HeroStats');
    if (!el) return;
    const s = homeStatsFromGames();
    const lp = lpFromPanel();
    const owner = homeOwnerPuuid();
    const sig = [owner, s.count, s.winRate, s.kda, s.kp, lp].join('|');
    if (el.dataset.signature !== sig) {
      el.dataset.signature = sig;
      el.dataset.sample = s.count ? '近 ' + s.count + ' 场' : '暂无战绩';
      const sampleLabel = el.querySelector('.pu3-hero-stat i');
      if (sampleLabel) sampleLabel.dataset.sample = el.dataset.sample;
      const wr = $('[data-pu3="wr"]', el);
      if (wr) {
        wr.textContent = s.winRate == null ? '--' : s.winRate + '%';
        wr.className = s.winRate == null ? '' : (s.winRate >= 50 ? 'is-win' : 'is-loss');
        wr.title = `最近 ${s.count} 场：${s.wins} 胜 ${s.losses} 负`;
      }
      const set = (key, val, title) => { const n = $(`[data-pu3="${key}"]`, el); if (n) { n.textContent = val; if (title) n.title = title; } };
      set('kda', s.kda, `近 ${s.count} 场合计`);
      set('kp', s.kp == null ? '--' : s.kp + '%', s.kpCount ? `${s.kpCount} 场有队伍击杀数据` : '暂无队伍击杀数据');
      set('lp', lp == null ? '--' : lp + ' LP', '当前段位读数');
      const trend = $('[data-pu3="trend"]', el);
      if (trend) trend.innerHTML = heroTrendMarkup(s.rows, lp, owner);
    }
    const extra = $('#pu3ExtraStats');
    if (extra) {
      const parts = [];
      const push = sel => {
        const n = $(sel);
        if (n) {
          const t = n.textContent.replace(/\s+/g, ' ').trim();
          if (t) parts.push(t);
        }
      };
      push('#playerPanel .home-data-meta');
      push('#playerPanel .home-mmr');
      $$('#playerPanel .rank-card-past, #playerPanel .rank-promo').forEach(n => {
        const t = n.textContent.replace(/\s+/g, ' ').trim();
        if (t) parts.push(t);
      });
      const text = parts.join(' · ');
      if (text && extra.textContent !== text) extra.textContent = '更多数据：' + text;
    }
    const entry = $('[data-pu3="live-entry"]', el);
    if (entry) {
      const phase = String(window._gameflowPhase || 'None');
      const active = phase === 'ChampSelect' || phase === 'GameStart' || phase === 'InProgress' || phase === 'Reconnect';
      entry.hidden = !active;
    }
  }
  function updateHomeSummary() {
    const el = $('#pu3HomeSummary');
    if (!el) return;
    const s = homeStatsFromGames();
    const lp = lpFromPanel();
    const owner = homeOwnerPuuid();
    if (el.dataset.owner && el.dataset.owner !== owner) el.dataset.signature = '';
    el.dataset.owner = owner;
    const sig = [owner, s.count, s.winRate, s.kda, s.kp, lp].join('|');
    if (el.dataset.signature === sig) return;
    el.dataset.signature = sig;
    const wrCls = s.winRate == null ? '' : (s.winRate >= 50 ? 'is-win' : 'is-loss');
    el.innerHTML =
      '<div class="pu3-summary-inner">' +
      `<div class="pu3-summary-cell" title="最近 ${s.count} 场：${s.wins} 胜 ${s.losses} 负"><span class="pu3-summary-label">胜率</span><strong class="pu3-summary-val ${wrCls}">${s.winRate == null ? '--' : s.winRate + '%'}</strong><span class="pu3-summary-sub">${s.wins}胜${s.losses}负</span></div>` +
      `<div class="pu3-summary-cell" title="近 ${s.count} 场合计 KDA"><span class="pu3-summary-label">KDA</span><strong class="pu3-summary-val">${s.kda}</strong><span class="pu3-summary-sub">近${s.count}场</span></div>` +
      `<div class="pu3-summary-cell" title="${s.kpCount ? s.kpCount + ' 场有队伍击杀数据' : '暂无队伍击杀数据'}"><span class="pu3-summary-label">参团</span><strong class="pu3-summary-val">${s.kp == null ? '--' : s.kp + '%'}</strong><span class="pu3-summary-sub">${s.kpCount || 0}场样本</span></div>` +
      `<div class="pu3-summary-cell" title="当前段位读数"><span class="pu3-summary-label">胜点</span><strong class="pu3-summary-val">${lp == null ? '--' : lp + ' LP'}</strong></div>` +
      `<div class="pu3-summary-cell" title="本机采样 / 近局胜负推算"><span class="pu3-summary-label">走势</span>${lpTrendSvg(s.rows, lp) || '<span class="pu3-summary-sub">等待采样</span>'}</div>` +
      '</div>';
  }
  // 异步查询完成后按对局 ID 定点更新对应行，不重建列表、不触碰滚动与展开状态
  function patchHomeGame(gameId, patch) {
    const gid = String(gameId == null ? '' : gameId);
    if (!gid) return false;
    const row = $$('#homeGamesList .ako-card').find(el => String(el.dataset.gid || el.dataset.gameId || '') === gid);
    if (!row) return false;
    row.dataset.pu3Patched = String(Date.now());
    if (patch && typeof patch === 'object') {
      for (const [k, v] of Object.entries(patch)) {
        const target = $(`[data-pu3-field="${k}"]`, row);
        if (target) target.textContent = String(v);
      }
    }
    return true;
  }
  function tagHomeGameRows() {
    $$('#homeGamesList .ako-card').forEach(el => {
      const gid = String(el.dataset.gid || el.dataset.gameId || '');
      if (gid) el.dataset.pu3Gid = gid;
    });
  }
  function initHome() {
    makeHomeSummary();
    makeHomeHero();
    tagHomeGameRows();
    const panel = $('#playerPanel');
    const list = $('#homeGamesList');
    document.addEventListener('click', e => {
      if (e.target.closest?.('[data-pu3="live-entry"]') && typeof window.switchPage === 'function') window.switchPage('live');
    });
    // #playerPanel 会被 loadHomeStats 整页替换：同步幂等补挂，避免摘要卡出现空窗帧
    const onPanel = () => { makeHomeSummary(); updateHomeSummary(); syncHomeHero(); };
    const onList = coalesce(() => { tagHomeGameRows(); updateHomeSummary(); syncHomeHero(); });
    if (panel) new MutationObserver(onPanel).observe(panel, { childList: true });
    if (list) new MutationObserver(onList).observe(list, { childList: true });
  }

  // ---------- 实时对局：手动切页优先 + 断线 / 重连保留提示 ----------
  let manualIntent = null;
  const manualPageByGen = new Map();
  function initManualPageGuard() {
    document.addEventListener('click', e => {
      if (e.target.closest?.('.nav-item, .akari-subtab, #homeStatusPrimary, [data-pu3="live-entry"], [data-pu3="entry"], [data-gl-action="history"], [data-pu1-action], [data-pu2-action], [data-pu3-action], .poro-search-item')) {
        manualIntent = e;
        // 纯外观操作不会切页，不能把手动选择留给下一次对局事件。
        setTimeout(() => { if (manualIntent === e) manualIntent = null; }, 0);
      }
    }, true);
    const orig = typeof window.switchPage === 'function' ? window.switchPage : null;
    if (!orig || window.__pu3SwitchWrapped) return;
    window.__pu3SwitchWrapped = true;
    window.switchPage = function (page, source) {
      const g = gen();
      // 只把紧跟用户点击的那一次切页视为手动意图，后续自动跳转不再放行
      if (source === 'manual' || manualIntent?.eventPhase) {
        manualIntent = null;
        manualPageByGen.clear();
        manualPageByGen.set(g, String(page));
      } else if (String(page) === 'live' && manualPageByGen.has(g) && manualPageByGen.get(g) !== 'live') {
        // 本次会话用户已手动切走，阶段变化不再强制跳回实时页
        return;
      }
      return orig.apply(this, arguments);
    };
  }
  function makeLiveBanner() {
    const live = $('#page-live');
    const rail = $('#poroUiLiveRail');
    if (!live || !rail || $('#pu3LiveBanner')) return;
    const el = document.createElement('div');
    el.id = 'pu3LiveBanner';
    el.className = 'pu3-live-banner';
    el.setAttribute('role', 'status');
    el.hidden = true;
    el.innerHTML = '<span data-pu3="live-banner-text"></span>';
    rail.insertAdjacentElement('afterend', el);
  }
  function updateLiveBanner() {
    const el = $('#pu3LiveBanner');
    if (!el) return;
    const status = String($('#lcuStatusText')?.textContent || '');
    const phase = String(window._gameflowPhase || 'None');
    const disconnected = status.includes('未连接') || status.includes('失败') || status.includes('断开');
    const reconnecting = phase === 'Reconnect' || status.includes('重连') || status.includes('检测中');
    const text = $('[data-pu3="live-banner-text"]', el);
    if (reconnecting) {
      el.hidden = false;
      if (text) text.innerHTML = '<b>正在重连</b> · 已显示的对局内容继续保留，重连后同步最新阶段';
    } else if (disconnected) {
      el.hidden = false;
      if (text) text.innerHTML = '<b>客户端连接已断开</b> · 已显示的对局内容继续保留，不会清空';
    } else if (!el.hidden) {
      el.hidden = true;
    }
  }
  // ---------- 实时对局：三块合一为单行栏 + 靠右本局情报浮层 ----------
  const PU3_LIVE_TEXT = {
    None: '客户端已就绪', Lobby: '队伍已创建', Matchmaking: '正在匹配',
    ReadyCheck: '准备确认', ChampSelect: '选人中', GameStart: '游戏启动中',
    InProgress: '对局中', Reconnect: '正在重连', EndOfGame: '结算中',
    WaitingForStats: '等待战绩'
  };
  let pu3IntelTrigger = null;
  function makeLiveBar() {
    const page = $('#page-live');
    const host = $('#liveGameArea');
    if (!page || !host || $('#pu3LiveBar')) return;
    const el = document.createElement('section');
    el.id = 'pu3LiveBar';
    el.className = 'pu3-live-bar';
    el.setAttribute('aria-label', '实时对局状态');
    el.innerHTML =
      '<span class="pu3-live-phase" data-pu3="phase">等待客户端</span>' +
      '<span class="pu3-live-detail" data-pu3="detail"></span>' +
      '<div class="pu3-live-actions"><button type="button" data-pp="draft" class="pu3-live-btn">换人试排</button>' +
        '<button type="button" class="pu3-live-btn" data-pu3="intel" aria-expanded="false">本局情报</button>' +
        '<button type="button" class="pu3-live-btn" data-pu3="entry" hidden></button>' +
      '</div>';
    page.insertBefore(el, host);
    el.addEventListener('click', e => {
      const btn = e.target.closest?.('[data-pu3]');
      if (!btn) return;
      const kind = btn.getAttribute('data-pu3');
      if (kind === 'intel') { openLiveIntel(btn); return; }
      if (kind === 'entry') {
        const target = btn.dataset.target;
        if (target && typeof window.switchPage === 'function') window.switchPage(target);
        return;
      }
      if (kind === 'status' && typeof window.toggleStatusCenter === 'function') window.toggleStatusCenter(true);
    });
  }
  function liveIntelPieces() {
    const txt = s => String($(s)?.textContent || '').replace(/\s+/g, ' ').trim();
    const status = txt('#lcuStatusText');
    const alert = $('#poroP2AlertBar');
    const risk = alert && !alert.hidden ? txt('#poroP2AlertBar .poro-p2-alert-text') : '';
    const sr = $('.sr-card');
    const srHead = sr ? txt('.sr-head') : '';
    const srCompare = sr ? txt('.sr-compare') : '';
    const srWhy = sr ? [...sr.querySelectorAll('.sr-enemy, .sr-focus')].map(e => txt('.sr-name, b') + '：' + txt('.sr-why')).filter(Boolean).join(' · ') : '';
    const ci = $('.champ-intel');
    const ciText = ci ? txt('.ci-head') + ' · ' + txt('.ci-body') : '';
    const hint = txt('#csCounterHint');
    return { status, risk, srHead, srCompare, srWhy, ciText, hint };
  }
  function updateLiveBar() {
    const el = $('#pu3LiveBar');
    if (!el) return;
    const status = String($('#lcuStatusText')?.textContent || '');
    const phase = String(window._gameflowPhase || 'None');
    const disconnected = status.includes('未连接') || status.includes('失败') || status.includes('断开');
    const reconnecting = phase === 'Reconnect' || status.includes('重连') || status.includes('检测中');
    const pieces = liveIntelPieces();
    const phaseLabel = PU3_LIVE_TEXT[phase] || '等待客户端';
    const intelBtn = $('[data-pu3="intel"]', el);
    const entryBtn = $('[data-pu3="entry"]', el);
    let statement = phaseLabel, detail = '', entryText = '', entryTarget = '';
    if (reconnecting) {
      statement = '正在重连';
      detail = '保留上次阵容 · 已显示内容不清空';
    } else if (disconnected) {
      statement = '连接已断开';
      detail = '已显示的对局内容继续保留，不会清空';
    } else if (phase === 'ChampSelect') {
      detail = pieces.hint || pieces.risk || (pieces.ciText ? '选人情报已就绪' : '');
      if (intelBtn) intelBtn.textContent = '选人情报';
    } else if (phase === 'GameStart' || phase === 'InProgress') {
      const mode = window.liveModeName || window.liveMode || '';
      const conclusion = pieces.srHead || pieces.risk || (pieces.ciText ? '本局情报可查看' : '');
      detail = [mode, conclusion].filter(Boolean).join(' · ');
      if (intelBtn) intelBtn.textContent = '本局情报';
    } else if (phase === 'EndOfGame' || phase === 'WaitingForStats') {
      detail = phase === 'WaitingForStats' ? '结算数据生成后自动补刷首页' : '只更新新增战绩，当前筛选保留';
      entryText = '查看本局战绩'; entryTarget = 'home';
    }
    // 连接异常 > 玩家风险提醒 > 选人提醒 > 侦察结论
    if (pieces.risk && !disconnected && !reconnecting) {
      detail = pieces.risk + (detail ? ' · ' + detail : '');
    }
    const phaseEl = $('[data-pu3="phase"]', el);
    const detailEl = $('[data-pu3="detail"]', el);
    if (phaseEl) phaseEl.textContent = statement;
    if (detailEl) {
      detailEl.textContent = detail;
      detailEl.title = detail;
    }
    if (intelBtn) {
      const active = phase === 'ChampSelect' || phase === 'GameStart' || phase === 'InProgress' || reconnecting || disconnected;
      intelBtn.hidden = !(active || pieces.risk || pieces.srHead || pieces.ciText || pieces.hint);
    }
    if (entryBtn) {
      entryBtn.hidden = !entryText;
      entryBtn.textContent = entryText;
      entryBtn.dataset.target = entryTarget;
    }
    el.dataset.phase = phase;
    const trial = el.querySelector('[data-pp="draft"]');
    if (trial) trial.hidden = ['GameStart', 'InProgress', 'Reconnect'].includes(phase);
    el.dataset.state = disconnected ? 'offline' : reconnecting ? 'reconnecting' : 'online';
  }
  function makeLiveIntel() {
    if ($('#pu3LiveIntel')) return;
    const backdrop = document.createElement('div');
    backdrop.id = 'pu3LiveIntelBackdrop';
    backdrop.className = 'pu3-intel-backdrop';
    backdrop.hidden = true;
    const panel = document.createElement('aside');
    panel.id = 'pu3LiveIntel';
    panel.className = 'pu3-intel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', '本局情报');
    panel.hidden = true;
    panel.innerHTML =
      '<div class="pu3-intel-head"><b>本局情报</b><button type="button" class="pu3-intel-close" aria-label="关闭本局情报">×</button></div>' +
      '<div class="pu3-intel-body"></div>';
    document.body.appendChild(backdrop);
    document.body.appendChild(panel);
    const close = (restoreFocus = true) => {
      if (panel.hidden) return;
      panel.hidden = true;
      backdrop.hidden = true;
      document.body.classList.remove('pu3-intel-open');
      const btn = $('#pu3LiveBar [data-pu3="intel"]');
      if (btn) btn.setAttribute('aria-expanded', 'false');
      if (restoreFocus && pu3IntelTrigger?.isConnected) pu3IntelTrigger.focus({ preventScroll: true });
      pu3IntelTrigger = null;
    };
    backdrop.addEventListener('click', () => close());
    $('.pu3-intel-close', panel).addEventListener('click', () => close());
    document.addEventListener('keydown', e => {
      if (panel.hidden) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'Tab') {
        const buttons = $$('button:not(:disabled)', panel);
        const start = buttons[0], end = buttons[buttons.length - 1];
        if (!panel.contains(document.activeElement) || document.activeElement === (e.shiftKey ? start : end)) {
          e.preventDefault();
          (e.shiftKey ? end : start)?.focus();
        }
      }
    }, true);
    // switchPage 直接切换 .active，不保证每个入口均发出 page-change 事件。
    const livePage = $('#page-live');
    if (livePage) new MutationObserver(() => {
      if (!panel.hidden && !livePage.classList.contains('active')) close(false);
    }).observe(livePage, { attributes: true, attributeFilter: ['class'] });
    panel._pu3Close = close;
  }
  function openLiveIntel(trigger) {
    makeLiveIntel();
    const panel = $('#pu3LiveIntel'), backdrop = $('#pu3LiveIntelBackdrop');
    if (!panel) return;
    const p = liveIntelPieces();
    const rows = [];
    if (p.status) rows.push(`<section><h4>连接状态</h4><p>${esc(p.status)}</p></section>`);
    if (p.risk) rows.push(`<section class="is-risk"><h4>玩家风险提醒</h4><p>${esc(p.risk)}</p></section>`);
    if (p.hint) rows.push(`<section><h4>选人克制</h4><p>${esc(p.hint)}</p></section>`);
    if (p.srHead) rows.push(`<section><h4>载入侦察</h4><p>${esc(p.srHead)}${p.srCompare ? ' · ' + esc(p.srCompare) : ''}</p>${p.srWhy ? '<p class="pu3-intel-sub">' + esc(p.srWhy) + '</p>' : ''}</section>`);
    if (p.ciText) rows.push(`<section><h4>选人情报</h4><p>${esc(p.ciText)}</p></section>`);
    if (!rows.length) rows.push('<section><p>当前没有可展示的本局情报。</p></section>');
    rows.push('<section class="pu3-intel-actions"><button type="button" data-pu3="status">打开状态中心</button></section>');
    $('.pu3-intel-body', panel).innerHTML = rows.join('');
    panel.hidden = false;
    backdrop.hidden = false;
    document.body.classList.add('pu3-intel-open');
    pu3IntelTrigger = trigger || null;
    const btn = $('[data-pu3="intel"]', $('#pu3LiveBar'));
    if (btn) { btn.setAttribute('aria-expanded', 'true'); }
    $('.pu3-intel-close', panel).focus();
  }
  function initLive() {
    initManualPageGuard();
    makeLiveBanner();
    makeLiveBar();
    makeLiveIntel();
    document.addEventListener('click', e => {
      if (e.target.closest?.('[data-pu3="status"]') && typeof window.toggleStatusCenter === 'function') {
        $('#pu3LiveIntel')?._pu3Close?.(false);
        window.toggleStatusCenter(true);
      }
    });
    const status = $('#lcuStatusText');
    if (status) new MutationObserver(() => { updateLiveBanner(); updateLiveBar(); }).observe(status, { childList: true, characterData: true, subtree: true });
    window.addEventListener('poro:phase-change', () => { updateLiveBanner(); updateLiveBar(); syncHomeHero(); });
    window.addEventListener('poro:page-change', updateLiveBar);
    updateLiveBanner();
    updateLiveBar();
  }

  // ---------- 强化资料：组合筛选签名 + 意图保留 ----------
  function hexIntent() {
    const field = id => String($(id)?.value || '');
    return {
      champ: field('#hexChampSearch'), scope: field('#hexScope'),
      stage: field('#hexStage'), search: field('#hexSearch'),
      manual: (() => { try { return String(hexManualChampId || 0); } catch (e) { return '0'; } })()
    };
  }
  function hexSignature() { return JSON.stringify(hexIntent()); }
  function makeHexBar() {
    const page = $('#page-hex');
    const stats = $('#hexStats');
    if (!page || !stats || $('#pu3HexBar')) return;
    const el = document.createElement('div');
    el.id = 'pu3HexBar';
    el.className = 'pu3-hex-bar';
    el.setAttribute('aria-label', '强化筛选状态');
    el.innerHTML = '<div class="pu3-hex-chips" data-pu3="chips"></div><span class="pu3-hex-reason" data-pu3="reason"></span>';
    stats.insertAdjacentElement('afterend', el);
    updateHexBar(true);
  }
  function updateHexBar(force) {
    const el = $('#pu3HexBar');
    if (!el) return;
    const sig = hexSignature() + '|' + String($('#hexStats')?.textContent || '');
    if (!force && el.dataset.signature === sig) return;
    el.dataset.signature = sig;
    const it = hexIntent();
    const chips = $('[data-pu3="chips"]', el);
    const reason = $('[data-pu3="reason"]', el);
    const labels = [];
    if (it.champ) labels.push('英雄:' + esc(it.champ));
    if (it.scope && it.scope !== 'all') labels.push('分段:' + esc(it.scope === 'high' ? '高分段' : it.scope));
    if (it.stage && it.stage !== 'all') labels.push('轮次:' + esc(it.stage));
    if (it.search) labels.push('搜索:' + esc(it.search));
    if (chips) chips.innerHTML = labels.length ? labels.map(x => `<span class="pu3-state-chip">${x}</span>`).join('') : '<span class="pu3-state-chip">全部强化</span>';
    if (reason) {
      const statsText = String($('#hexStats')?.textContent || '').trim();
      let err = '';
      try { err = String(window.hexWinStats?.error || ''); } catch (e) {}
      reason.textContent = err ? `数据不可用：${err}；继续显示本机资料` : statsText;
    }
  }
  function persistManualChamp() {
    const fields = ['#hexChampSearch', '#hexScope', '#hexStage', '#hexSearch'];
    const onInput = () => {
      try {
        localStorage.setItem(HEX_MANUAL_KEY, JSON.stringify({
          manual: (() => { try { return hexManualChampId || 0; } catch (e) { return 0; } })(),
          fields: Object.fromEntries(fields.map(f => [f, $(f)?.value || '']))
        }));
      } catch (e) {}
      updateHexBar();
    };
    fields.forEach(f => {
      const el = $(f);
      if (el && !el.dataset.pu3Bound) {
        el.dataset.pu3Bound = '1';
        el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', onInput);
      }
    });
  }
  function initHex() {
    makeHexBar();
    persistManualChamp();
    // 结算通知不重建无关列表：只在筛选签名或统计文本真的变化时刷新状态条
    window.addEventListener('poro:phase-change', () => updateHexBar());
    const stats = $('#hexStats');
    if (stats) new MutationObserver(coalesce(() => updateHexBar())).observe(stats, { childList: true, characterData: true, subtree: true });
  }

  // ---------- 工具箱：三态徽标 + 导入前摘要 + 原位置错误 ----------
  function toolStateBadge(card) {
    let badge = $('.pu3-tool-badge', card);
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'pu3-tool-badge';
      const host = $('.tool-row', card) || $('.tool-card-head', card) || card;
      host.insertBefore(badge, host.firstChild);
    }
    const input = $('input[type="checkbox"]', card);
    const on = !!(input && input.checked);
    const toggleId = input?.id || '';
    const allowed = !toggleId || typeof window.automationModeAllows !== 'function' || window.automationModeAllows(toggleId);
    const phase = String(window._gameflowPhase || 'None');
    const inMatch = ['ChampSelect', 'GameStart', 'InProgress', 'Reconnect'].includes(phase);
    let label = '已关闭', cls = '';
    if (on && !allowed) { label = '按模式暂停'; cls = 'is-paused'; }
    else if (on && inMatch) { label = '当前生效'; cls = 'is-effective'; }
    else if (on) { label = '已开启'; cls = 'is-on'; }
    // 工具列表也会观察子节点变化，避免相同的文字写入触发下一帧刷新。
    if (badge.hidden !== !on) badge.hidden = !on;
    if (badge.textContent !== label) badge.textContent = label;
    const className = cls ? 'pu3-tool-badge ' + cls : 'pu3-tool-badge';
    if (badge.className !== className) badge.className = className;
    if (badge.dataset.state !== label) badge.dataset.state = label;
  }
  function makeToolGroup() {
    const page = $('#page-tools');
    const rail = $('#poroUiToolsRail');
    if (!page || !rail || $('#pu3ToolGroup')) return;
    const el = document.createElement('div');
    el.id = 'pu3ToolGroup';
    el.className = 'pu3-tool-group';
    el.setAttribute('aria-label', '开关生效状态汇总');
    el.innerHTML = '<b>按阶段与模式</b><span data-pu3="tool-count" class="pu3-state-chip"></span><span data-pu3="tool-effective" class="pu3-tool-badge is-effective"></span><span data-pu3="tool-paused" class="pu3-tool-badge is-paused"></span><span data-pu3="tool-on" class="pu3-tool-badge is-on"></span>';
    rail.insertAdjacentElement('afterend', el);
  }
  function updateTools() {
    if ($('#pu3ToolGroup')) {
      let on = 0, effective = 0, paused = 0;
      const cards = $$('.tools-grid > .tool-card');
      for (const c of cards) {
        toolStateBadge(c);
        const st = $('.pu3-tool-badge', c)?.dataset.state;
        if (st === '已开启' || st === '当前生效') on++;
        if (st === '当前生效') effective++;
        if (st === '按模式暂停') paused++;
      }
      const phase = String(window._gameflowPhase || 'None');
      const set = (k, v) => { const e = $(`[data-pu3="${k}"]`, $('#pu3ToolGroup')); if (e && e.textContent !== v) e.textContent = v; };
      set('tool-count', `阶段：${phase} · 共 ${cards.length} 个开关`);
      set('tool-effective', `${effective} 项当前生效`);
      set('tool-paused', `${paused} 项按模式暂停`);
      set('tool-on', `${on} 项已开启`);
    }
    const status = $('#configSaveStatus');
    if (status) {
      const t = status.textContent || '';
      status.classList.toggle('pu3-error', /失败|未写入|异常|损坏/.test(t));
    }
  }
  function initTools() {
    makeToolGroup();
    // 导入确认时把可恢复项目数、记录数与冲突规则同步落到原位置状态栏，
    // 不只依赖原生弹窗或短暂 toast；不改任何主进程接口。
    if (typeof window.confirm === 'function' && !window.__pu3ConfirmWrapped) {
      window.__pu3ConfirmWrapped = true;
      const origConfirm = window.confirm;
      window.confirm = function (message) {
        const status = $('#configSaveStatus');
        if (status && typeof message === 'string' && message.includes('将合并')) {
          status.textContent = '导入前确认：' + message;
          status.classList.remove('pu3-error');
        }
        return origConfirm.apply(this, arguments);
      };
    }
    const grid = $('.tools-grid');
    if (grid) {
      const sync = coalesce(updateTools);
      grid.addEventListener('change', sync);
      new MutationObserver(sync).observe(grid, { childList: true, subtree: true, attributes: true, attributeFilter: ['checked'] });
    }
    const status = $('#configSaveStatus');
    if (status) new MutationObserver(() => updateTools()).observe(status, { childList: true, characterData: true, subtree: true });
    window.addEventListener('poro:phase-change', coalesce(updateTools));
    updateTools();
  }

  // ---------- 启用 / 关闭 ----------
  function refreshAll() {
    if (!readFlag()) return;
    updateHomeSummary();
    syncHomeHero();
    tagHomeGameRows();
    updateLiveBanner();
    updateLiveBar();
    updateHexBar();
    updateTools();
  }
  // 通过已有的「升级布局」开关即时同步，关闭时不要留下浮层或紧凑密度。
  window.addEventListener('poro:layout-change', event => {
    if (event.detail.enabled) refreshAll();
    else $('#pu3LiveIntel')?._pu3Close?.(false);
  });
  window.poroUiPhase3 = {
    enable: () => { if (window.poroUiPhase1?.enable) return window.poroUiPhase1.enable(); try { localStorage.setItem(FLAG_KEY, '1'); } catch (e) {} document.body.classList.add('poro-ui-phase1'); refreshAll(); },
    disable: () => { if (window.poroUiPhase1?.disable) return window.poroUiPhase1.disable(); $('#pu3LiveIntel')?._pu3Close?.(false); try { localStorage.setItem(FLAG_KEY, '0'); } catch (e) {} document.body.classList.remove('poro-ui-phase1', 'poro-ui-compact'); },
    isEnabled: readFlag,
    patchHomeGame,
    homeSummary: () => homeStatsFromGames(),
    hexIntent,
    getManualPageGuard: () => Array.from(manualPageByGen.entries())
  };
  function init() {
    makeDensityPicker();
    initHome();
    initLive();
    initHex();
    initTools();
    refreshAll();
    setInterval(() => { if (!document.hidden && readFlag()) refreshAll(); }, 2500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
