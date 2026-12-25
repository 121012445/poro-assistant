'use strict';
// P2 增量层（信息与视觉一致 / 竞品可学点落地）：
//   ① 黑名单玩家实时行内持续标记 + 对局提醒汇总条（悠米「高胜率/拉黑预警」思路）
//   ② 轻量 DOM 自愈看门狗（Sona「DOM 自愈」思路）：定期补回被局部重绘冲掉的注入节点
// 纯增量：不改 live.js / blacklist.js / 主进程，不碰热键、支付、下单与战绩账本。
(function () {
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function log(msg) { try { if (window.lolAPI && lolAPI.debugLog) lolAPI.debugLog('[PORO-P2] ' + msg); } catch (e) {} }
  const DISMISS_KEY = 'poroP2AlertDismissV1';
  const stats = { ticks: 0, heals: 0, lastHealAt: 0, marks: 0, alert: null };
  window.__poroP2Stats = stats;

  // ==========================================================================
  // ① 黑名单实时预警
  // ==========================================================================
  function blacklistEntries() {
    let list = Array.isArray(window.blacklist) ? window.blacklist : null;
    if (!list) {
      try {
        const raw = typeof storeGet === 'function' ? storeGet('blacklist') : null;
        list = raw ? JSON.parse(raw) : [];
      } catch (e) { list = []; }
    }
    return (Array.isArray(list) ? list : []).filter(b => b && (b.name || b.puuid));
  }
  function matchBlacklist(name, puuid, entries) {
    const n = String(name || '').trim().toLowerCase();
    const u = String(puuid || '').trim().toLowerCase();
    return entries.find(b =>
      (u && b.puuid && String(b.puuid).toLowerCase() === u) ||
      (n && b.name && String(b.name).trim().toLowerCase() === n)
    ) || null;
  }
  function playerOf(row) {
    const key = row.getAttribute('data-player-key');
    const map = (window._poroLivePlayerMap instanceof Map) ? window._poroLivePlayerMap : null;
    return (map && key) ? map.get(key) : null;
  }
  function highWrOf(p) {
    const recent = (p && Array.isArray(p.recent)) ? p.recent : [];
    if (recent.length < 5) return null;
    let wins = 0;
    for (const r of recent) if (r && (r.win === true || r.win === 'Win')) wins++;
    const wr = Math.round(wins / recent.length * 100);
    return wr >= 60 ? { wr, wins, games: recent.length } : null;
  }
  function enemyTeamEl(page) {
    const self = $('.lp-row.lp-self', page);
    const selfTeam = self && self.closest('.lp-team');
    if (!selfTeam) return null;
    return $$('.lp-team', page).find(t =>
      t !== selfTeam && (t.classList.contains('lp-blue') || t.classList.contains('lp-red'))
    ) || null;
  }
  function gameKey() {
    const el = $('#liveGameArea');
    return (el && el.dataset.liveKey) || '';
  }
  function dismissedKey() {
    try { return localStorage.getItem(DISMISS_KEY) || ''; } catch (e) { return ''; }
  }
  function setDismissedKey(k) {
    try { localStorage.setItem(DISMISS_KEY, k || ''); } catch (e) {}
  }

  function syncBlacklistMarks() {
    const page = $('#page-live');
    if (!page || !page.classList.contains('active')) return 0;
    const entries = blacklistEntries();
    const nameOfRow = row => {
      const el = $('.lp-name', row);
      return el ? el.textContent.trim() : '';
    };
    let marks = 0;
    const rows = $$('.lp-row[data-player-key]', page);
    for (const row of rows) {
      const line = $('.lp-name-line', row);
      if (!line) continue;
      const name = nameOfRow(row);
      const p = playerOf(row);
      const hit = matchBlacklist(name, p && p.puuid, entries);
      let badge = $('.poro-p2-bl', line);
      if (!hit) {
        if (badge) badge.remove();
        continue;
      }
      marks++;
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'poro-p2-bl';
        badge.style.pointerEvents = 'none';
        line.appendChild(badge);
      }
      const reason = hit.reason ? ' · ' + hit.reason : '';
      badge.textContent = '黑名单';
      badge.title = '本机黑名单玩家' + reason + '（点击玩家名仍可查看主页）';
    }
    stats.marks = marks;
    return marks;
  }

  function ensureAlertBar() {
    const page = $('#page-live');
    if (!page) return null;
    let bar = $('#poroP2AlertBar');
    if (bar) return bar;
    bar = document.createElement('div');
    bar.id = 'poroP2AlertBar';
    bar.className = 'poro-p2-alert';
    bar.hidden = true;
    bar.innerHTML =
      '<span class="poro-p2-alert-ico" aria-hidden="true">!</span>' +
      '<span class="poro-p2-alert-text"></span>' +
      '<button type="button" class="poro-p2-alert-close" aria-label="关闭提醒">×</button>';
    bar.querySelector('.poro-p2-alert-close').addEventListener('click', () => {
      setDismissedKey(gameKey());
      bar.hidden = true;
    });
    page.insertBefore(bar, page.firstChild);
    return bar;
  }

  function syncAlertBar() {
    const page = $('#page-live');
    if (!page || !page.classList.contains('active')) return;
    const bar = ensureAlertBar();
    if (!bar) return;
    const key = gameKey();
    const entries = blacklistEntries();
    const enemy = enemyTeamEl(page);
    const rows = $$('.lp-row[data-player-key]', page);
    if (!rows.length) { bar.hidden = true; stats.alert = null; return; }

    const blNames = [], highWr = [];
    for (const row of rows) {
      const name = ($('.lp-name', row) || {}).textContent?.trim() || '';
      const p = playerOf(row);
      const hit = matchBlacklist(name, p && p.puuid, entries);
      if (hit) blNames.push(name || hit.name || '未知');
      if (enemy && enemy.contains(row)) {
        const hw = highWrOf(p);
        if (hw) highWr.push((name || '未知') + ' ' + hw.wr + '%');
      }
    }
    const parts = [];
    if (blNames.length) parts.push('黑名单 ' + blNames.length + ' 人（' + blNames.slice(0, 3).join('、') + (blNames.length > 3 ? ' 等' : '') + '）');
    if (highWr.length) parts.push('敌方高胜率 ' + highWr.length + ' 人（' + highWr.slice(0, 3).join('、') + (highWr.length > 3 ? ' 等' : '') + '）');
    if (!parts.length || (key && dismissedKey() === key)) {
      bar.hidden = true;
      stats.alert = null;
      return;
    }
    bar.querySelector('.poro-p2-alert-text').innerHTML = esc(parts.join(' · '));
    bar.querySelector('.poro-p2-alert-text').title = parts.join(' · ');
    bar.hidden = false;
    stats.alert = parts.join(' · ');
  }

  // ==========================================================================
  // ② DOM 自愈看门狗
  // ==========================================================================
  function healOnce() {
    stats.ticks++;
    let heals = 0;
    try {
      const beforeMarks = $$('.poro-p2-bl').length;
      syncBlacklistMarks();
      syncAlertBar();
      if ($$('.poro-p2-bl').length !== beforeMarks) heals++;

      const page = $('#page-live');
      if (page && page.classList.contains('active') &&
          typeof window.poroWrBadgeEnabled === 'function' && window.poroWrBadgeEnabled() &&
          typeof window.poroSyncWrBadges === 'function') {
        const missing = $$('.lp-champ', page).filter(img =>
          !img.parentElement || !img.parentElement.classList.contains('poro-wr-badge-wrap')
        ).length;
        if (missing) { window.poroSyncWrBadges(); heals += missing; }
      }
      if (typeof window.poroSyncSlotEntry === 'function') {
        const card = $$('.tool-card').find(c => {
          const h = $('h3', c);
          return h && /数据备份与恢复/.test(h.textContent);
        });
        if (card && !$('#poroSlotEntry')) { window.poroSyncSlotEntry(); heals++; }
      }
    } catch (e) { log('heal failed: ' + e.message); }
    if (heals) { stats.heals += heals; stats.lastHealAt = Date.now(); }
    return heals;
  }

  let raf = 0;
  function schedule() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      try { syncBlacklistMarks(); syncAlertBar(); } catch (e) { log('sync failed: ' + e.message); }
    });
  }

  window.poroRunDomHeal = function () {
    const n = healOnce();
    const msg = n ? ('DOM 自愈：已补齐 ' + n + ' 处（累计 ' + stats.heals + ' 次）') : ('DOM 自愈：结构正常，无需补齐（已巡检 ' + stats.ticks + ' 次）');
    log(msg);
    try { if (typeof showToast === 'function') showToast(msg, 'positive'); } catch (e) {}
    return { healed: n, stats: Object.assign({}, stats) };
  };

  setTimeout(() => {
    try {
      schedule();
      const obs = new MutationObserver(schedule);
      obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-player-key', 'data-live-key'] });
      setInterval(healOnce, 4000);
    } catch (e) { log('init failed: ' + e.message); }
  }, 500);
})();
