(function glacierHeroes() {
  'use strict';
  const byId = id => document.getElementById(id);
  const page = byId('page-champions'), grid = byId('championGrid'), search = byId('championSearch');
  const hex = byId('page-hex');
  if (!page || !grid || !search || !hex) return;
  const active = () => document.documentElement.dataset.glacier === 'on';
  const esc = escapeHtml;
  const btn = (key, text, extra = '') => `<button type="button" class="gh-button" data-gh="${key}" ${extra}>${esc(text)}</button>`;
  const rate = v => Number.isFinite(v) && v >= 0 && v <= 1 ? (v * 100).toFixed(1) + '%' : '—';
  const portrait = c => `<img class="gh-portrait" loading="lazy" decoding="async" alt="" src="${esc(champImg(c.id))}" ${champIconAttrs(c.id, c.name)}>`;
  const label = c => [c.name, c.title && c.title !== c.name ? c.title : ''].filter(Boolean).join(' · ');
  const titleFor = c => [c.name, c.title, c.id, c.key].map(s => String(s || '').trim().toLowerCase());
  const dictionary = () => Object.entries(allChampions || {}).filter(([,c]) => c && +c.key > 0)
    .map(([id,c]) => ({ ...c, id, cid: +c.key }));
  let selected = 0, incoming = '', table = false, mounted = false, restoreList = 0;
  let userSelection = false, previousFilter = '';
  let heroes = [], games = [], signature = '', dialog, playerSample = null;
  const tools = document.createElement('div');
  tools.className = 'gh-tools';
  tools.innerHTML = `<div class="gh-switch" role="group" aria-label="英雄库视图">${btn('portraits','英雄头像')}${btn('ranking','分路排行')}</div>
    <button type="button" class="gh-button gh-route" data-pf-routes>我的玩法</button>
    <details class="gh-mastery"><summary>我的熟练度与挑战</summary></details>`;
  const mastery = byId('masteryPanel'), routes = page.querySelector('.pf-route-row');
  const librarySearch = search.getAttribute('placeholder');

  // Use the loaded profile's identity and region. Never fall back to team slot 1.
  function sample() {
    const owner = homeGamesOwner;
    const mine = typeof cachedSummoner !== 'undefined' && cachedSummoner?.puuid;
    const wanted = typeof profileOverride !== 'undefined' && profileOverride?.puuid;
    const ready = owner && (wanted ? wanted === owner : homeGamesOwnerIsSelf && (!mine || mine === owner));
    const seen = new Set(), rows = [], counts = new Map();
    if (ready && Array.isArray(homeGamesData)) for (const game of homeGamesData) {
      if (!game || game.pendingSettlement || !game.gid) continue;
      const key = [game.platformId || '',game.gid].join(':');
      const p = findProfileParticipant(game, {puuid: owner});
      if (seen.has(key) || !p?.championId || p.wasRemake || typeof p.win !== 'boolean') continue;
      seen.add(key);
      const id = normalizeChampId(p.championId);
      rows.push({ game, p, id });
      counts.set(id, (counts.get(id) || 0) + 1);
    }
    rows.sort((a,b) => (b.game.time || 0) - (a.game.time || 0));
    return { owner: ready ? owner : null, name: ready ? (homeGamesOwnerLabel || (homeGamesOwnerIsSelf ? '我' : '当前玩家')) : '', rows, counts };
  }

  function buildLibrary(filter, role) {
    const lanes = new Map();
    const add = (id, position) => {
      if (!ROLES.includes(position) || position === 'all') return;
      if (!lanes.has(id)) lanes.set(id,new Set());
      lanes.get(id).add(position);
    };
    for (const item of opggPosList) add(+item.championId,item.position);
    for (const {id,game,p} of playerSample.rows) if (hasRealPositions(game)) add(id,POS_MAP[p.position]);
    const query = String(filter).trim().toLowerCase();
    return dictionary().map(c => ({...c, positions: [...(lanes.get(c.cid) || [])], n: playerSample.counts.get(c.cid) || 0}))
      .filter(c => (role === 'all' || c.positions.includes(role)) && (!query || titleFor(c).some(v => v.includes(query))))
      .sort((a,b) => b.n-a.n || (a.name || '').localeCompare(b.name || '', 'zh-CN'));
  }

  function gameButton({game, p}, index) {
    const kda = ['k','d','a'].map(k => p.compareMissing?.includes(k) || !Number.isFinite(p[k]) ? '—' : p[k]).join(' / ');
    const mode = game.mode || '其他模式', time = game.time ? timeAgo(game.time) : '—';
    return `<button class="gh-match" type="button" data-gh="game" data-index="${index}" title="查看战报 · ${esc(mode)} · ${esc(time)}">
      <b class="${p.win ? 'gh-win' : 'gh-loss'}">${p.win ? '胜利' : '失败'}</b>
      <span>${esc(mode)}<small>${esc(time)}${game.dur ? ' · '+esc(fmtTime(game.dur)) : ''}</small></span>
      <strong>${kda}</strong><span aria-hidden="true">›</span></button>`;
  }

  function itemMarkup(id) {
    const name = allItems?.[id]?.name || '装备 ' + id;
    return `<span class="gh-item" title="${esc(name)}" aria-label="${esc(name)}"><span aria-hidden="true">${esc(name.slice(0,1))}</span>
      <img alt="" loading="lazy" decoding="async" onerror="this.hidden=true" src="${esc(CDN)}/${esc(version)}/img/item/${id}.png"></span>`;
  }

  function detail(c, reveal) {
    const box = grid.querySelector('.gh-detail');
    if (!box || !c) return;
    selected = c.cid;
    games = playerSample.rows.filter(r => r.id === selected);
    const won = games.filter(r => r.p.win).length;
    const items = (games[0]?.p.items || []).map(Number).filter(id => Number.isSafeInteger(id) && id > 0).slice(0,7);
    const tags = [...c.positions, ...(c.tags || []).map(t => ROLE_MAP[t] || t)];
    const owner = playerSample.owner ? `${esc(playerSample.name)} · 近 ${playerSample.rows.length} 场 · 全模式` : '暂无已加载的战绩';
    const action = typeof hexRecommendContext !== 'undefined' && hexRecommendContext.isHex ? '当前对局强化' : '适配强化';
    const hasSample = !!playerSample.rows.length;
    const html = `<div class="gh-identity">${portrait(c)}<div><h3>${esc(c.name)}</h3>
      <span>${esc([c.title !== c.name ? c.title : '',...new Set(tags)].filter(Boolean).join(' · '))}</span></div></div>
      <div class="gh-actions">${btn('more','技能与皮肤')}${btn('hex',action)}<button type="button" class="gh-button" data-pf-routes="${selected}">我的玩法</button></div>
      <div class="gh-body">
        <div class="gh-owner">${owner}</div>
        <div class="gh-numbers"><span>出场<strong>${hasSample ? games.length+' 场' : '—'}</strong></span>
          <span>胜负<strong>${games.length ? won+' 胜 '+(games.length-won)+' 负' : '—'}</strong></span>
          <span>胜率<strong>${games.length ? Math.round(won*100/games.length)+'%' : '—'}</strong></span></div>
        ${games.length ? `<div class="gh-meter" aria-hidden="true"><i style="width:${won*100/games.length}%"></i></div>` : ''}
        <h4>上次出装</h4>
        ${items.length ? `<div class="gh-items">${items.map(itemMarkup).join('')}</div>
          <p>${items.map(id => esc(allItems?.[id]?.name || '装备 '+id)).join(' · ')}</p>` : '<p>暂无出装记录</p>'}
        <h4>近期战绩</h4>
        ${games.length ? games.slice(0,5).map(gameButton).join('') :
          `<p>${hasSample ? '最近的对局中没有使用这位英雄。' : '载入玩家战绩后，这里会显示该英雄的对局。'}</p>`}
      </div>`;
    if (box._ghContent !== html) {
      box.innerHTML = html;
      box._ghContent = html;
      box.scrollTop = 0;
    }
    for (const b of grid.querySelectorAll('[data-cid]')) {
      const current = Number(b.dataset.cid) === selected;
      b.setAttribute('aria-pressed',String(current));
      if (current && reveal && grid.clientWidth > 720) b.scrollIntoView({block:'nearest'});
    }
    if (reveal && grid.clientWidth <= 720) {
      box.focus({preventScroll:true});
      box.scrollIntoView({block:'start'});
    }
  }

  function render(filter, role) {
    if (!mounted) return false;
    byId('roleFilters')?.querySelectorAll('[data-role]').forEach(b => {
      const selectedRole = b.dataset.role === role;
      b.classList.toggle('active', selectedRole);
      b.setAttribute('aria-pressed', String(selectedRole));
    });
    tools.querySelector('[data-gh="portraits"]').setAttribute('aria-pressed',String(!table));
    tools.querySelector('[data-gh="ranking"]').setAttribute('aria-pressed',String(table));
    grid.classList.toggle('gh-library', !table);
    if (table) {
      signature = '';
      if (opggPosList.length) return false;
      grid.innerHTML = `<div class="gh-empty">暂未获得分路排行。${btn('portraits','浏览全部英雄')}</div>`;
      return true;
    }
    playerSample = sample();
    observedData = homeGamesData;
    observedOwner = homeGamesOwner;
    observedCount = homeGamesData?.length;
    heroes = buildLibrary(filter, role);
    const pending = incoming && heroes.find(c => titleFor(c).includes(incoming));
    const chosen = pending || (userSelection && heroes.find(c => c.cid === selected)) || heroes[0];
    if (pending) userSelection = true;
    if (heroes.length) incoming = '';
    const key = [filter,role,version,heroes.map(c => c.cid+':'+c.n).join(',')].join('|');
    if (!chosen) {
      const empty = !Object.keys(allChampions).length;
      const note = empty ? '英雄资料尚未载入' : !filter && !opggPosList.length ? '暂无这一位置的分路数据' : '没有匹配的英雄';
      grid.innerHTML = `<div class="gh-empty">${note}${empty ? btn('reload','重新加载') : btn('reset','显示全部英雄')}</div>`;
      signature = '';
      return true;
    }
    if (key !== signature || !grid.querySelector('.gh-detail')) {
      const queryKey = JSON.stringify([filter,role]);
      const keep = queryKey === previousFilter ? (grid.querySelector('.gh-list')?.scrollTop ?? restoreList) : 0;
      previousFilter = queryKey;
      grid.innerHTML = `<section class="gh-picks"><div class="gh-caption"><b>${heroes.length} 位英雄</b>
        <small>${!opggPosList.length ? '分路仅取自近期排位与匹配' : playerSample.rows.length ? '近期常用优先' : '按名称排序'}</small></div>
        <div class="gh-list" aria-label="英雄列表">${heroes.map(c =>
          `<button type="button" class="gh-tile" data-cid="${c.cid}" title="${esc(label(c))}" aria-label="${esc(label(c))}">${portrait(c)}
            <span>${esc(c.name)}</span>${c.n ? `<small>${c.n} 场</small>` : ''}</button>`).join('')}</div></section>
        <section class="gh-detail" aria-label="英雄详情" tabindex="-1"></section>`;
      grid.querySelector('.gh-list').scrollTop = pending ? 0 : keep;
      signature = key;
      restoreList = 0;
    }
    detail(chosen, !!pending);
    return true;
  }

  function open(id) {
    if (!active()) return false;
    const key = String(id || '').trim().toLowerCase();
    incoming = /^\d+$/.test(key) ? String(normalizeChampId(key)) : key;
    const dict = dictionary();
    if (dict.length && !dict.some(c => titleFor(c).includes(incoming))) {
      incoming = '';
      window.showToast?.('暂时没有这位英雄的资料');
      return false;
    }
    currentRole = 'all';
    search.value = '';
    table = false;
    window.switchPage('champions');
    return true;
  }

  // Reuse the game's normalized match report. Keep the library, lane and scroll
  // offsets mounted underneath it. No home filters or pagination are changed.
  function report(row, trigger) {
    if (!row || !playerSample.owner || sample().owner !== playerSample.owner) { renderChampionGrid(); return; }
    const {game} = row;
    dialog = document.createElement('dialog');
    dialog.className = 'gh-report';
    dialog.setAttribute('aria-label','近期战报');
    dialog.innerHTML = `<header><strong>${esc(game.mode || '对局')} · ${esc(timeAgo(game.time))}</strong>${btn('back','返回英雄库','autofocus')}</header>
      <div class="og-game-detail"></div>`;
    document.body.append(dialog);
    const instance = dialog, pane = instance.querySelector('.og-game-detail');
    instance.addEventListener('close',() => {
      instance.remove();
      if (dialog === instance) dialog = null;
      if (trigger.isConnected && page.classList.contains('active')) trigger.focus({preventScroll:true});
    },{once:true});
    instance.querySelector('[data-gh="back"]').onclick = () => instance.close();
    instance.showModal();
    try {
      renderOpggGameDetail(game,pane,{platformId:game.platformId});
      applyMatchPremadeBadges(pane,resolveMatchPremadeGroups(game.participants,[],3),false);
    } catch (error) {
      pane.textContent = '这场对局的战报暂时无法显示。';
      console.warn('英雄库战报',error);
    }
  }

  page.addEventListener('click', async event => {
    if (!active()) return;
    const target = event.target.closest('button[data-cid],button[data-gh]');
    if (!target) return;
    if (target.dataset.cid) {
      userSelection = true;
      return detail(heroes.find(c => c.cid === +target.dataset.cid),true);
    }
    const c = heroes.find(hero => hero.cid === selected);
    switch (target.dataset.gh) {
      case 'game': return report(games[+target.dataset.index],target);
      case 'more': if (c) showChampionDetail(c.id); return;
      case 'hex':
        if (c && !hexRecommendContext.isHex) setHexManualChampion(c.cid);
        window.switchPage('hex');
        hex.querySelector('.hex-champ-picker')?.scrollIntoView({block:'nearest'});
        return;
      case 'ranking': case 'portraits':
        if (!table) restoreList = grid.querySelector('.gh-list')?.scrollTop || 0;
        table = target.dataset.gh === 'ranking';
        break;
      case 'reset': search.value = ''; currentRole = 'all'; break;
      case 'reload':
        target.disabled = true;
        try { await ensureHexChampDict(); } finally { target.disabled = false; }
        break;
      default: return;
    }
    renderChampionGrid();
  });

  // The reader keeps a temporary shortlist. It does not write to the game
  // selection or the separate in-game offer comparison tool.
  let level = '', picks = [], augRows = [], pub = null, augScope = '', hexKey = '';
  const reader = document.createElement('div');
  reader.className = 'gh-hex';
  const filters = ['','白银','黄金','棱彩'];
  reader.innerHTML = `<div class="gh-caption"><div class="gh-switch" role="group" aria-label="强化稀有度">${
    filters.map((v,i) => btn('rarity',v || '全部',`data-level="${i}"`)).join('')
  }</div><small></small></div><div class="gh-choice" aria-live="polite"></div>`;
  const folds = [];
  function fold(node, text) {
    if (!node) return;
    const wrap = document.createElement('details');
    wrap.className = 'gh-fold';
    wrap.innerHTML = `<summary>${esc(text)}</summary>`;
    node.before(wrap);
    wrap.append(node);
    folds.push(wrap);
  }

  function reliableCombo(row, data) {
    // The existing reader treats 3,000 as the minimum non-low-confidence
    // sample. Only use fresh, complete rates from the current release.
    return !!(data && !data.stale && Array.isArray(row?.augmentIds) && row.augmentIds.length >= 2
      && typeof row.winRate === 'number' && row.winRate >= 0 && row.winRate <= 1
      && Number.isFinite(+row.games) && augmentSampleConfidence(0,+row.games).level !== 'low');
  }
  const augIds = row => row.sourceIds?.length ? row.sourceIds : [row.id];
  function augText(row) {
    const text = augIds(row).map(id => hexAugMeta[id]?.desc || BUNDLED_AUG_DESC[id]).find(Boolean);
    return text ? String(text).replace(/<br\s*\/?>/ig,' ').replace(/<[^>]+>/g,'').trim() : '暂无效果说明';
  }
  function selectedRows() {
    return picks.map(id => augRows.find(row => row.id === id)).filter(Boolean);
  }
  function syncPicks() {
    const chosen = selectedRows(), choice = reader.querySelector('.gh-choice');
    const buttons = byId('hexList').querySelectorAll('[data-aug-key]');
    for (const b of buttons) {
      const yes = picks.includes(+b.dataset.augKey);
      if (b.getAttribute('aria-pressed') !== String(yes)) {
        b.setAttribute('aria-pressed', String(yes));
        b.querySelector('.gh-mark').textContent = yes ? '已选' : '＋';
      }
      const disabled = !yes && chosen.length >= 3;
      if (b.disabled !== disabled) b.disabled = disabled;
    }
    const reliable = (pub?.augmentCombinations || []).filter(row =>
      chosen.length >= 2 && reliableCombo(row,pub) && row.augmentIds.length === chosen.length &&
      chosen.every(a => augIds(a).some(id => row.augmentIds.some(x => +x === +id)))
    ).sort((a,b) => b.games - a.games)[0];
    const caption = reader.querySelector('.gh-caption small');
    caption.textContent = chosen.length ? `已选 ${chosen.length} / 3` : '选择最多 3 项查看搭配';
    choice.hidden = !chosen.length;
    if (!chosen.length) { choice.replaceChildren(); return; }
    const plans = chosen.map(row => window.PoroPlayModel?.route?.({
      row,champ:hexBrowseChampion(),data:pub,items:allItems,version
    })).filter(plan => plan?.rule);
    const direction = [...new Set(plans.map(plan => plan.title))].join(' · ');
    const combo = chosen.length < 2 ? '再选一项可查看组合样本' :
      reliable ? `组合胜率 ${rate(reliable.winRate)} · ${Number(reliable.games).toLocaleString('zh-CN')} 场 · 综合轮次` : '暂无可信的组合样本';
    choice.innerHTML = `<div class="gh-actions">${chosen.map(r =>
      btn('remove',r.name+' ×',`data-remove="${r.id}" aria-label="移除${esc(r.name)}"`)).join('')}${btn('clear','清空')}</div>
      <details><summary>查看完整效果</summary>${chosen.map(row => `<p><b>${esc(row.name)}</b>　${esc(augText(row))}</p>`).join('')}</details>
      ${direction ? `<p>搭配方向　${esc(direction)}</p>` : ''}
      <p>${esc(combo)}</p>`;
  }

  // Rarity only changes visibility. Keep loaded icons, search and selections intact.
  function applyRarity(el) {
    for (const b of reader.querySelectorAll('[data-level]')) {
      b.setAttribute('aria-pressed', String(filters[b.dataset.level] === level));
    }
    let count = 0;
    for (const b of el.querySelectorAll('.gh-aug')) {
      const hide = !!level && b.dataset.rarity !== level;
      if (b.hidden !== hide) b.hidden = hide;
      if (!hide) count++;
    }
    const empty = el.querySelector('.gh-empty');
    if (empty) empty.hidden = count > 0;
  }
  function renderAugments(el, rows, heroId, data, stage, query) {
    if (!mounted) return false;
    const scope = [heroId,window._myPuuid || ''].join('|');
    if (scope !== augScope) { picks = []; augScope = scope; }
    const valid = !!(heroId && data && (!data.championId || +data.championId === +heroId) &&
      (!data.scope || data.scope === hexDataScope));
    pub = valid ? data : null;
    augRows = rows.filter(row => Number.isSafeInteger(row.id) && row.id > 0 && row.name && !row.name.startsWith('未知 #'));
    picks = selectedRows().map(row => row.id);
    const needle = String(query || '').trim().toLowerCase();
    const visible = augRows.filter(row => !needle || row.name.toLowerCase().includes(needle));
    const stats = byId('hexStats');
    const stageRows = stage === 'all' ? pub?.augments : pub?.augmentStages?.[stage];
    const stageName = stage === 'all' ? '综合' : `第 ${stage} 轮`;
    if (stats && !heroId) stats.textContent = '浏览强化效果 · 选择英雄后查看胜率与出装';
    else if (stats && pub && !Object.keys(stageRows || {}).length) stats.textContent = `${stageName}暂无统计 · 仅展示效果和个人记录`;
    const guides = byId('hexGuides')?.closest('.gh-fold');
    if (guides) guides.hidden = !heroId || !byId('hexGuides').childElementCount;
    const cards = visible.map(row => {
      const measurement = window.PoroPlayModel?.sample?.(row,pub,stage);
      const n = measurement?.n || 0;
      const info = n > 0 ? `${rate(measurement.wr / 100)} 胜率 · ${Number(n).toLocaleString('zh-CN')} 场` :
        row.heroGames ? `本英雄用过 ${row.heroGames} 次` : '暂无本轮统计';
      const img = row.icon ? `<img loading="lazy" decoding="async" alt="" src="${esc(row.icon)}" onerror="this.hidden=true">` : '';
      const result = heroId ? `<small>${esc(info)}${n && pub?.stale ? ' · 缓存' : ''}</small>` : '';
      const description = augText(row);
      return `<button type="button" class="gh-aug" data-aug-key="${row.id}" data-rarity="${esc(row.rarity || '')}" title="${esc(row.name + ' · ' + description)}">
        <span class="gh-aug-head">${img}<span><b>${esc(row.name)}</b><small>${esc(row.rarity || '强化')}${n && row.tier ? ' · '+esc(row.tier) : ''}</small></span><span class="gh-mark"></span></span>
        <span class="gh-effect">${esc(description)}</span>${result}</button>`;
    }).join('') + '<div class="gh-empty" hidden>没有匹配的强化</div>';
    if (hexKey !== cards || !el.classList.contains('gh-cards')) {
      el.innerHTML = cards;
      hexKey = cards;
      el.classList.add('gh-cards');
      el._poroMarkup = undefined;
      applyRarity(el);
    }
    syncPicks();
    return true;
  }
  hex.addEventListener('click',event => {
    if (!active()) return;
    const b = event.target.closest('button[data-gh],button[data-aug-key]');
    if (!b) return;
    if (b.dataset.gh === 'rarity') {
      level = filters[b.dataset.level] || '';
      return applyRarity(byId('hexList'));
    }
    if (b.dataset.gh === 'clear') picks = [];
    else {
      const id = Number(b.dataset.augKey || b.dataset.remove);
      if (picks.includes(id)) picks = picks.filter(x => x !== id);
      else if (picks.length < 3 && augRows.some(row => row.id === id)) picks.push(id);
    }
    syncPicks();
  });

  const advanced = document.createElement('details');
  advanced.className = 'gh-options';
  advanced.innerHTML = '<summary>浮窗设置与选择档案</summary>';
  const moved = [];
  function mount() {
    if (active() === mounted) return;
    mounted = active();
    if (mounted) {
      grid.before(tools);
      if (mastery) tools.querySelector('.gh-mastery').append(mastery);
      search.placeholder = '搜索名字、称号或英文名';
      search.setAttribute('aria-label', '搜索英雄');
      byId('hexList').before(reader);
      hex.querySelector('.hex-journal').before(advanced);
      for (const node of hex.querySelectorAll('.hex-page-desc,.hex-filter-overlay,.hex-journal')) {
        const slot = document.createComment('原始位置');
        node.before(slot);
        moved.push([slot,node]);
        advanced.append(node);
      }
      fold(byId('hexGuides'),'英雄数据、出装与强化组合');
      fold(byId('hexFitPanel'),'按强化查找适合的英雄');
      byId('hexSearch')?.setAttribute('aria-label','搜索强化名称');
      if (!byId('roleFilters')?.childElementCount) renderRoleFilters();
    } else {
      dialog?.close();
      if (mastery) (routes || grid).before(mastery);
      tools.remove();
      search.placeholder = librarySearch || '';
      grid.classList.remove('gh-library');
      for (const wrap of folds.splice(0)) wrap.replaceWith(wrap.lastElementChild);
      for (const [slot,node] of moved.splice(0)) slot.replaceWith(node);
      advanced.remove();
      reader.remove();
      byId('hexList').classList.remove('gh-cards');
      signature = hexKey = '';
      picks = [];
    }
    if (!mounted || page.classList.contains('active')) renderChampionGrid(search.value,currentRole);
    if (!mounted || hex.classList.contains('active')) renderHexList();
  }

  // A delayed profile load can finish while browsing the library. Observe
  // the existing view only while it is active, not on every game event.
  let observedData, observedOwner, observedCount;
  const refresh = new MutationObserver(() => {
    if (!mounted || !page.classList.contains('active') || table) return;
    if (observedData === homeGamesData && observedOwner === homeGamesOwner && observedCount === homeGamesData?.length) return;
    if (playerSample && sample().owner !== playerSample.owner) dialog?.close();
    renderChampionGrid();
  });
  function observeProfile() {
    refresh.disconnect();
    if (!mounted || !page.classList.contains('active')) { dialog?.close(); return; }
    const panel = byId('playerPanel');
    if (panel) refresh.observe(panel,{childList:true,subtree:true});
  }
  window.PoroGlacierHeroes = {active,render,open,reliableCombo,renderAugments};
  window.addEventListener('poro:scope-changed', () => {
    dialog?.close();
    picks = []; playerSample = null; games = []; heroes = [];
    selected = restoreList = 0; userSelection = false;
    signature = previousFilter = incoming = augScope = '';
    if (!mounted) return;
    grid.replaceChildren();
    if (page.classList.contains('active')) renderChampionGrid();
    syncPicks();
  });
  mount();
  observeProfile();
  new MutationObserver(observeProfile).observe(page,{attributes:true,attributeFilter:['class']});
  new MutationObserver(() => {mount();observeProfile();}).observe(document.documentElement,{attributes:true,attributeFilter:['data-glacier']});
})();
