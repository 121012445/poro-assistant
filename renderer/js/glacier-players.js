'use strict';

// Player summaries use the same normalized games and owner as the home page.
// No network request or second copy of the match history is needed.
(() => {
  const $ = id => document.getElementById(id);
  const enabled = () => document.documentElement.dataset.glacier === 'on';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[ch]);
  const pct = n => n == null ? '—' : Math.round(n * 100) + '%';
  const avg = values => values.length ? values.reduce((a,b) => a + b, 0) / values.length : null;
  const button = (key, label, more = '') =>
    `<button type="button" class="gp-btn" data-gp="${key}" ${more}>${label}</button>`;
  const stat = (label, value, tone = '') =>
    `<span class="gp-stat"><small>${label}</small><strong class="${tone}">${value}</strong></span>`;
  const star = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="m12 2 3 6.25 7 .98-5 4.84 1.18 6.93L12 17.7 5.82 21 7 14.07 2 9.23l7-.98Z"/></svg>';

  function account() {
    const session = window.poroSession?.snapshot?.() || {};
    const me = session.accountPuuid || window._myPuuid || '';
    const region = String(session.platformId || (typeof cachedPlatformId === 'string' && cachedPlatformId) || '').toUpperCase();
    const ready = !!me && (!window._myPuuid || me === window._myPuuid);
    // The region can arrive a moment after the summoner identity. Keep the
    // account scoped UI usable during that short window, while using a
    // separate provisional key so data from a known region is never mixed
    // with the pending identity. The next refresh naturally re-keys it.
    return { me, region, ready, key: ready && me ? (region || 'PENDING') + ':' + me : '' };
  }
  // Even while platform detection is pending, discard another account's late response.
  function scope() {
    const a = account();
    return a.key || JSON.stringify([a.me, window._myPuuid || '', a.region]);
  }
  const regionName = region => typeof homeRegionName === 'function' ? homeRegionName(region) : region;
  function history() {
    const owner = typeof homeGamesOwner === 'string' ? homeGamesOwner : '';
    const self = typeof homeGamesOwnerIsSelf === 'undefined' || homeGamesOwnerIsSelf !== false;
    const a = account();
    const latest = typeof profileOverride !== 'undefined' && profileOverride?.puuid === owner ? profileOverride : null;
    const identity = self && typeof cachedSummoner !== 'undefined' && cachedSummoner?.puuid === owner ? cachedSummoner : latest;
    const label = (typeof homeGamesOwnerLabel === 'string' && homeGamesOwnerLabel) || '未知玩家';
    const region = self ? a.region : latest?.platformId || '';
    const games = typeof homeGamesData !== 'undefined' && Array.isArray(homeGamesData) &&
      (!self || ((!a.me || owner === a.me) && (!window._myPuuid || owner === window._myPuuid))) ? homeGamesData : [];
    return { games, owner, self, identity, label, region };
  }
  const valid = (p, key) => !p.compareMissing?.includes(key) && p[key] != null && p[key] !== '' && Number.isFinite(+p[key]) && +p[key] >= 0;
  function samples(games, owner, ally = '') {
    const rows = [], seen = new Set();
    if (!owner) return rows;
    for (const g of games) {
      if (!Array.isArray(g?.participants) || g.pendingSettlement) continue;
      const p = g.participants.find(x => x?.puuid === owner);
      if (!p || p.wasRemake || (g.gid && seen.has(String(g.gid)))) continue;
      if (ally && (!p.teamId || !g.participants.some(x => x?.puuid === ally && x.teamId === p.teamId))) continue;
      if (g.gid) seen.add(String(g.gid));
      const team = g.participants.filter(x => x?.teamId && x.teamId === p.teamId);
      const kills = team.length > 1 && team.every(x => valid(x,'k')) ? team.reduce((sum,x) => sum + +x.k, 0) : 0;
      const kp = kills > 0 && valid(p,'k') && valid(p,'a') ? Math.min(1, (+p.k + +p.a) / kills) : null;
      rows.push({ p, g, kp, dmg: valid(p,'dmg') ? +p.dmg : null });
    }
    return rows;
  }
  function stats(rows) {
    let wins = 0, known = 0, kills = 0, deaths = 0, complete = 0;
    for (const {p} of rows) {
      if (typeof p.win === 'boolean') { known++; if (p.win) wins++; }
      if (['k','d','a'].every(k => valid(p,k))) {
        kills += +p.k + +p.a; deaths += +p.d; complete++;
      }
    }
    return { wins, known, wr: known ? wins / known : null, kda: complete ? (kills / Math.max(1, deaths)).toFixed(2) : '—',
      kp: avg(rows.map(r => r.kp).filter(v => v != null)) };
  }
  function group(rows, get) {
    const groups = new Map();
    for (const r of rows) {
      const key = get(r);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    return [...groups].sort((a,b) => b[1].length - a[1].length);
  }
  function face(name, src) {
    return `<span class="gp-face" aria-hidden="true">${esc(Array.from(name)[0] || 'P')}${src ? `<img class="gp-image" src="${esc(src)}" alt="" loading="lazy" draggable="false">` : ''}</span>`;
  }
  function heroes(rows) {
    const list = group(rows, r => +r.p.championId).slice(0, 4);
    if (!list.length) return '<p class="gp-note">暂无可识别的英雄记录</p>';
    return list.map(([id, games]) => {
      const name = window.poroChampNameOf?.(id) || games[0].p.championName || '英雄 ' + id;
      const s = stats(games);
      return `<button type="button" class="gp-champ" data-gp="champ" data-hero="${id}" title="在英雄库查看${esc(name)}">
        ${face(name, window.champImg?.(id))}
        <span class="gp-who"><b>${esc(name)}</b><small>${games.length} 场 · ${s.known ? s.wins + ' 胜' : '胜负未知'}</small></span>
        <span class="gp-value">${s.kda} KDA</span><span class="gp-next" aria-hidden="true">›</span></button>`;
    }).join('');
  }
  function modes(rows) {
    const list = group(rows, r => r.g.mode || '其他模式').slice(0, 5);
    return `<section class="gp-card"><div class="gp-head"><h3>分模式胜率</h3><small>按场次排序</small></div>
      <div class="gp-modes">${list.map(([mode, games]) => {
        const s = stats(games);
        return `<div class="gp-mode"><span>${esc(mode)}</span><small>${s.wins} 胜 ${s.known-s.wins} 负</small>
          <b>${pct(s.wr)}</b><div class="gp-meter"><i style="width:${pct(s.wr ?? 0)}"></i></div></div>`;
      }).join('')}</div></section>`;
  }
  function identity(h, rows, growth) {
    const s = stats(rows);
    const id = window.PoroFriends.profileId(h.identity) ?? rows.map(r => r.p.profileIconId).find(n => +n > 0);
    const meta = [h.self ? '我的账号' : '正在查看其他玩家', regionName(h.region), '近期 ' + rows.length + ' 场'].filter(Boolean).join(' · ');
    const action = growth ? button('refreshGrowth','刷新数据') : button('growth','查看成长 ›');
    return `<section class="gp-card gp-id">
      ${face(h.label, id == null ? '' : window.profileIcon?.(id))}
      <div class="gp-who"><h2 title="${esc(h.label)}">${esc(h.label)}</h2><small>${esc(meta)}</small></div>
      <div class="gp-stats">
        ${stat('胜率',pct(s.wr),s.wr == null ? '' : s.wr >= .5 ? 'gp-win' : 'gp-loss')}
        ${stat('KDA',s.kda)}${stat('平均参团率',pct(s.kp))}
      </div><div class="gp-actions">${!h.self ? button('self','回到我的战绩') : ''}${action}</div>
    </section>`;
  }

  let metric = 'kp';
  function chart(rows) {
    const recent = rows.slice(0, 10).reverse();
    const isKp = metric === 'kp', values = recent.map(r => r[metric]).filter(v => v != null);
    const mean = avg(values), max = isKp ? 1 : Math.max(1, ...values);
    const fmt = v => v == null ? '—' : isKp ? pct(v) : Math.round(v).toLocaleString('zh-CN');
    const toggle = (k,v) => button(k,v,`aria-pressed="${k===metric}"`);
    return `<div class="gp-head"><h3>近 ${recent.length} 场表现</h3>
      <div class="gp-actions">${toggle('kp','参团率')}${toggle('dmg','英雄伤害')}</div></div>
      <div class="gp-plot">
      <div class="gp-line"><span>${isKp ? '平均参团率' : '场均对英雄伤害'} <b>${fmt(mean)}</b></span><small>有效样本 ${values.length} 场</small></div>
      <div class="gp-bars">${recent.map((r,i) => {
        const win = r.p.win, v = r[metric];
        const label = [window.poroChampNameOf?.(r.p.championId) || r.p.championName || '', r.g.mode,
          typeof win !== 'boolean' ? '胜负未知' : win ? '胜利' : '失败', fmt(v)].filter(Boolean).join(' · ');
        return `<span class="gp-bar" title="${esc(label)}" role="img" aria-label="第 ${i+1} 场 · ${esc(label)}">
          <small>${fmt(v)}</small><i class="${typeof win !== 'boolean' ? '' : win ? 'gp-win' : 'gp-loss'}" style="height:${v == null ? 0 : Math.max(2,Math.round(v/max*100))}px"></i></span>`;
      }).join('')}</div>
      <div class="gp-line"><small>最早</small><small><span class="gp-win">胜利</span> · <span class="gp-loss">失败</span></small><small>最近</small></div>
      </div>`;
  }
  function summary(growth) {
    const page = $(growth ? 'page-growth' : 'page-profile');
    if (!enabled() || !page?.classList.contains('active')) return;
    const id = growth ? 'gpGrowth' : 'gpProfile';
    const h = history(), rows = samples(h.games,h.owner);
    let host = $(id);
    if (!rows.length) { host?.remove(); return; }
    if (!host) {
      host = document.createElement('div');
      host.id = id;
      host.className = 'gp-summary';
      (growth ? $('lpPanel') : $('challengeCard')).before(host);
    }
    const section = growth ? `<section class="gp-card" id="gpChart">${chart(rows)}</section>`
      : `<section class="gp-card"><div class="gp-head"><h3>近期英雄</h3>${button('friends','我的好友 ›')}</div>${heroes(rows)}</section>`;
    host.innerHTML = identity(h,rows,growth) + `<div class="gp-pair">${section}${modes(rows)}</div>`
      + (growth && !h.self ? '<h3 class="gp-local">以下长期记录仅属于本机账号</h3>' : '');
  }

  // The star here is a local list filter. It never changes notification or
  // friend-management permissions. Notes are read from the existing desk.
  const filters = { all:'全部', online:'在线', starred:'已关注' };
  const prefKey = key => 'poro.glacier.friends.v1:' + key;
  let ctx = null, pendingScope = '', timer;
  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
    catch { return fallback; }
  }
  function preferences(key) {
    const p = key ? read(prefKey(key), {}) : {};
    return {
      q: typeof p.q === 'string' ? p.q.slice(0,64) : '',
      filter: Object.hasOwn(filters,p.filter) ? p.filter : 'all',
      selected: typeof p.selected === 'string' ? p.selected : '',
      stars: new Set(Array.isArray(p.stars) ? p.stars.filter(x => typeof x === 'string') : [])
    };
  }
  function save() {
    if (!ctx?.key || ctx.owner !== scope()) return;
    const {q,filter,selected,stars} = ctx;
    try { localStorage.setItem(prefKey(ctx.key), JSON.stringify({q,filter,selected,stars:[...stars]})); }
    catch { window.showToast?.('存储空间不足，好友偏好仅在本次查看期间生效。','negative'); }
  }
  const uid = r => r.puuid || r.name + r.tagLine;
  const isStar = r => !!r.puuid && ctx.stars.has(r.puuid);
  const online = r => r.bucket !== 'offline';
  function presence(r) {
    if (r.bucket === 'ingame') return ['游戏中', r.queue].filter(Boolean).join(' · ');
    if (r.availability === 'dnd') return '请勿打扰';
    if (r.availability === 'mobile') return '手机在线';
    return ({ online:'在线', away:'离开', offline:'离线' })[r.bucket] || '未知';
  }
  function loading(host, owner) {
    pendingScope = owner;
    if (!enabled()) return false;
    if (ctx?.owner !== owner || !$('gpRoster')) {
      ctx = null;
      host.innerHTML = '<div class="gp-card gp-empty" role="status">正在读取好友列表…</div>';
    } else {
      $('gpRoster').setAttribute('aria-busy','true');
      $('gpCount').textContent = '正在刷新…';
    }
    return true;
  }
  function friends(host, rows, owner) {
    if (!enabled() || owner !== scope()) return false;
    if (!rows?.length) {
      ctx = null;
      const text = rows == null ? '暂时无法读取好友，请确认游戏客户端已连接。' : '好友列表为空';
      host.innerHTML = `<div class="gp-card gp-empty" role="status">${text}${button('reload','重新读取')}</div>`;
      return true;
    }
    const {key,region} = account();
    const notes = key ? read('desk.v1:' + key + ':friends', []) : [];
    const keep = ctx?.owner === owner && !!$('gpRoster');
    ctx = { ...(keep ? ctx : preferences(key)), key, owner, region, rows: window.PoroFriends.group(rows).flatMap(g => g.rows),
      notes: new Map(Array.isArray(notes) ? notes.filter(e => Array.isArray(e) && e.length === 2) : []) };
    if (!keep) {
      host.innerHTML = `<div class="gp-roster" id="gpRoster">
        <section class="gp-card gp-directory">
          <div class="gp-head"><h3>我的好友</h3><small id="gpCount" aria-live="polite"></small>${button('reload','刷新')}</div>
          <div class="gp-search">
            <input type="search" id="gpQuery" maxlength="64" aria-label="搜索好友昵称、标签或备注" placeholder="搜索昵称、标签或备注">
            <div class="gp-actions" role="group" aria-label="好友筛选">${Object.entries(filters).map(([k,v]) => button(k,v)).join('')}</div>
          </div>
          <div id="gpList" aria-label="好友列表"></div>
        </section>
        <article class="gp-card gp-detail" id="gpDetail" tabindex="-1" aria-label="好友资料"></article>
      </div>`;
      $('gpQuery').value = ctx.q;
    }
    $('gpRoster').removeAttribute('aria-busy');
    renderList(!keep);
    return true;
  }
  function renderList(reveal = false) {
    const list = $('gpList');
    if (!list || !ctx) return;
    const q = ctx.q.trim().toLowerCase();
    const visible = ctx.rows.filter(r => {
      if (ctx.filter === 'online' && !online(r) || ctx.filter === 'starred' && !isStar(r)) return false;
      return !q || (r.name + r.tagLine + ' ' + (ctx.notes.get(r.puuid)?.note || '')).toLowerCase().includes(q);
    });
    const current = visible.find(r => uid(r) === ctx.selected) || visible[0];
    if (!ctx.selected && current) ctx.selected = uid(current);
    ctx.current = current;
    ctx.visible = visible;
    $('gpCount').textContent = q || ctx.filter !== 'all' ? `${visible.length} / ${ctx.rows.length} 人`
      : `${ctx.rows.filter(online).length} / ${ctx.rows.length} 在线`;
    for (const b of $('gpRoster').querySelectorAll('.gp-search button')) {
      b.setAttribute('aria-pressed', String(b.dataset.gp === ctx.filter));
    }
    const oldTop = list.scrollTop;
    const focused = document.activeElement?.closest?.('#gpList button');
    list.innerHTML = visible.map((r,i) =>
      `<button type="button" class="gp-friend" data-gp="choose" data-index="${i}" aria-controls="gpDetail"
        title="${esc(r.name + r.tagLine)}" aria-pressed="${current === r}">
        ${window.PoroFriends.portrait(r, r.bucket)}
        <span class="gp-who"><b>${esc(r.name)}<small>${esc(r.tagLine)}</small></b><small>${esc(presence(r))}</small></span>
        ${isStar(r) ? `<span class="gp-star" aria-label="已关注">${star}</span>` : ''}
      </button>`).join('') || `<div class="gp-empty">没有符合条件的好友${button('clear','清除筛选')}</div>`;
    list.scrollTop = reveal ? 0 : oldTop;
    const selected = list.querySelector('[aria-pressed="true"]');
    if (selected && reveal) list.scrollTop = selected.offsetTop - list.clientHeight / 2 + selected.clientHeight / 2;
    if (focused) selected?.focus({preventScroll:true});
    renderDetail();
  }

  function renderDetail() {
    const detail = $('gpDetail');
    if (!detail || !ctx || ctx.owner !== scope()) return;
    const r = ctx.current;
    if (!r) {
      detail.innerHTML = '<div class="gp-empty">选择好友后可查看资料和同队记录</div>';
      return;
    }
    const h = history();
    const own = h.self && h.owner === account().me && h.games.length > 0;
    const shared = own && r.puuid ? samples(h.games,r.puuid,h.owner) : [];
    const s = stats(shared);
    const note = ctx.notes.get(r.puuid)?.note;
    const watch = r.puuid && ctx.key ?
      button('watch',star + (isStar(r) ? '已关注' : '关注'),`aria-pressed="${isStar(r)}" title="收藏到本机的已关注列表，不改变上线提醒"`) : '';
    const status = [regionName(ctx.region),presence(r),r.bucket === 'ingame' && r.since != null ?
      (r.since === 0 ? '刚刚更新' : '状态更新于 ' + r.since + ' 分钟前') : ''].filter(Boolean).join(' · ');
    const available = own && !!r.puuid;
    detail.innerHTML = `<div class="gp-head gp-person">
      ${window.PoroFriends.portrait(r,r.bucket)}
      <div class="gp-who"><h2>${esc(r.name + r.tagLine)}</h2><small>${esc(status)}</small></div>${watch}</div>
      <div class="gp-body">
        <div class="gp-actions">
          ${r.puuid ? button('record','查看战绩') : '<small>该好友暂未提供玩家标识</small>'}
          ${r.canSpectate && r.puuid ? button('spectate','旁观') : ''}
          ${r.bucket === 'ingame' && r.championId ? button('champ',face('',window.champImg?.(r.championId)) + esc(window.poroChampNameOf?.(r.championId) || '当前英雄'), `data-hero="${r.championId}"`) : ''}
        </div>
        <div class="gp-together">
          <div class="gp-line">${stat('同队场次',available ? shared.length + ' 场' : '—')}${stat('同队胜率',pct(s.wr),s.wr == null ? '' : s.wr >= .5 ? 'gp-win' : 'gp-loss')}</div>
          ${s.known ? `<div class="gp-meter"><i style="width:${pct(s.wr)}"></i></div>` : ''}
          <div class="gp-line"><small>${available ? `基于我的 ${h.games.length} 场已加载战绩` : '加载自己的战绩后可查看同队数据'}</small>
            ${s.known ? `<small>${s.wins} 胜 ${s.known-s.wins} 负</small>` : !own ? button('self','查看我的战绩') : ''}</div>
        </div>
        ${note ? `<div class="gp-note"><b>好友备注</b><p>${esc(note)}</p></div>` : ''}
      </div>
      ${shared.length ? `<div class="gp-head"><h3>同队时使用的英雄</h3></div>${heroes(shared)}` : ''}`;
  }
  function friendAction(key, b) {
    if (key === 'reload') return window.PoroFriends.refresh(true);
    if (!ctx || ctx.owner !== scope()) return window.PoroFriends.refresh(true);
    if (Object.hasOwn(filters,key) || key === 'clear') {
      if (key === 'clear') { ctx.q = $('gpQuery').value = ''; $('gpQuery').focus(); }
      ctx.filter = key === 'clear' ? 'all' : key;
      save(); renderList(true); return;
    }
    if (key === 'choose') {
      const r = ctx.visible[Number(b.dataset.index)];
      if (!r) return;
      ctx.selected = uid(r); ctx.current = r; save();
      $('gpList').querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
      b.setAttribute('aria-pressed','true');
      renderDetail();
      if ($('gpRoster').clientWidth < 670) {
        $('gpDetail').focus({preventScroll:true});
        $('gpDetail').scrollIntoView({block:'nearest'});
      }
      return;
    }
    const r = ctx.current;
    if (!r?.puuid) return;
    if (key === 'watch') {
      if (!ctx.key) return;
      if (isStar(r)) ctx.stars.delete(r.puuid); else ctx.stars.add(r.puuid);
      save(); renderList();
      ($('gpDetail').querySelector('[data-gp="watch"]') || $('gpQuery')).focus({preventScroll:true});
    }
    if (key === 'record') window.PoroFriends.openProfile(b,r.puuid,r.name + r.tagLine);
    if (key === 'spectate' && r.canSpectate) window.PoroFriends.spectate(b,r.puuid);
  }
  function memoryTab() {
    const friendsOpen = !$('friendHub').hidden;
    const name = friendsOpen ? 'friends' : $('recentPlayersPanel').hidden ? 'memory' : 'recent';
    $('page-blacklist').classList.toggle('gp-friends-open',friendsOpen);
    if (enabled()) window.dispatchEvent(new CustomEvent('glacier-memory-tab', { detail:name }));
    clearInterval(timer);
    if (enabled() && friendsOpen && $('page-blacklist').classList.contains('active')) {
      timer = setInterval(() => {
        if (!document.hidden && pendingScope !== scope()) window.PoroFriends.refresh(true);
      }, 1200);
    }
  }
  function sync() {
    memoryTab();
    if (!enabled()) return;
    summary(false);
    summary(true);
  }
  window.PoroGlacierPlayers = { scope, loading, friends };
  window.addEventListener('poro:scope-changed', () => {
    if (!enabled()) return;
    $('gpProfile')?.remove();
    $('gpGrowth')?.remove();
    if (pendingScope !== scope()) {
      ctx = null;
      $('gpRoster')?.remove();
      if (!$('friendHub').hidden && $('page-blacklist').classList.contains('active')) window.PoroFriends.refresh(true);
    }
    sync();
  });
  document.addEventListener('input', e => {
    if (!enabled() || e.target.id !== 'gpQuery' || !ctx || ctx.owner !== scope()) return;
    ctx.q = e.target.value;
    save(); renderList(true);
  });
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-gp]');
    if (!b || !enabled()) return;
    const key = b.dataset.gp;
    if (key === 'growth') return window.switchPage('growth');
    if (key === 'friends') { window._pmTab = 'friends'; return window.switchPage('blacklist'); }
    if (key === 'self') return window.backToMe?.();
    if (key === 'refreshGrowth') return $('page-growth').querySelector('.growth-refresh')?.click();
    if (key === 'champ') return window.PoroGlacierHeroes?.open(+b.dataset.hero);
    if (key === 'dmg' || key === 'kp') {
      metric = key;
      $('gpChart').innerHTML = chart(samples(history().games,history().owner));
      $('gpChart').querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
      return;
    }
    friendAction(key,b);
  });
  document.addEventListener('error', e => {
    if (e.target.classList?.contains('gp-image')) e.target.remove();
  },true);
  const tabs = new MutationObserver(sync);
  for (const name of ['profile','growth','blacklist']) tabs.observe($('page-' + name),{attributes:true,attributeFilter:['class']});
  for (const id of ['friendHub','recentPlayersPanel']) tabs.observe($(id),{attributes:true,attributeFilter:['hidden']});
  for (const [panel,growth] of [['profilePanel',false],['growthPanel',true]]) {
    new MutationObserver(() => summary(growth)).observe($(panel),{childList:true});
  }
  new MutationObserver(() => {
    sync();
    if (!$('friendHub').hidden) window.PoroFriends.refresh(true);
  }).observe(document.documentElement,{attributes:true,attributeFilter:['data-glacier']});
  sync();
})();
