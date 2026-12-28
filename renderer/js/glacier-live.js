(function glacierModule() {
  'use strict';
  // 只读展示。数据由 live.js 的本局渲染、逐人补全和离局三个入口交给本页。
  // 原卡片继续由现有代码维护，不复制其请求、推送、标记或出装逻辑。
  const roles = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
  const activePhases = ['ChampSelect', 'GameStart', 'InProgress', 'PRACTICETOOL'];
  const root = document.getElementById('page-live');
  const area = document.getElementById('liveGameArea');
  if (!root || !area) return;
  const panel = document.createElement('section');
  panel.id = 'glacierLive';
  panel.setAttribute('aria-label', '实时对局概览');
  root.insertBefore(panel, area);
  const switcher = document.createElement('button');
  switcher.id = 'glacierLiveSwitch';
  switcher.type = 'button';
  switcher.className = 'pu3-live-btn';
  switcher.setAttribute('aria-controls', 'glacierLive liveGameArea');

  const templates = new WeakMap();
  let roster = [], rows = [], account = '', session = null, selected = '', own = '', canBuild = false;
  let cards = false, view = '', offlineSelf = null, structure = '', idlePhase = '';
  const esc = value => escapeHtml(String(value ?? ''));
  const phase = () => window._gameflowPhase || '';
  const snapshot = () => window.poroSession?.snapshot?.() || {};
  const scope = state => JSON.stringify([state.accountPuuid || '', state.platformId || '']);
  const playerName = p => p.name || (p.puuid && typeof nameCache !== 'undefined' && nameCache[p.puuid])
    || (p.puuid?.includes('#') && p.puuid.split('#')[0]) || '未知玩家';
  const isMe = p => !!(own && p.puuid === own);
  const lane = p => {
    for (const value of [p.boardPosition, p.position, p.assignedPosition, p.teamPosition]) {
      const key = normalizeLiveRole(String(value || '').trim());
      if (key === 'BOT') return 'BOTTOM';
      if (roles.includes(key)) return key;
    }
    return '';
  };
  const identity = (p, i) => p.puuid ? 'u:' + p.puuid : p.boardSeat != null
    ? `s:${p.team}:${p.boardSeat}` : `i:${p.team}:${p.name || ''}:${p.championId || 0}:${i}`;

  // 对局数据里没给位置或位置重复时，不能猜测对线关系。
  function pairTeams(data, self) {
    const myTeam = Number(data.find(p => self && p.puuid === self)?.team);
    const left = myTeam === 200 ? 200 : 100;
    const indexed = data.map((p, i) => ({ p, i, role: lane(p) }));
    const teams = [left, 300 - left].map(t => indexed.filter(o => Number(o.p.team) === t));
    const unknown = indexed.filter(o => ![100, 200].includes(Number(o.p.team)));
    const aligned = teams.some(t => t.length) && teams.every(t =>
      t.every(x => x.role) && new Set(t.map(x => x.role)).size === t.length);
    const lines = aligned
      ? roles.map(role => ({ role, pair: teams.map(t => t.find(x => x.role === role)) }))
      : Array.from({ length: Math.max(...teams.map(t => t.length)) }, (_, i) => ({
          role: '', pair: teams.map(t => t[i])
        }));
    for (const item of unknown) lines.push({ role: '', unknown: true, pair: [item, null] });
    return { lines, aligned, known: myTeam === 100 || myTeam === 200, left, teams };
  }

  function metrics(p) {
    const all = Array.isArray(p.recent) ? p.recent.filter(Boolean) : [];
    const games = all.filter(g => [true, false, 'Win', 'Fail', 'Loss'].includes(g.win));
    const wins = games.filter(g => g.win === true || g.win === 'Win').length;
    const n = games.length;
    const valid = v => v !== null && v !== undefined && v !== '' && Number.isFinite(+v) && +v >= 0;
    const complete = n && games.every(g => [g.k, g.d, g.a].every(valid));
    const sum = key => games.reduce((total, g) => total + Number(g[key]), 0);
    const wr = n ? Math.round(wins * 100 / n) : null;
    const played = n && Number(p.championId) > 0 && games.every(g => Number(g.champId) > 0)
      ? games.filter(g => +g.champId === +p.championId).length : null;
    return {
      n, wins, games, played, rate: wr == null ? '—' : wr + '%',
      tone: wr == null ? '' : wr >= 55 ? 'good' : wr <= 45 ? 'poor' : '',
      kda: complete ? ((sum('k') + sum('a')) / Math.max(1, sum('d'))).toFixed(1) : '—',
      sample: n ? `近 ${n} 场` : p.recentSettled ? '暂无战绩' : '同步中',
      count: played == null ? '—' : `${played} 场`
    };
  }

  function hero(id) {
    const champ = champOfLive(id);
    const name = champ?.name || (Number(id) > 0 ? '未知英雄' : '待选英雄');
    const icon = champ?.id
      ? `<img class="glv-icon" alt="" src="${esc(champImg(champ.id))}" ${champIconAttrs(champ.id, name)}>`
      : '<span class="glv-icon glv-blank" aria-hidden="true">?</span>';
    return { name: esc(name), icon };
  }

  function write(el, html) {
    if (templates.get(el) === html) return;
    templates.set(el, html);
    const target = el.contains(document.activeElement) ? document.activeElement?.dataset.glAction : '';
    el.innerHTML = html;
    if (target) el.querySelector(`[data-gl-action="${target}"]`)?.focus({ preventScroll: true });
  }
  function action(key, label, style = '') {
    return `<button type="button" data-gl-action="${key}" class="glv-action ${style}">${label}</button>`;
  }
  function switchView() {
    const old = view === 'board' ? '全员卡片' : '我的卡片';
    const modern = view === 'board' ? '对位概览' : '返回概览';
    const available = view === 'board' || !!offlineSelf;
    if (!available) cards = false;
    switcher.hidden = !available;
    const label = cards ? modern : old;
    if (switcher.textContent !== label) switcher.textContent = label;
    panel.dataset.cards = cards ? 'on' : 'off';
    if (cards) window.scheduleLiveRowAlignment?.();
  }

  function personHtml(item, matched) {
    const p = item.p, h = hero(p.championId), m = metrics(p);
    const me = isMe(p) ? '<span class="glv-me">我</span>' : '';
    const role = !matched && item.role ? ` · ${LIVE_ROLE_LABELS[item.role]}` : '';
    const name = esc(playerName(p));
    const title = [name, h.name, esc(p.rank || ''), m.sample, `胜率 ${m.rate}`, `KDA ${m.kda}`, `本英雄 ${m.count}`].filter(Boolean).join(' · ');
    return `<span class="glv-id" title="${title}">${h.icon}<span class="glv-names">
      <span class="glv-nick"><b>${name}</b>${me}</span><small>${h.name}${role}</small></span></span>
      <span class="glv-pick"><b>${esc(p.rank || '—')}</b><small>本英雄 ${m.count}</small></span>
      <span class="glv-score"><span><strong class="${m.tone}">${m.rate}</strong><small>${m.sample}</small></span><small>${m.kda} KDA</small></span>`;
  }

  function pairingHtml(line, n) {
    const seat = side => {
      const item = line.pair[side];
      if (!item) return `<div class="glv-empty">${line.unknown ? '队伍识别中' : '等待玩家'}</div>`;
      return `<button type="button" data-gl-player="${item.i}" aria-controls="glvComparison" class="glv-person${side ? ' mirror' : ''}"></button>`;
    };
    const pos = line.unknown ? '待分队' : line.role ? LIVE_ROLE_LABELS[line.role] : '未知';
    return `<div class="glv-pair" data-gl-row="${n}">${seat(0)}<span class="glv-lane">${pos}</span>${seat(1)}</div>`;
  }

  function comparisonHtml(line, chosen) {
    const p = chosen.p;
    const head = line.unknown ? '队伍识别中' : line.role ? LIVE_ROLE_LABELS[line.role] + '对位' : '同排比较 · 位置未知';
    const detail = window._poroLivePlayerMap?.get(livePlayerKey(p)) === p;
    const known = !!p.puuid && !p.puuid.includes('#');
    const label = item => {
      if (!item) return '<span class="glv-nodata">等待玩家</span>';
      const m = metrics(item.p);
      return `<span class="glv-comp-name"><b title="${esc(playerName(item.p))}">${esc(playerName(item.p))}</b><small>${esc(item.p.rank || '—')}</small></span>
        <span>${m.n ? `${m.wins} 胜 ${m.n - m.wins} 负` : '—'}</span>
        <span class="${m.tone}">${m.rate}</span><span>${m.kda}</span><span>${m.count}</span>`;
    };
    return `<div class="glv-heading"><div><b>${head}</b><span class="glv-chosen">${esc(playerName(p))}</span></div>
      <div class="glv-actions">
        ${known && !isMe(p) ? action('mark', '标记玩家') : ''}
        ${known ? action('home', '玩家主页') : ''}
        ${detail ? action('drawer', '战绩详情', 'primary') : ''}
      </div></div>
      <div class="glv-table">
        <div class="glv-titles"><span>玩家 / 段位</span><span>近期战绩</span><span>胜率</span><span>KDA</span><span>本英雄</span></div>
        ${line.pair.map(item => `<div class="glv-values${chosen === item ? ' current' : ''}">${label(item)}</div>`).join('')}
      </div>`;
  }

  function focusPair() {
    const current = rows.find(line => line.pair.some(item => item && identity(item.p, item.i) === selected));
    if (!current) return;
    const chosen = current.pair.find(item => item && identity(item.p, item.i) === selected);
    for (const el of panel.querySelectorAll('[data-gl-player]')) {
      const on = Number(el.dataset.glPlayer) === chosen.i;
      if (el.getAttribute('aria-pressed') !== String(on)) el.setAttribute('aria-pressed', String(on));
    }
    for (const el of panel.querySelectorAll('[data-gl-row]')) {
      el.classList.toggle('selected', rows[Number(el.dataset.glRow)] === current);
    }
    write(panel.querySelector('.glv-compare'), comparisonHtml(current, chosen));
  }

  function paint() {
    const layout = pairTeams(roster, own);
    rows = layout.lines;
    const key = JSON.stringify(rows.map(r => [r.role, !!r.unknown, ...r.pair.map(o => o?.i)]));
    if (key !== structure) {
      const oldFocus = document.activeElement?.dataset.glPlayer;
      write(panel, `<section class="glv-grid"><div class="glv-team"></div>${rows.map(pairingHtml).join('')}</section>
        <section class="glv-compare" id="glvComparison" aria-label="近期表现比较"></section>`);
      structure = key;
      if (oldFocus != null) {
        const next = roster.findIndex((p, i) => identity(p, i) === selected);
        panel.querySelector(`[data-gl-player="${next}"]`)?.focus({ preventScroll: true });
      }
    }
    const label = idx => {
      const blue = (layout.left === 100) !== !!idx;
      const team = layout.known ? (idx ? '对方队伍' : '我方队伍') : (blue ? '蓝方队伍' : '红方队伍');
      return `<span class="glv-side ${blue ? 'blue' : 'red'}">${team}<small>${layout.teams[idx].length} 人</small></span>`;
    };
    const guide = layout.aligned ? '近期胜率 / KDA' : '位置未知 · 按队伍顺序';
    const mode = window._poroLiveModeContext?.label;
    write(panel.querySelector('.glv-team'), `${label(0)}<small>${mode && mode !== '当前模式' ? `<span>${esc(mode)} · </span>` : ''}${guide}</small>${label(1)}`);
    for (const line of rows) {
      for (const item of line.pair) {
        if (!item) continue;
        write(panel.querySelector(`[data-gl-player="${item.i}"]`), personHtml(item, !!line.role));
      }
    }
    focusPair();
  }

  function render(data, selfPuuid, build) {
    if (!Array.isArray(data) || !data.length) { idle(); return; }
    const state = snapshot();
    const sameSession = session && scope(state) === account && window.poroSession?.isCurrent?.(session);
    if (!sameSession) { selected = ''; panel.scrollTop = 0; }
    session = window.poroSession?.token?.() || null;
    account = scope(state);
    view = 'board';
    offlineSelf = null;
    own = selfPuuid || state.accountPuuid || '';
    canBuild = !!build;
    roster = data.slice();
    if (!roster.some((p, i) => identity(p, i) === selected)) {
      const index = Math.max(0, roster.findIndex(isMe));
      selected = identity(roster[index], index);
    }
    paint();
    switchView();
    syncExtras();
  }

  // 只匹配当前阵容对象或同队同一身份。按下标直接回填会在选人换位后串人。
  function patch(p, index) {
    if (view !== 'board' || (session && !window.poroSession.isCurrent(session))) return;
    const i = roster[index] === p ? index : roster.findIndex(o => p.puuid && o.puuid === p.puuid && +o.team === +p.team);
    if (i < 0) return;
    const wasChosen = identity(roster[i], i) === selected || panel.querySelector(`[data-gl-player="${i}"]`)?.getAttribute('aria-pressed') === 'true';
    roster[i] = p;
    if (wasChosen) selected = identity(p, i);
    paint();
  }

  function idle(self) {
    const state = snapshot();
    account = scope(state);
    const valid = self && (!state.accountPuuid || state.accountPuuid === self.puuid) &&
      (!state.platformId || !self.platformId || state.platformId.toUpperCase() === String(self.platformId).toUpperCase());
    offlineSelf = valid ? self : null;
    roster = [];
    rows = [];
    structure = selected = own = '';
    view = 'idle';
    idlePhase = phase();
    session = null;
    canBuild = false;
    const loading = activePhases.includes(phase());
    const title = loading ? '正在同步阵容' : phase() === 'Reconnect' ? '等待重新连接' : '等待对局';
    const tip = loading ? '读取到本局玩家后，双方阵容会自动显示。'
      : idlePhase === 'Reconnect' ? '连接恢复后会自动同步本局阵容。'
      : '进入选人后，双方的英雄、近期胜率和 KDA 会在这里显示。';
    const m = valid && metrics(self);
    const overview = m?.n ? `<section class="glv-summary">
      <div class="glv-heading"><div><b>${esc(playerName(self))}</b><span class="glv-chosen">我的近况 · ${m.sample}</span></div>${action('history', '查看战绩')}</div>
      <div class="glv-form"><div><strong class="${m.tone}">${m.rate}</strong><small>胜率</small></div>
        <div><strong>${m.kda}</strong><small>KDA</small></div>
        <div class="glv-streak"><span class="glv-strip" aria-hidden="true">${m.games.slice().reverse().map(g =>
          `<i class="${g.win === true || g.win === 'Win' ? 'good' : 'poor'}"></i>`).join('')}</span>
          <small>${m.wins} 胜 ${m.n - m.wins} 负 · 最近一场在右侧</small></div></div>
      </section>` : '';
    write(panel, `<section class="glv-idle"><svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="24" cy="24" r="19"/><circle cx="24" cy="24" r="12"/><path d="M24 24 37 11M5 24h5m28 0h5M24 5v5m0 28v5"/><circle cx="24" cy="24" r="2"/><circle cx="17" cy="19" r="1.5"/></svg>
      <div><h3>${title}</h3><p>${tip}</p></div>
    </section>${overview}`);
    switchView();
    syncExtras();
  }

  function reset() {
    if (view === 'board') {
      cards = false;
      if (document.body.classList.contains('live-drawer-open')) window.closeLivePlayerDrawer?.();
      window._poroLiveDrawerPlayer = null;
    }
    idle();
  }

  const extra = document.createElement('div');
  extra.className = 'glv-extras';
  function syncExtras() {
    write(extra, canBuild && !cards ? action('brief', '复制简报') + action('build', '推荐出装') : '');
  }
  function choose(event) {
    const btn = event.target.closest('[data-gl-player],[data-gl-action]');
    if (!btn) return;
    if (btn.dataset.glPlayer != null) {
      const i = Number(btn.dataset.glPlayer);
      if (!roster[i]) return;
      selected = identity(roster[i], i);
      focusPair();
      return;
    }
    const p = roster.find((o, i) => identity(o, i) === selected);
    switch (btn.dataset.glAction) {
      case 'history': window.switchPage?.('home'); break;
      case 'drawer': if (p) openLivePlayerDrawer(null, livePlayerKey(p)); break;
      case 'home': if (p?.puuid) searchPlayerByPuuid(p.puuid, playerName(p), null, { platformId: p.platformId || '' }); break;
      case 'mark': if (p?.puuid) showMarkModal(p.puuid, playerName(p)); break;
      case 'brief': if (canBuild) copyLiveBrief(); break;
      case 'build': if (canBuild) document.getElementById('liveBuildBtn')?.click(); break;
    }
  }
  function verify() {
    // 离开实时页时结束比赛，旧卡片可能还在 DOM。再次打开时先撤掉旧名单。
    const stale = view === 'board' && ((phase() && !activePhases.includes(phase())) ||
      (session && !window.poroSession.isCurrent(session)));
    if (stale || (view && account !== scope(snapshot()))) {
      reset();
      if (!activePhases.includes(phase())) {
        invalidateLivePageCache();
        area.replaceChildren();
        delete area.dataset.liveKey;
        if (root.classList.contains('active')) renderIdleSelfCard(area).catch(() => {});
      }
    }
    if (!view || (view === 'idle' && idlePhase !== phase())) idle(offlineSelf);
    // A reconnect invalidates the game token. Don't promise a retained roster when it is gone.
    const detail = root.querySelector('#pu3LiveBar[data-state="reconnecting"] [data-pu3="detail"]');
    if (detail && view === 'idle' && document.documentElement.dataset.glacier === 'on') {
      detail.textContent = detail.title = '等待同步本局阵容';
    }
  }
  function init() {
    const actions = document.querySelector('#pu3LiveBar .pu3-live-actions');
    if (actions) actions.prepend(extra, switcher);
    else {
      root.insertBefore(extra, panel);
      root.insertBefore(switcher, panel);
    }
    panel.addEventListener('click', choose);
    extra.addEventListener('click', choose);
    switcher.addEventListener('click', () => {
      cards = !cards;
      switchView();
      syncExtras();
    });
    new MutationObserver(verify).observe(root, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('poro:scope-changed', verify);
    const bar = document.getElementById('pu3LiveBar');
    if (bar) new MutationObserver(verify).observe(bar, { attributes: true, attributeFilter: ['data-phase'] });
    verify();
  }

  window.PoroGlacierLive = { render, patch, idle, reset };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
