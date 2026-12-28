// 稳定性与游戏内一体化增量层（P0 资源降级 / 界面体检 + P1 浮窗指挥台）
// 纯增量：不改动首页/工具箱原有 DOM 与事件绑定，异常自动降级，随时可回退。
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const CHAMP_SUMMARY = '/lol-game-data/assets/v1/champion-summary.json';
  const CDG_ICON = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/champion-icons/';

  const stats = { lcuIndex: false, indexCount: 0, recoveries: 0, fallbacks: 0, lastIndexAt: 0 };
  window.__poroAssetStats = stats;

  let index = null;
  let loading = false;
  let failAt = 0;

  function log(msg) {
    try { if (window.lolAPI && lolAPI.debugLog) lolAPI.debugLog('[PORO-RES] ' + msg); } catch (e) {}
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
  function isPlaceholder(src) { return /^data:image\/svg\+xml/i.test(String(src || '')); }

  // ==========================================================================
  // ① 统一资源降级：LCU 本地索引 → CommunityDragon → DDragon → 占位
  // ==========================================================================
  function ddBase() {
    try {
      const cdn = typeof CDN !== 'undefined' && CDN ? CDN : 'https://ddragon.leagueoflegends.com/cdn';
      const v = typeof version !== 'undefined' && version ? version : '';
      return (cdn + '/' + v).replace(/\/+$/, '');
    } catch (e) { return 'https://ddragon.leagueoflegends.com/cdn'; }
  }

  function buildIndex(list) {
    const idx = { byId: {}, byAlias: {}, byCn: {}, byTitle: {} };
    (list || []).forEach(x => {
      const id = Number(x && x.id);
      if (!Number.isFinite(id) || id <= 0) return;
      const alias = String(x.alias || x.key || '').trim();
      const cn = String(x.description || x.title || '').trim();
      const title = String(x.name || '').trim();
      const entry = { id, alias, cn: cn || title, title, icon: CDG_ICON + id + '.png' };
      idx.byId[String(id)] = entry;
      if (alias) idx.byAlias[alias.toLowerCase()] = entry;
      if (cn) idx.byCn[cn] = entry;
      if (title) idx.byTitle[title] = entry;
    });
    return idx;
  }

  function loadIndex(force) {
    if (index && !force) return Promise.resolve(index);
    if (loading) return Promise.resolve(null);
    if (!force && Date.now() - failAt < 5000) return Promise.resolve(null);
    loading = true;
    return Promise.resolve()
      .then(() => window.lolAPI && lolAPI.lcuRequest ? lolAPI.lcuRequest('GET', CHAMP_SUMMARY) : null)
      .then(raw => {
        if (Array.isArray(raw) && raw.length > 10) {
          const built = buildIndex(raw);
          index = Object.keys(built.byId).length > 10 ? built : null;
          stats.lcuIndex = !!index;
          stats.indexCount = index ? Object.keys(index.byId).length : 0;
          stats.lastIndexAt = Date.now();
        }
        if (!index) failAt = Date.now();
        return index;
      })
      .catch(e => { failAt = Date.now(); log('index failed: ' + (e && e.message)); return null; })
      .finally(() => { loading = false; });
  }

  function lookup(q) {
    const raw = String(q || '').trim();
    const tl = raw.toLowerCase();
    if (index) {
      return index.byId[tl] || index.byAlias[tl] || index.byCn[raw] || index.byTitle[raw] || null;
    }
    try {
      const dict = allChampions || {};
      const hit = dict[raw] || Object.keys(dict).find(k => {
        const c = dict[k] || {};
        return String(c.title || '').toLowerCase() === tl || String(c.name || '').toLowerCase() === tl;
      });
      if (hit) {
        const c = dict[hit] || {};
        return { id: Number(c.key) || 0, alias: hit, cn: c.title || c.name || hit, title: c.name || hit, icon: '' };
      }
    } catch (e) {}
    return null;
  }

  function keyFromSrc(src) {
    const m = String(src || '').match(/(?:champion-icons|img\/champion)\/([A-Za-z0-9_]+)\.png/i);
    return m ? m[1] : '';
  }

  function candidatesFor(src, alt, entry) {
    const e = entry || lookup(keyFromSrc(src)) || lookup(alt);
    const out = [];
    const add = u => {
      if (!u) return;
      const base = u.split('?')[0];
      if (!out.some(x => x.split('?')[0] === base)) out.push(base);
    };
    if (e && e.id) add(CDG_ICON + e.id + '.png');
    const key = keyFromSrc(src) || (e && e.alias) || '';
    if (key && /^\d+$/.test(key)) add(CDG_ICON + key + '.png');
    if (key) add(ddBase() + '/img/champion/' + key + '.png');
    if (e && e.alias) add(CDG_ICON + e.alias + '.png');
    const dd = ddBase();
    if (out.length === 0) return [];
    return out.filter(u => u.split('?')[0] !== String(src || '').split('?')[0]);
  }

  function fallbackPlaceholder(img, alt) {
    img.dataset.paFail = '1';
    try {
      if (typeof placeholder === 'function') img.src = placeholder(alt || img.dataset.paAlt || '');
      else { img.removeAttribute('src'); img.style.visibility = 'hidden'; }
    } catch (e) { img.style.visibility = 'hidden'; }
    stats.fallbacks++;
  }

  function recoverImage(img) {
    if (!img || img.tagName !== 'IMG') return false;
    const src = String(img.src || '');
    if (!src || isPlaceholder(src) || img.dataset.paFail === '1') return false;
    // 首页 batch3 已自行接管（含有限重试与占位），避免两处同时改 src
    if (img.dataset.b3Icon || img.dataset.b3Fail || img.dataset.b3Retry) return false;
    img.dataset.paManaged = '1';
    const step = Number(img.dataset.paStep || 0);
    if (step >= 3) { fallbackPlaceholder(img, img.alt); return true; }
    const entry = lookup(keyFromSrc(src)) || lookup(img.alt);
    const chain = window.PoroAssets.candidatesFor(src, img.alt, entry);
    const next = chain[step];
    if (!next) { fallbackPlaceholder(img, img.alt); return true; }
    img.dataset.paStep = String(step + 1);
    const sep = next.indexOf('?') >= 0 ? '&' : '?';
    img.src = next + sep + 'pa=' + (step + 1);
    stats.recoveries++;
    return true;
  }

  function isChampionImg(img) {
    const src = String(img.src || '');
    return /champion-icons|img\/champion|champion\/[A-Za-z0-9_]+\.png/i.test(src) ||
      /\/img\/champion\//i.test(img.getAttribute('src') || '');
  }

  document.addEventListener('error', e => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG') return;
    if (!isChampionImg(img) && img.dataset.paManaged !== '1') return;
    try { recoverImage(img); } catch (err) { log('recover failed: ' + err.message); }
  }, true);

  function warmup() {
    loadIndex(true).then(idx => {
      if (!idx) return;
      // 预热可能已经渲染但尚未失败的英雄头像（不额外发网络请求，仅确保索引就绪）
      const imgs = $$('#playerPanel img').filter(isChampionImg).slice(0, 8);
      imgs.forEach(img => {
        if (!img.complete || img.naturalWidth === 0) recoverImage(img);
      });
    });
  }

  // ==========================================================================
  // ② 内置界面体检
  // ==========================================================================
  const AUDIT_CONTAINERS = '.b3-title-card, .hr-chip, .tool-card, .home-champ-row, .match-card, .hr-acc-head, .stat-card, .rank-card, .poro-res-row';
  const AUDIT_SELECTORS = [
    ['.sidebar-nav', '侧栏导航'],
    ['#playerPanel .hr-home', '首页三段式结构'],
    ['#playerPanel .hr-strip', '首页数据条'],
    ['#playerPanel .hr-games-head', '首页战绩筛选头'],
    ['#playerPanel .home-champ-row', '常用英雄行'],
    ['#toolsNav', '工具箱分类'],
    ['#diagnosticsOutput', '诊断输出']
  ];

  function visible(el) {
    if (!el || el.hidden) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function leafTextEls(box) {
    return $$('*', box).filter(el => {
      if (!visible(el)) return false;
      if (el.children.length > 0) return false;
      const txt = (el.textContent || '').trim();
      return txt.length > 0;
    });
  }

  function overlapArea(a, b) {
    const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return x * y;
  }

  function runUiAudit() {
    const issues = [];
    const root = document.documentElement;
    const overflow = Math.max(0, root.scrollWidth - root.clientWidth);
    if (overflow > 4) {
      const culprits = $$('body *').filter(el => {
        if (!visible(el)) return false;
        const st = getComputedStyle(el);
        if (st.position === 'fixed' || st.position === 'absolute') return false;
        const r = el.getBoundingClientRect();
        return r.right > root.clientWidth + 4;
      }).slice(0, 5).map(el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/)[0] : ''));
      issues.push({ level: 'warn', title: '页面横向溢出 ' + overflow + 'px', detail: culprits.join('、') || '请检查窄屏宽度' });
    }

    const imgs = $$('img').filter(el => {
      if (!el.isConnected) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    const broken = imgs.filter(el => isPlaceholder(el.src) || (el.complete && el.naturalWidth === 0));
    if (broken.length) {
      issues.push({
        level: broken.length > 3 ? 'warn' : 'info',
        title: '图片占位/加载失败 ' + broken.length + '/' + imgs.length,
        detail: broken.slice(0, 4).map(el => el.alt || keyFromSrc(el.src) || '未命名图片').join('、')
      });
    }

    const overlaps = [];
    const boxes = $$(AUDIT_CONTAINERS).filter(visible).slice(0, 240);
    boxes.forEach(box => {
      const leaves = leafTextEls(box).slice(0, 8);
      for (let i = 0; i < leaves.length; i++) {
        for (let j = i + 1; j < leaves.length; j++) {
          const ar = overlapArea(leaves[i].getBoundingClientRect(), leaves[j].getBoundingClientRect());
          if (ar > 12) {
            overlaps.push((leaves[i].textContent || '').trim().slice(0, 14) + ' × ' + (leaves[j].textContent || '').trim().slice(0, 14));
          }
        }
      }
    });
    if (overlaps.length) {
      issues.push({ level: 'warn', title: '文字重叠 ' + overlaps.length + ' 处', detail: overlaps.slice(0, 4).join('；') });
    }

    const missing = AUDIT_SELECTORS.filter(([sel]) => !$(sel)).map(([, name]) => name);
    if (missing.length) issues.push({ level: 'info', title: '未命中选择器 ' + missing.length + ' 项', detail: missing.join('、') + '（未进入对应页面时属正常）' });

    const report = {
      at: new Date().toLocaleTimeString(),
      issues,
      ok: !issues.some(i => i.level === 'warn'),
      images: imgs.length,
      brokenImages: broken.length,
      assetStats: Object.assign({}, stats)
    };
    renderAudit(report);
    try { window.__poroLastUiAudit = report; } catch (e) {}
    if (window.lolAPI && lolAPI.debugLog) log('audit: ' + JSON.stringify(report));
    return report;
  }

  function ensureAuditHost() {
    let host = $('#poroUiAuditCard');
    if (host) return host;
    const diag = $('#diagnosticsOutput');
    if (!diag) return null;
    host = document.createElement('div');
    host.id = 'poroUiAuditCard';
    host.className = 'poro-res-audit';
    diag.parentNode.insertBefore(host, diag.nextSibling);
    return host;
  }

  function renderAudit(report) {
    const host = ensureAuditHost();
    if (!host) return;
    const warns = report.issues.filter(i => i.level === 'warn').length;
    const badge = report.ok
      ? '<span class="poro-res-ok">通过' + (report.issues.length ? ' · ' + report.issues.length + ' 项说明' : '') + '</span>'
      : '<span class="poro-res-warn">' + warns + ' 项待修</span>';
    const rows = report.issues.length
      ? report.issues.map(it =>
          '<div class="poro-res-audit-row"><b class="poro-res-' + (it.level === 'warn' ? 'warn' : 'info') + '">' +
          esc(it.title) + '</b><span>' + esc(it.detail) + '</span></div>').join('')
      : '<div class="poro-res-audit-row">当前页面无横向溢出、无文字重叠、图片全部正常。</div>';
    host.innerHTML =
      '<div class="poro-res-audit-head"><b>界面体检</b>' + badge +
      '<button type="button" class="poro-res-btn" data-pa-act="copy">复制报告</button>' +
      '<button type="button" class="poro-res-btn" data-pa-act="rerun">重新体检</button></div>' +
      '<div class="poro-res-audit-body">' + rows + '</div>' +
      '<div class="poro-res-audit-foot">图片 ' + report.images + ' 张 · 资源降级恢复 ' + report.assetStats.recoveries +
      ' 次 · 本地英雄索引 ' + report.assetStats.indexCount + ' 条</div>';
    const copy = $('[data-pa-act="copy"]', host);
    if (copy) copy.onclick = () => {
      const text = 'Poro 界面体检 ' + report.at + '\n' +
        report.issues.map(i => '[' + i.level + '] ' + i.title + ' — ' + i.detail).join('\n') +
        '\n图片 ' + report.images + ' 张，降级恢复 ' + report.assetStats.recoveries + ' 次';
      try { navigator.clipboard.writeText(text); copy.textContent = '已复制'; setTimeout(() => { copy.textContent = '复制报告'; }, 1400); } catch (e) {}
    };
    const rerun = $('[data-pa-act="rerun"]', host);
    if (rerun) rerun.onclick = () => runUiAudit();
  }

  // ==========================================================================
  // ③ 浮窗指挥台（集中状态 + 一键切换 + 跳转 + 热键查看）
  // ==========================================================================
  const OVERLAYS = [
    { name: '选人 BP 建议浮窗', toggle: 'bpOverlayToggle', nav: 'bpOverlayToggle', note: '选人阶段贴屏显示推荐' },
    { name: '备战区换人浮窗', toggle: 'benchOverlayToggle', nav: 'benchOverlayToggle', note: '大乱斗/海斗备战区贴屏' },
    { name: '海克斯强化浮窗', anchor: 'augmentOverlayAnchor', scale: 'augmentOverlayScale', nav: 'augmentOverlayAnchor', note: '三选一贴屏提示' },
    { name: '游戏内聊天翻译', toggle: 'gameTranslateToggle', nav: 'gameTranslateToggle', note: 'F10 输入与自动翻译' },
    { name: '对局战报浮窗', toggle: 'liveBoardToggle', nav: 'hk_f9', hotkey: 'f9', note: 'F9 呼出，含经济与对位' },
    { name: '对局提示语音', toggle: 'liveTipsMaster', nav: 'liveTipsMaster', note: '关键节点语音提醒' },
    { name: '聊天输入锁定', toggle: 'chatLockToggle', nav: 'chatLockToggle', note: '防止误发消息' },
    { name: '游戏设置锁定', toggle: 'gsLockToggle', nav: 'gsLockToggle', note: '防止误改客户端设置' }
  ];

  function overlayState(item) {
    if (item.toggle) {
      const el = $('#' + item.toggle);
      if (item.toggle === 'gsLockToggle' && $('#gsLockStatus')?.textContent.startsWith('正在保存')) {
        return { on: false, busy: true, label: '正在保存' };
      }
      if (el) return { on: !!el.checked, label: el.checked ? '已开启' : '已关闭' };
      try { return { on: storeGet(item.toggle) === '1', label: storeGet(item.toggle) === '1' ? '已开启' : '已关闭' }; } catch (e) {}
      return { on: false, label: '未加载' };
    }
    const a = $('#' + item.anchor);
    const s = $('#' + item.scale);
    if (!a) return { on: false, label: '未加载' };
    const pos = a.options && a.selectedIndex >= 0 ? a.options[a.selectedIndex].text : '';
    const sc = s && s.options && s.selectedIndex >= 0 ? s.options[s.selectedIndex].text : '';
    return { on: true, label: pos + (sc ? ' · ' + sc : '') };
  }

  function hotkeyText(action) {
    try { return hkCurrentCombo(action) || ''; } catch (e) {}
    try { return storeGet('hotkey_' + action) || ''; } catch (e) { return ''; }
  }

  function closeOverlayHub() {
    const el = $('#poroOverlayHub');
    if (el) el.hidden = true;
  }

  function openOverlayHub() {
    let modal = $('#poroOverlayHub');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'poroOverlayHub';
      // 抓取设置失败时，原控件会异步撤销勾选，同步指挥台状态。
      const lockStatus = $('#gsLockStatus');
      if (lockStatus) new MutationObserver(() => {
        if (modal.hidden) return;
        const idx = OVERLAYS.findIndex(item => item.toggle === 'gsLockToggle');
        const toggle = modal.querySelector('[data-hub-act="toggle"][data-hub-idx="' + idx + '"]');
        const state = toggle?.closest('.poro-res-row')?.querySelector('.poro-res-state');
        if (!toggle || !state) return;
        const current = overlayState(OVERLAYS[idx]);
        state.classList.toggle('is-on', current.on);
        state.textContent = current.label;
        toggle.classList.toggle('is-on', current.on);
        toggle.disabled = !!current.busy;
        toggle.textContent = current.busy ? '请稍候' : current.on ? '关闭' : '开启';
      }).observe(lockStatus, {childList:true, subtree:true, characterData:true});
      modal.className = 'poro-res-modal';
      document.body.appendChild(modal);
      modal.addEventListener('click', e => {
        if (e.target === modal) closeOverlayHub();
        const btn = e.target.closest('[data-hub-act]');
        if (!btn) return;
        const act = btn.getAttribute('data-hub-act');
        const idx = Number(btn.getAttribute('data-hub-idx'));
        const item = OVERLAYS[idx];
        if (act === 'close') closeOverlayHub();
        else if (act === 'toggle' && item && item.toggle) {
          const el = $('#' + item.toggle);
          if (el) el.click();
          else { try { storeSet(item.toggle, storeGet(item.toggle) === '1' ? '0' : '1'); } catch (err) {} }
          renderOverlayHub();
        } else if (act === 'nav' && item) {
          closeOverlayHub();
          if (typeof window.poroNavigateTo === 'function') window.poroNavigateTo(item.nav === 'augmentOverlayAnchor' ? 'hex' : 'tools', item.nav);
        } else if (act === 'reset') {
          const a = $('#augmentOverlayAnchor'), s = $('#augmentOverlayScale');
          if (a) a.value = 'above-cards';
          if (s) s.value = '1';
          try { if (typeof saveAugmentOverlayLayout === 'function') saveAugmentOverlayLayout(); } catch (err) {}
          if (typeof window.poroNavigateTo === 'function') window.poroNavigateTo('hex', 'augmentOverlayAnchor');
          closeOverlayHub();
        } else if (act === 'audit') {
          closeOverlayHub();
          if (typeof window.poroNavigateTo === 'function') window.poroNavigateTo('tools', 'diagnosticsOutput');
          setTimeout(() => window.poroRunUiAudit(), 160);
        }
      });
    }
    renderOverlayHub();
    modal.hidden = false;
  }

  function renderOverlayHub() {
    const modal = $('#poroOverlayHub');
    if (!modal) return;
    const rows = OVERLAYS.map((item, i) => {
      const st = overlayState(item);
      const hk = item.hotkey ? hotkeyText(item.hotkey) : '';
      const toggleBtn = item.toggle
        ? '<button type="button" class="poro-res-btn' + (st.on ? ' is-on' : '') + '" data-hub-act="toggle" data-hub-idx="' + i + '"' + (st.busy ? ' disabled' : '') + '>' + (st.busy ? '请稍候' : st.on ? '关闭' : '开启') + '</button>'
        : '';
      return '<div class="poro-res-row">' +
        '<div class="poro-res-row-main"><b>' + esc(item.name) + '</b>' +
        '<span class="poro-res-note">' + esc(item.note) + '</span></div>' +
        '<div class="poro-res-row-meta"><span class="poro-res-state' + (st.on ? ' is-on' : '') + '">' + esc(st.label) + '</span>' +
        (hk ? '<span class="poro-res-hk">' + esc(hk) + '</span>' : '') + '</div>' +
        '<div class="poro-res-row-act">' + toggleBtn +
        '<button type="button" class="poro-res-btn" data-hub-act="nav" data-hub-idx="' + i + '">设置</button></div>' +
        '</div>';
    }).join('');
    modal.innerHTML =
      '<div class="poro-res-panel">' +
      '<div class="poro-res-head"><b>浮窗指挥台</b><button type="button" class="poro-res-close" data-hub-act="close" aria-label="关闭">×</button></div>' +
      '<p class="poro-res-sub">开关与设置保持单一真源，这里只做集中查看与快捷切换，不影响热键、支付与下单。</p>' +
      '<div class="poro-res-list">' + rows + '</div>' +
      '<div class="poro-res-foot">' +
      '<button type="button" class="poro-res-btn" data-pf-preview>浮窗试摆</button>' +
      '<button type="button" class="poro-res-btn" data-hub-act="reset">强化浮窗复位</button>' +
      '<button type="button" class="poro-res-btn" data-hub-act="audit">运行界面体检</button>' +
      '</div></div>';
  }

  function injectOverlayHubEntry() {
    const card = $('#poroOverlayOverview');
    if (!card || $('#poroOverlayHubEntry')) return;
    const btn = document.createElement('button');
    btn.id = 'poroOverlayHubEntry';
    btn.type = 'button';
    btn.className = 'poro-res-btn poro-res-hub-entry';
    btn.textContent = '打开浮窗指挥台';
    btn.onclick = openOverlayHub;
    const h = $('h3', card) || card.firstChild;
    if (h && h.parentNode) h.parentNode.insertBefore(btn, h.nextSibling);
    else card.appendChild(btn);
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('#poroOverlayHub') && !$('#poroOverlayHub').hidden) {
      closeOverlayHub();
      e.stopPropagation();
    }
  });

  window.PoroAssets = { lookup, candidatesFor, recoverImage, warmup, loadIndex, stats };
  window.poroRunUiAudit = runUiAudit;
  window.poroOpenOverlayHub = openOverlayHub;

  setTimeout(() => { try { warmup(); injectOverlayHubEntry(); } catch (e) { log('init failed: ' + e.message); } }, 400);
  setTimeout(injectOverlayHubEntry, 900);
  setInterval(injectOverlayHubEntry, 1500);
})();
