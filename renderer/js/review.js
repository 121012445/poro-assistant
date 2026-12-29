// 图标兜底：Node 测试 require 本文件时 icons.js 不在作用域（同 home.js 的守卫）。
if (typeof poroIcon !== 'function') { globalThis.poroIcon = () => '<svg class="pi"></svg>'; }

// 赛后复盘 + AI 复盘
// 由 _debug_archive/split_renderer.py 从 app.js 抽出; 依赖 utils.js 与 app.js 里的全局函数,
// 因此 index.html 中必须排在 app.js 之前加载。

// ========== 赛后复盘: 魄罗评分 + SGP 时间线图表 + AI 分析 ==========
// 魄罗评分按模式切换指标；大乱斗没有常规视野/野区评价。
function isAramReviewMode(norm) {
  const queueId = +norm?.queueId || 0;
  const text = String(norm?.mode || norm?.gameMode || '').toUpperCase();
  return queueId === 450 || queueId === 2400 || /极地大乱斗|海克斯大乱斗|ARAM|KIWI|MAYHEM/.test(text);
}

function buildPoroRadar(dims) {
  const cx = 115;
  const cy = 83;
  const radius = 55;
  const pointAt = (index, value, extraRadius = 0) => {
    const angle = -Math.PI / 2 + index * Math.PI * 2 / dims.length;
    const r = extraRadius || radius * Math.max(0, Math.min(100, value)) / 100;
    return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
  };
  const points = values => values.map((value, index) => pointAt(index, value).map(n => n.toFixed(1)).join(',')).join(' ');
  const rings = [20, 40, 60, 80, 100].map(value =>
    `<polygon class="pr-radar-ring${value === 60 ? ' is-average' : ''}" points="${points(dims.map(() => value))}"></polygon>`
  ).join('');
  const axes = dims.map((_, index) => {
    const [x, y] = pointAt(index, 100);
    return `<line class="pr-radar-axis" x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"></line>`;
  }).join('');
  const labels = dims.map(([label, value], index) => {
    const [x, y] = pointAt(index, 0, 73);
    const anchor = x < cx - 8 ? 'end' : x > cx + 8 ? 'start' : 'middle';
    return `<text class="pr-radar-label" x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${anchor}">${label} ${value}</text>`;
  }).join('');
  const dots = dims.map(([, value], index) => {
    const [x, y] = pointAt(index, value);
    return `<circle class="pr-radar-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6"></circle>`;
  }).join('');
  const description = dims.map(([label, value]) => `${label}${value}`).join('，');
  return `<div class="pr-radar" role="img" aria-label="个人能力图：${description}；全场平均为60">
    <svg viewBox="0 0 230 168" aria-hidden="true">
      ${rings}${axes}
      <polygon class="pr-radar-average" points="${points(dims.map(() => 60))}"></polygon>
      <polygon class="pr-radar-personal" points="${points(dims.map(d => d[1]))}"></polygon>
      ${dots}${labels}
      <g class="pr-radar-legend">
        <rect x="52" y="155" width="9" height="9" rx="2" class="personal"></rect><text x="66" y="163">个人</text>
        <rect x="121" y="155" width="9" height="9" rx="2" class="average"></rect><text x="135" y="163">全场平均</text>
      </g>
    </svg>
  </div>`;
}
function buildPoroRating(norm) {
  try {
    const ownerPuuid = (profileOverride && profileOverride.puuid) || (cachedSummoner && cachedSummoner.puuid) || window._myPuuid;
    const me = norm.participants.find(p => p.puuid === ownerPuuid);
    if (!me) return '';
    const n = norm.participants.length || 1;
    const avg = f => norm.participants.reduce((s, p) => s + (p[f] || 0), 0) / n;
    const avgD = norm.participants.reduce((s, p) => s + (p.d || 0), 0) / n;
    const teams = {};
    for (const p of norm.participants) (teams[p.teamId] = teams[p.teamId] || []).push(p);
    const kpOf = p => { const tm = teams[p.teamId] || []; const tk = tm.reduce((s, x) => s + x.k, 0); return tk ? (p.k + p.a) / tk : 0; };
    const avgKp = norm.participants.reduce((s, p) => s + kpOf(p), 0) / n;
    const clamp = v => Math.max(5, Math.min(99, Math.round(v)));
    const aramMode = isAramReviewMode(norm);
    const dims = aramMode ? [
      ['输出', clamp(60 * ((me.dmg || 0) / Math.max(1, avg('dmg'))))],
      ['生存', clamp(60 * (avgD / Math.max(1, me.d)))],
      ['承伤', clamp(60 * ((me.dmgTaken || 0) / Math.max(1, avg('dmgTaken'))))],
      ['经济', clamp(60 * ((me.gold || 0) / Math.max(1, avg('gold'))))],
      ['参团', clamp(60 * (kpOf(me) / Math.max(0.01, avgKp)))]
    ] : [
      ['输出', clamp(60 * ((me.dmg || 0) / Math.max(1, avg('dmg'))))],
      ['生存', clamp(60 * (avgD / Math.max(1, me.d)))],
      ['视野', clamp(60 * ((me.visionScore || 0) / Math.max(1, avg('visionScore'))))],
      ['经济', clamp(60 * ((me.gold || 0) / Math.max(1, avg('gold'))))],
      ['参团', clamp(60 * (kpOf(me) / Math.max(0.01, avgKp)))]
    ];
    const total = Math.round(dims.reduce((s, d) => s + d[1], 0) / dims.length);
    return `<div class="pr-box">
      <div class="pr-score">${total}<span>魄罗评分</span></div>
      <div class="pr-dims">${dims.map(([l, v]) => `
        <div class="pr-dim"><span class="pr-label">${l}</span><div class="pr-bar"><i style="width:${v}%"></i></div><span class="pr-val">${v}</span></div>`).join('')}
      </div>
      ${buildPoroRadar(dims)}
      <div class="pr-note">60 = 本场平均 · ${aramMode ? '大乱斗按输出/生存/承伤/经济/参团评分' : '峡谷按输出/生存/视野/经济/参团评分'}</div>
    </div>`;
  } catch (e) { return ''; }
}
let _reviewSeq = 0;
// 详情、时间线和模型请求共用视角校验。记录账号、档案对象和代次，
// 切回同名档案时也不会把之前的异步结果当作新请求。
function reviewViewCurrent() {
  const stamp = () => {
    const s = window.poroSession?.snapshot?.();
    return [s?.generation, s?.accountPuuid, s?.platformId, window._myPuuid,
      typeof profileOverride === 'undefined' ? null : profileOverride,
      typeof homeGamesOwner === 'undefined' ? null : homeGamesOwner,
      typeof homeGamesOwnerIsSelf === 'undefined' ? null : homeGamesOwnerIsSelf];
  };
  const start = stamp();
  return () => stamp().every((v, i) => start[i] === v);
}
function reviewAllowsPersonal(norm, gameId) {
  if (typeof growthValidGame !== 'function' || !gameId || String(norm?.gid || norm?.gameId) !== String(gameId)) return false;
  if ((typeof profileOverride !== 'undefined' && profileOverride) ||
      (typeof homeGamesOwnerIsSelf !== 'undefined' && !homeGamesOwnerIsSelf)) return false;
  const owner = reviewOwnerPuuid();
  return !!owner && (typeof homeGamesOwner === 'undefined' || homeGamesOwner === owner) && growthValidGame(norm, owner);
}

// 1.6.25: 事件页 —— 把时间线里的事件流换成中文。
// 只放 击杀 / 野怪 / 建筑 三类: 插眼、买装备那类事件量太大, 一页放不下也用不上。
const OGD_MONSTER_CN = { BARON_NASHOR: '大龙', DRAGON: '小龙', ELDER_DRAGON: '远古巨龙', RIFTHERALD: '峡谷先锋', HORDE: '虚空巢虫' };
const OGD_DRAGON_CN = { FIRE_DRAGON: '火', WATER_DRAGON: '水', EARTH_DRAGON: '土', AIR_DRAGON: '风', HEXTECH_DRAGON: '海克斯', CHEMTECH_DRAGON: '炼金', ELDER_DRAGON: '远古' };
const OGD_TOWER_CN = { OUTER_TURRET: '一塔', INNER_TURRET: '二塔', BASE_TURRET: '高地塔', NEXUS_TURRET: '门牙塔' };
function ogdEventTimelineHtml(norm, chart, pidPuuid) {
  const evts = (chart && Array.isArray(chart.evts)) ? chart.evts : [];
  if (!evts.length) return '<div class="ogd-empty">该局没有可展示的关键事件</div>';
  const parts = (norm && norm.participants) || [];
  const findP = (pid) => {
    if (!pid) return null;
    const puuid = pidPuuid ? pidPuuid[pid] : '';
    if (puuid) { const hit = parts.find(x => x.puuid && x.puuid === puuid); if (hit) return hit; }
    return parts[pid - 1] || null;
  };
  const pname = p => (p && (p.name || p.championName)) || '未知';
  const champIc = (p) => {
    if (!p) return '';
    const c = (typeof champNumMap === 'object' && champNumMap) ? champNumMap[String(p.championId)] : null;
    const src = (c && typeof champImg === 'function') ? champImg(c.id) : '';
    if (!src) return '';
    return `<img class="ogd-ev-champ" src="${src}" title="${escapeHtml(pname(p))}" onerror="this.style.display='none'">`;
  };
  const sideOf = t => t === 200 ? 'red' : t === 100 ? 'blue' : 'none';
  const teamCn = t => t === 200 ? '红方' : t === 100 ? '蓝方' : '中立';
  const clock = t => {
    const m = Math.floor(t), s = Math.round((t - m) * 60);
    return String(m).padStart(2, '0') + ':' + String(Math.min(59, s)).padStart(2, '0');
  };
  let kills = { 100: 0, 200: 0 }, towers = { 100: 0, 200: 0 }, dragons = { 100: 0, 200: 0 }, barons = { 100: 0, 200: 0 };
  const rows = evts.slice(0, 240).map(e => {
    let inner = '';
    if (e.kind === 'kill') {
      const k = findP(e.killer), v = findP(e.victim);
      if (e.team === 100 || e.team === 200) kills[e.team]++;
      const fb = (chart.firstKill === e) ? '<span class="ogd-ev-fb">一血</span>' : '';
      inner = fb + (k
        ? `${champIc(k)}<b>${escapeHtml(pname(k))}</b><i>击杀</i>${champIc(v)}<span>${escapeHtml(pname(v))}</span>`
        : `${champIc(v)}<span>${escapeHtml(pname(v))}</span><i>阵亡 (无击杀者)</i>`)
        + (e.assists && e.assists.length ? `<em>助攻 ${e.assists.length}</em>` : '');
    } else if (e.kind === 'monster') {
      const name = OGD_MONSTER_CN[e.monster] || e.monster || '野怪';
      const sub = e.monster === 'DRAGON' && OGD_DRAGON_CN[e.sub] ? `(${OGD_DRAGON_CN[e.sub]})` : '';
      if (e.monster === 'DRAGON' || e.monster === 'ELDER_DRAGON') dragons[e.team] = (dragons[e.team] || 0) + 1;
      if (e.monster === 'BARON_NASHOR') barons[e.team] = (barons[e.team] || 0) + 1;
      const ic = poroIcon(e.monster === 'BARON_NASHOR' ? 'eagle' : e.monster === 'RIFTHERALD' ? 'wave' : 'dragon');
      inner = `${ic}<b>${escapeHtml(teamCn(e.team))}</b><i>拿下</i><span>${escapeHtml(name + sub)}</span>`;
    } else if (e.kind === 'building') {
      const tower = OGD_TOWER_CN[e.tower] || '';
      const name = e.building === 'INHIBITOR_BUILDING' ? '水晶' : (tower || '防御塔');
      if (e.building === 'TOWER_BUILDING' && (e.team === 100 || e.team === 200)) towers[e.team]++;
      const ic = poroIcon(e.building === 'INHIBITOR_BUILDING' ? 'gem' : 'tower');
      inner = `${ic}<b>${escapeHtml(teamCn(e.team))}</b><i>摧毁</i><span>${escapeHtml(name)}</span>`;
    }
    return `<div class="ogd-ev is-${sideOf(e.team)}"><span class="ogd-ev-t">${clock(e.t)}</span><span class="ogd-ev-body">${inner}</span></div>`;
  }).join('');
  const head = `<div class="ogd-ev-head">
    <b>关键事件</b>
    <span class="ogd-ev-sum">击杀 ${kills[100] || 0} : ${kills[200] || 0}</span>
    <span class="ogd-ev-sum">${poroIcon('tower')} ${towers[100] || 0} : ${towers[200] || 0}</span>
    <span class="ogd-ev-sum">${poroIcon('dragon')} ${dragons[100] || 0} : ${dragons[200] || 0}</span>
    <span class="ogd-ev-sum">${poroIcon('eagle')} ${barons[100] || 0} : ${barons[200] || 0}</span>
    <em>共 ${evts.length} 条${evts.length > 240 ? ', 只显示前 240 条' : ''}</em>
  </div>`;
  return head + `<div class="ogd-ev-list">${rows}</div>`;
}

async function renderGameReview(norm, gameId, detail, gamePlatformId) {
  const seq = ++_reviewSeq;
  window.__poroReviewCtx = null;
  const sameView = reviewViewCurrent();
  const current = () => seq === _reviewSeq && detail.isConnected !== false && sameView();
  if (!norm.platformId && gamePlatformId) norm = { ...norm, platformId: gamePlatformId };
  // 1.6.25: 多标签下复盘只占"曲线"页, 事件页单独填; 找不到 pane 时退回老行为 (整块追加到详情底部)
  const curvePane = detail.querySelector('[data-pane="curve"]');
  const eventsPane = detail.querySelector('[data-pane="events"]');
  const box = document.createElement('div');
  box.className = 'rv-box';
  box.innerHTML = '<div class="rv-title">复盘分析</div><div class="rv-body">' + buildPoroRating(norm) + '<div class="rv-tl"><span class="ri-empty">时间线加载中...</span></div></div>';
  // 点击复盘区内部 (如 AI 复盘按钮) 不冒泡到对局卡片, 否则会触发 expandOpggGame 导致详情直接折叠
  box.addEventListener('click', (ev) => ev.stopPropagation());
  if (curvePane) { curvePane.innerHTML = ''; curvePane.appendChild(box); }
  else detail.appendChild(box);
  const body = box.querySelector('.rv-tl');
  let tl = null;
  const pidTeam = {};
  const pidPuuid = {};
  try {
    const platformId = gamePlatformId || await getPlatformId();
    // 1.6.95: 概览的属性面板与这里读的是同一份 DETAILS, 走共享缓存只发一次请求
    let resp = null;
    if (typeof window.poroSgpDetails === 'function') {
      const shared = await window.poroSgpDetails(platformId, gameId);
      if (shared) resp = { json: shared };
    }
    if (!resp) resp = await lolAPI.sgpGameDetails(platformId, gameId);
    if (!resp.__error) {
      const g = resp.json || resp;
      // 国服 SGP DETAILS: frames 在顶层, participants 仅含 {participantId, puuid}
      // pid->team 需经 puuid 与 SUMMARY(norm) 联查; 顺序上 participants[i] 即 pid=i+1 (已实测)
      const plist = g.participants || (g.gameDetail || g).players || [];
      for (const p of plist) {
        const pid = p.participantId || 0;
        if (p.puuid) pidPuuid[pid] = p.puuid;
        if (p.teamId != null) { pidTeam[pid] = p.teamId; continue; }
        const np = norm.participants.find(x => x.puuid && x.puuid === p.puuid)
          || norm.participants[pid - 1];
        if (np) pidTeam[pid] = np.teamId;
      }
      const gd = g.gameDetail || g;
      tl = g.frames || gd.frames || gd.gameTimeline?.timeline?.frames || gd.gameTimeline?.frames || null;
    }
  } catch (e) {}
  if (!current()) return;
  if (!tl || !tl.length) {
    body.innerHTML = '<span class="ri-empty">无时间线数据 (仅国服 SGP 对局支持复盘)</span>';
    if (eventsPane) eventsPane.innerHTML = '<div class="ogd-empty">该局没有时间线数据 (仅国服 SGP 对局支持)</div>';
    return;
  }
  const chart = buildTimelineData(tl, pidTeam, pidPuuid);
  if (eventsPane) eventsPane.innerHTML = ogdEventTimelineHtml(norm, chart, pidPuuid);
  const paint = drawTimelineChart(chart);
  const personal = reviewAllowsPersonal(norm, gameId);
  // 1.6.30: 记下"当前正在看哪一局", 回放书签 (replay-marks.js) 靠它知道要记哪局
  try {
    const owner = norm.participants.find(x => x.puuid && x.puuid === reviewOwnerPuuid())
      || norm.participants.find(x => x.isSelf) || norm.participants[0];
    window.__poroReviewCtx = { gameId, platformId: gamePlatformId || norm.platformId || '', champName: owner ? (owner.championName || '') : '' };
  } catch (e) {}
  body.innerHTML = `
    ${personal ? buildAutomaticReview(norm, chart) : '<div class="ri-empty">仅展示本局数据，不计入个人成长。</div>'}
    <canvas class="rv-canvas" width="760" height="150"></canvas>
    <div class="rv-chips">${chart.chips}</div>
    <div class="rv-ai">${personal ? '<button class="btn-secondary rv-ai-btn">AI 复盘</button>' : ''}<button class="btn-secondary rv-mark-btn" title="把这一局存进回放书签">收藏这一局</button><div class="rv-ai-out"></div></div>`;
  paint(body.querySelector('.rv-canvas'));
  // 点曲线 = 按 x 轴换算分钟数, 直接存一条回放书签 —— 复盘到回放的最短路径
  const _cv = body.querySelector('.rv-canvas');
  if (_cv) _cv.addEventListener('click', (ev) => {
    if (typeof PoroReplayMarks === 'undefined') return;
    if (!current() || !_cv.isConnected) return;
    _cv.__poroTlPaint?.();
    const minute = _cv.__poroMinuteAt?.(ev.clientX);
    if (minute == null) {
      if (typeof toolMsg === 'function') toolMsg('时间线不完整，无法定位书签');
      return;
    }
    const platform = gamePlatformId || norm.platformId || '';
    const existing = PoroReplayMarks.find(gameId, platform, minute);
    if (!existing) {
      PoroReplayMarks.add(gameId, platform, minute, '');
      PoroReplayMarks.render();
    }
    const label = String(minute).padStart(2, '0') + ':00';
    if (existing && window.PoroMomentStudio?.(String(gameId), platform.toUpperCase(), minute * 60)) return;
    if (typeof toolMsg === 'function') toolMsg((existing ? '已有回放书签 · ' : '已加回放书签 · ') + label);
  });
  const _markBtn = body.querySelector('.rv-mark-btn');
  if (_markBtn) _markBtn.addEventListener('click', () => { if (current() && typeof markCurrentReview === 'function') markCurrentReview(); });
  if (!personal) return;
  // 重复失误: 本局最该改的一件事。判定与累计全在本地 (repeat-mistakes.js), AI 不参与,
  // 所以没配 AI 也有; 文案只报数字与"近 10 局第 N 次", 不打分、不预测。
  try {
    const mistakeHtml = buildMistakeCard(norm, gameId);
    if (mistakeHtml) body.insertAdjacentHTML('beforeend', mistakeHtml);
  } catch (e) {}
  const cachedAi = readAiReviewCache(gameId);
  if (cachedAi?.text) {
    renderAiReviewText(body.querySelector('.rv-ai-out'), cachedAi.text, true, cachedAi.style, cachedAi.generatedAt);
    body.querySelector('.rv-ai-btn').textContent = '重新生成';
  }
  body.querySelector('.rv-ai-btn').addEventListener('click', (ev) => {
    if (current()) runAiReview(ev.currentTarget, norm, chart, gameId);
  });
}
// 复盘里"我"是谁: 与 buildPoroRating 同一口径
function reviewOwnerPuuid() {
  try {
    return (typeof profileOverride !== 'undefined' && profileOverride && profileOverride.puuid)
      || (typeof cachedSummoner !== 'undefined' && cachedSummoner && cachedSummoner.puuid)
      || window._myPuuid || '';
  } catch (e) { return ''; }
}

// 「本局最该改的一件事」: 只挑唯一一条最严重的, 附证据与"近 10 局第 N 次"。
// 判定按模式分流 (大乱斗不判视野/补刀/资源, 见 repeat-mistakes.js), 文案也随模式走。
// 一条都不成立时整块不渲染 —— 不硬凑、不给"本局没有失误"这种假结论。
function buildMistakeCard(norm, gameId) {
  if (typeof window === 'undefined' || !window.PoroMistakes || !norm) return '';
  const self = reviewOwnerPuuid();
  if (!self || !reviewAllowsPersonal(norm, gameId)) return '';
  const M = window.PoroMistakes;
  const { rows } = M.recordGames([norm], self);
  const found = M.detect(norm, self, { requireDuration: true });
  const primary = M.primaryOf(found);
  if (!primary) return '';
  // 记账 (幂等, 首页也会记一遍) + 取"同一模式下近 10 局第 N 次"
  let summary = null;
  try {
    // 必须限定同一模式: 峡谷死 8 次和海斗死 12 次不是同一件事, 混着数会给出假的"第 N 次"
    summary = (M.summarize(rows, { mode: primary.mode }) || []).find(r => r.key === primary.key) || null;
  } catch (e) {}
  const nth = summary && summary.count > 1
    ? `<em>${escapeHtml(primary.modeLabel)} · 近 ${summary.window} 局出现 ${summary.count} 次</em>`
    : '';
  return `<div class="rv-mistake">
      <div class="rv-mistake-head"><b>本局最该改的一件事</b><span>${escapeHtml(primary.modeLabel)} · ${escapeHtml(primary.label)}</span></div>
      <p class="rv-mistake-ev">${escapeHtml(primary.evidence)}</p>
      <p class="rv-mistake-tip">${escapeHtml(M.tipOf(primary.key, primary.mode))}</p>
      ${nth}
    </div>`;
}

// 解析时间线帧 → 经济差序列 + 关键事件
function buildTimelineData(frames, pidTeam, pidPuuid) {
  const diffs = [];   // {t(分钟), diff(蓝-红经济)}
  const kills = [];   // {t, team(击杀方), first}
  const evts = [];    // 1.6.25: 事件 tab 的原始事件流 (击杀/野怪/建筑), 渲染时再换成中文
  const objectives = { baron: [], dragon: [], elder: [], herald: [], towers: { 100: 0, 200: 0 }, inhibitors: { 100: 0, 200: 0 } };
  let firstBloodTeam = null;
  for (const fr of frames) {
    const tMin = fr.timestamp != null && String(fr.timestamp).trim() ? Number(fr.timestamp) / 60000 : NaN;
    if (!Number.isFinite(tMin) || tMin < 0) continue;
    let g100 = 0, g200 = 0;
    const pf = fr.participantFrames || {};
    for (const key of Object.keys(pf)) {
      const pid = +key;
      const gold = pf[key]?.totalGold || 0;
      if (pidTeam[pid] === 200) g200 += gold; else g100 += gold;
    }
    diffs.push({ t: tMin, diff: g100 - g200 });
    for (const ev of (fr.events || [])) {
      if (ev.type === 'CHAMPION_KILL') {
        if (firstBloodTeam === null && ev.killerId) firstBloodTeam = pidTeam[ev.killerId] || null;
        if (ev.killerId && ev.killerId > 0) kills.push({ t: tMin, team: pidTeam[ev.killerId] || 0 });
        evts.push({
          t: tMin, kind: 'kill', team: pidTeam[ev.killerId] || 0,
          killer: ev.killerId || 0, victim: ev.victimId || 0,
          assists: (ev.assistingParticipantIds || []).slice(0, 4)
        });
      } else if (ev.type === 'ELITE_MONSTER_KILL') {
        const mt = ev.monsterType || '';
        const killerTeam = pidTeam[ev.killerId] || ev.killerTeamId || 0;
        if (mt === 'BARON_NASHOR') objectives.baron.push({ t: tMin, team: killerTeam });
        else if (mt === 'DRAGON') objectives.dragon.push({ t: tMin, team: killerTeam });
        else if (mt === 'ELDER_DRAGON') objectives.elder.push({ t: tMin, team: killerTeam });
        else if (mt === 'RIFTHERALD') objectives.herald.push({ t: tMin, team: killerTeam });
        evts.push({ t: tMin, kind: 'monster', team: killerTeam, monster: mt, sub: ev.monsterSubType || '', killer: ev.killerId || 0 });
      } else if (ev.type === 'BUILDING_KILL') {
        // killerTeamId 是摧毁方(与上面 ELITE_MONSTER_KILL 的口径一致),
        // 不能取反 —— 否则蓝方拆的塔会记到红方头上, "蓝:红" 显示颠倒。
        const kt = ev.killerTeamId || pidTeam[ev.killerId] || 0;
        if (ev.buildingType === 'TOWER_BUILDING') { if (kt) objectives.towers[kt]++; }
        else if (ev.buildingType === 'INHIBITOR_BUILDING') { if (kt) objectives.inhibitors[kt]++; }
        evts.push({ t: tMin, kind: 'building', team: kt, building: ev.buildingType || '', tower: ev.towerType || '', killer: ev.killerId || 0 });
      }
    }
  }
  evts.sort((a, b) => a.t - b.t);
  // 第一滴血标记: 第一条 CHAMPION_KILL 就是它, 只在渲染时加个角标
  const firstKill = evts.find(e => e.kind === 'kill');
  const goldAt = m => {
    let last = 0;
    for (const d of diffs) { if (d.t <= m) last = d.diff; else break; }
    return last;
  };
  const chips = [];
  const fmtGold = v => (Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + 'k' : Math.round(v));
  if (firstBloodTeam) chips.push(`<span class="rv-chip">一血: ${firstBloodTeam === 100 ? '蓝方' : '红方'}</span>`);
  for (const m of [10, 15, 20, 25]) {
    const v = goldAt(m);
    if (diffs.length && diffs[diffs.length - 1].t >= m * 0.9) {
      chips.push(`<span class="rv-chip">${m}分钟: <b class="${v >= 0 ? 'pos' : 'neg'}">蓝${v >= 0 ? '+' : ''}${fmtGold(v)}</b></span>`);
    }
  }
  const baron100 = objectives.baron.filter(b => b.team === 100).length;
  const baron200 = objectives.baron.filter(b => b.team === 200).length;
  const drag100 = objectives.dragon.filter(b => b.team === 100).length + objectives.elder.filter(b => b.team === 100).length;
  const drag200 = objectives.dragon.filter(b => b.team === 200).length + objectives.elder.filter(b => b.team === 200).length;
  chips.push(`<span class="rv-chip">${poroIcon('tower')} ${objectives.towers[100]} : ${objectives.towers[200]}</span>`);
  chips.push(`<span class="rv-chip">${poroIcon('dragon')} ${drag100} : ${drag200}</span>`);
  chips.push(`<span class="rv-chip">${poroIcon('eagle')} ${baron100} : ${baron200}</span>`);
  return { diffs, kills, chips, objectives, firstBloodTeam, evts, firstKill };
}

function buildAutomaticReview(norm, chart) {
  try {
    const ownerPuuid = (profileOverride && profileOverride.puuid) || (cachedSummoner && cachedSummoner.puuid) || window._myPuuid;
    const me = norm.participants.find(p => p.puuid === ownerPuuid);
    if (!me) return '';
    const ownTeam = +me.teamId || 100;
    const aramMode = isAramReviewMode(norm);
    const sign = ownTeam === 200 ? -1 : 1;
    const diffs = chart.diffs || [];
    let swing = { amount: 0, from: 0, to: 0 };
    for (let i = 1; i < diffs.length; i++) {
      const start = Math.max(0, i - 5);
      const change = (diffs[i].diff - diffs[start].diff) * sign;
      if (Math.abs(change) > Math.abs(swing.amount)) swing = { amount: change, from: diffs[start].t, to: diffs[i].t };
    }
    const team = (norm.participants || []).filter(p => +p.teamId === ownTeam);
    const teamDamage = team.reduce((sum, p) => sum + (+p.dmg || 0), 0);
    const damageShare = teamDamage ? (+me.dmg || 0) / teamDamage : 0;
    const kda = ((+me.k || 0) + (+me.a || 0)) / Math.max(1, +me.d || 0);
    const ownDragons = (chart.objectives.dragon || []).filter(x => +x.team === ownTeam).length + (chart.objectives.elder || []).filter(x => +x.team === ownTeam).length;
    const enemyDragons = (chart.objectives.dragon || []).filter(x => +x.team && +x.team !== ownTeam).length + (chart.objectives.elder || []).filter(x => +x.team && +x.team !== ownTeam).length;
    const points = [];
    if (chart.firstBloodTeam) points.push(chart.firstBloodTeam === ownTeam ? '己方拿到一血，前期建立了主动权。' : '敌方拿到一血，开局节奏落后。');
    if (Math.abs(swing.amount) >= 800) points.push(`${Math.round(swing.from)}–${Math.round(swing.to)} 分钟是最大转折段，己方经济${swing.amount > 0 ? '提升' : '损失'}约 ${Math.round(Math.abs(swing.amount) / 100) / 10}k。`);
    points.push(`你的 KDA ${kda.toFixed(1)}，团队伤害占比 ${Math.round(damageShare * 100)}%。`);
    if (!aramMode && ownDragons !== enemyDragons) points.push(`地图资源：己方 ${ownDragons} 条龙，对方 ${enemyDragons} 条龙。`);
    const goal = (+me.d || 0) >= (aramMode ? 10 : 9)
      ? (aramMode ? '下局目标：死亡控制在 9 次以内，避免复活后与队伍脱节进场。' : '下局目标：死亡控制在 8 次以内，劣势时减少无视野接团。')
      : damageShare < 0.18
        ? '下局目标：提高团战有效输出，关键技能留给可持续命中的目标。'
        : kda < 3
          ? '下局目标：参团前确认队友距离，优先保证一次完整技能循环。'
          : (aramMode ? '下局目标：保持当前生存效率，优势时与队友同步压塔，不单独追击。' : '下局目标：保持当前生存效率，并把优势转成先锋、小龙或防御塔。');
    const verdict = buildEvidenceVerdict(norm, chart, me);
    return `<div class="rv-auto-review"><div class="rv-auto-head"><b>自动关键复盘</b><span>${me.win ? '胜利局巩固' : '败局改进'}</span></div>
      <div class="rv-verdict"><strong>${escapeHtml(verdict.label)}</strong><span>置信度 ${verdict.confidence}%</span>${verdict.evidence.map(text => `<em>${escapeHtml(text)}</em>`).join('')}</div>
      <div class="rv-auto-points">${points.slice(0, 4).map(text => `<p>${escapeHtml(text)}</p>`).join('')}</div><strong>${escapeHtml(goal)}</strong></div>`;
  } catch (e) { return ''; }
}

function buildEvidenceVerdict(norm, chart, target) {
  const me = target || {};
  const team = (norm?.participants || []).filter(p => +p.teamId === +me.teamId);
  const teamDamage = team.reduce((sum, p) => sum + Math.max(0, +p.dmg || 0), 0);
  const teamKills = team.reduce((sum, p) => sum + Math.max(0, +p.k || 0), 0);
  const kda = ((+me.k || 0) + (+me.a || 0)) / Math.max(1, +me.d || 0);
  const damageShare = teamDamage ? Math.round((+me.dmg || 0) / teamDamage * 100) : 0;
  const participation = teamKills ? Math.round(((+me.k || 0) + (+me.a || 0)) / teamKills * 100) : 0;
  const sampleSignals = [teamDamage > 0, teamKills > 0, Array.isArray(chart?.diffs) && chart.diffs.length >= 5].filter(Boolean).length;
  const confidence = 55 + sampleSignals * 12;
  let label = me.win ? '稳健取胜' : '本局承压';
  if (damageShare >= 28 && kda >= 3) label = me.win ? '核心带动胜局' : '败方高贡献';
  else if ((+me.d || 0) >= 9 && kda < 1.5) label = '高风险失误偏多';
  else if (participation >= 70) label = '团队参与充分';
  return {
    label, confidence: Math.min(91, confidence),
    evidence: [`伤害占比 ${damageShare}%`, `参团 ${participation}%`, `KDA ${kda.toFixed(1)}`]
  };
}
// 1.6.30: 曲线看着"被拉长", 是三处原因叠在一起:
//   ① 高度写死 cssW*150/760 (5.07:1) —— 详情页宽 900+ 时只有 180px 高, 曲线自然像一条横线;
//   ② y 轴按 ±maxAbs 对称铺开, 经济差全程同向时另一半空间全空, 有效高度再砍一半;
//   ③ 曲线页默认 display:none, canvas.clientWidth 读到 0 就退回 760 兜底, 等切过去时
//      位图被 width:100% 放大到 900+ (实测 1.24 倍), 线和字一起发虚。
// 现在: 高度随宽度自适应 (160~280px); y 轴贴合数据但强制最小跨度 5000, 免得一局经济
//       没拉开时小波动被放大成悬崖; paint 挂到 canvas 上, tab 切到曲线页时补画一次,
//       位图尺寸始终等于显示宽度。
function drawTimelineChart(chart) {
  return (canvas) => {
    let lastW = 0;
    const paint = () => {
      const dpr = window.devicePixelRatio || 1;
      const cssW = canvas.clientWidth;
      if (!cssW || cssW === lastW) return false;
      // 高宽比取 ~1:3.4 (常规折线图是 1:2.5~1:4)。原来固定 1:5.07, 940 宽只有 185 高,
      // 一条二十多分钟的经济曲线压在里面就是一条横线。
      const cssH = Math.max(180, Math.min(300, Math.round(cssW * 0.29)));
      lastW = cssW;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.height = cssH + 'px';
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const W = cssW, H = cssH;
      const padL = 8, padR = 8, padT = 16, padB = 16;
      const diffs = chart.diffs || [];
      if (!diffs.length) return false;
      // 和绘图共用最后一个采样点、两边留白及 CSS 宽度，兼容 DPI 和缩放。
      const end = diffs[diffs.length - 1].t;
      const tMax = Math.max(1, end);
      const axisWidth = W - padL - padR;
      const reliable = diffs.length > 1 && diffs[0].t < end && diffs.every((d, i) =>
        Number.isFinite(d.t) && d.t >= 0 && (!i || d.t >= diffs[i - 1].t));
      canvas.__poroMinuteAt = clientX => {
        const r = canvas.getBoundingClientRect();
        if (!(r.width > 0 && axisWidth > 0 && Number.isFinite(clientX) && Number.isFinite(r.left) && reliable)) return null;
        const t = ((clientX - r.left) * W / r.width - padL) * tMax / axisWidth;
        return Math.max(0, Math.round(Math.min(t, end)));
      };
      // y 轴贴合实际差值, 上下各留 8%; 跨度下限 5000 (即 ±2500 经济) 防止把细微波动画成悬崖
      let lo = 0, hi = 0;
      for (const d of diffs) { if (d.diff < lo) lo = d.diff; if (d.diff > hi) hi = d.diff; }
      const span = Math.max(5000, (hi - lo) * 1.16);
      const mid = (hi + lo) / 2;
      const yLo = mid - span / 2, yHi = mid + span / 2;
      const x = t => padL + (t / tMax) * axisWidth;
      const y = v => padT + (1 - (v - yLo) / (yHi - yLo)) * (H - padT - padB);
      const css = getComputedStyle(document.body);
      const cText = css.getPropertyValue('--text-muted').trim() || '#888';
      const cFont = css.getPropertyValue('font-family').trim() || 'sans-serif';
      const cWin = css.getPropertyValue('--positive').trim() || '#27ae60';
      const cLose = css.getPropertyValue('--negative').trim() || '#e74c3c';
      ctx.clearRect(0, 0, W, H);
      // 竖向时间网格
      ctx.strokeStyle = 'rgba(128,128,140,0.16)';
      ctx.lineWidth = 1;
      for (const gm of [5, 10, 15, 20, 25, 30, 35, 40]) {
        if (gm > tMax) break;
        ctx.beginPath(); ctx.moveTo(x(gm), padT); ctx.lineTo(x(gm), H - padB); ctx.stroke();
        ctx.fillStyle = cText; ctx.font = '10px ' + cFont; ctx.textAlign = 'center';
        ctx.fillText(gm + '分', x(gm), H - 4);
      }
      // 横向差值网格 ( 上正下负的刻度线, 让"领先多少"能读出来)
      const zeroInView = yLo < 0 && yHi > 0;
      ctx.strokeStyle = 'rgba(128,128,140,0.1)';
      ctx.setLineDash([3, 3]);
      for (const frac of [0.25, 0.5, 0.75]) {
        const gy = padT + frac * (H - padT - padB);
        ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - padR, gy); ctx.stroke();
      }
      ctx.setLineDash([]);
      // 零轴: 改成贴合数据后它有可能落在图外, 越界就不画
      if (zeroInView) {
        ctx.strokeStyle = 'rgba(128,128,140,0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(padL, y(0)); ctx.lineTo(W - padR, y(0)); ctx.stroke();
      }
      // 经济差折线 (降采样到 120 点)
      const step = Math.max(1, Math.floor(diffs.length / 120));
      const sampled = [];
      for (let i = 0; i < diffs.length; i += step) sampled.push(diffs[i]);
      const lastD = diffs[diffs.length - 1];
      if (sampled[sampled.length - 1] !== lastD) sampled.push(lastD);
      // 面积填充: 折线到零轴之间按正/负分别着语义色, 领先/落后一眼可分
      if (sampled.length > 1) {
        const baselineY = zeroInView ? y(0) : (lo >= 0 ? H - padB : padT);
        const traceArea = () => {
          ctx.beginPath();
          ctx.moveTo(x(sampled[0].t), baselineY);
          for (const d of sampled) ctx.lineTo(x(d.t), y(d.diff));
          ctx.lineTo(x(sampled[sampled.length - 1].t), baselineY);
          ctx.closePath();
        };
        if (zeroInView) {
          // 正区 (蓝方领先) 绿, 负区 (红方领先) 红, 用裁剪分块填充
          ctx.save();
          ctx.beginPath(); ctx.rect(padL, padT, W - padL - padR, Math.max(0, baselineY - padT)); ctx.clip();
          traceArea(); ctx.fillStyle = hexA(cWin, .18); ctx.fill();
          ctx.restore();
          ctx.save();
          ctx.beginPath(); ctx.rect(padL, baselineY, W - padL - padR, Math.max(0, H - padB - baselineY)); ctx.clip();
          traceArea(); ctx.fillStyle = hexA(cLose, .18); ctx.fill();
          ctx.restore();
        } else {
          traceArea();
          ctx.fillStyle = hexA(lo >= 0 ? cWin : cLose, .14);
          ctx.fill();
        }
      }
      // 折线本体
      ctx.beginPath();
      let first = true;
      for (const d of sampled) {
        if (first) { ctx.moveTo(x(d.t), y(d.diff)); first = false; }
        else ctx.lineTo(x(d.t), y(d.diff));
      }
      ctx.strokeStyle = cWin; ctx.lineWidth = 1.8; ctx.lineJoin = 'round'; ctx.stroke();
      // 击杀事件点 ( 描边实心点, 蓝/红语义色)
      for (const k of (chart.kills || [])) {
        const at = diffs.reduce((best, d) => (Math.abs(d.t - k.t) < Math.abs(best.t - k.t) ? d : best), diffs[0]);
        ctx.beginPath();
        ctx.arc(x(at.t), y(at.diff), 3, 0, Math.PI * 2);
        ctx.fillStyle = k.team === 100 ? '#5b9bd5' : '#e05555';
        ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.stroke();
      }
      // 图例
      ctx.font = '10px ' + cFont; ctx.textAlign = 'left';
      ctx.fillStyle = cText;
      ctx.fillText('蓝方领先 ↑', padL + 4, padT - 4);
      ctx.fillText(`最终 ${lastD.diff >= 0 ? '蓝' : '红'}方领先 ${fmtGoldShort(Math.abs(lastD.diff))}`, padL + 80, padT - 4);
      return true;
    };
    // 隐藏状态下量不到宽度, 只能等显示后补画: 由 hex.js 的 tab 切换和下面的窗口缩放各触发一次
    canvas.__poroTlPaint = paint;
    paint();
  };
}
// 窗口缩放后容器宽度变了, 位图不跟着重画就又会退化成"760 被拉到 900+"。
// paint 内部用 lastW 判重, 宽度没变不会重复绘制。
if (typeof window !== 'undefined' && !window.__poroTlResizeBound) {
  window.__poroTlResizeBound = true;
  let raf = 0;
  window.addEventListener('resize', () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      document.querySelectorAll('canvas.rv-canvas').forEach(cv => {
        if (typeof cv.__poroTlPaint === 'function') cv.__poroTlPaint();
      });
    });
  });
}
function fmtGoldShort(v) { return v >= 1000 ? (v / 1000).toFixed(1) + 'k' : Math.round(v); }
// 主题色 (可能是 #rgb / #rrggbb / rgb() / 具名) → 带 alpha 的 rgba, 用于曲线面积填充。
// 解析失败时退回中性灰, 绝不让坏颜色把整块画面画没。
function hexA(color, alpha) {
  const c = String(color || '').trim();
  let m = /^#([0-9a-f]{6})$/i.exec(c);
  if (m) {
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
  }
  m = /^#([0-9a-f]{3})$/i.exec(c);
  if (m) {
    const r = parseInt(m[1][0] + m[1][0], 16), g = parseInt(m[1][1] + m[1][1], 16), b = parseInt(m[1][2] + m[1][2], 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(c);
  if (m) {
    const p = m[1].split(',').map(s => s.trim());
    if (p.length >= 3) return `rgba(${parseInt(p[0], 10) || 0},${parseInt(p[1], 10) || 0},${parseInt(p[2], 10) || 0},${alpha})`;
  }
  return `rgba(128,128,140,${alpha})`;
}

// ========== AI 复盘 ==========
// 复盘风格: 只改口吻, 不放松事实约束 —— 每条都必须落在数据上, 不做无依据的评价。
// 输出格式统一收口: 界面要按"总评 + 分类要点"排版, 模型各写各的就没法排。
const AI_FORMAT_RULE = '输出格式（严格遵守，不要输出其它内容）：\n'
  + '· 第1行必须是一句总评（必须写，不许省略、不许空行），不超过24字，不加任何前缀；\n'
  + '· 第2行起输出3-5条，每条单独一行、以「- 」开头、不超过40字；\n'
  + '· 每条必须以【亮点】【问题】【建议】三者之一开头；\n'
  + '· 提到具体玩家时，只写编号本身（例如 P2），不要加括号、花括号、星号；\n'
  + '  禁止自己写英雄名、召唤师名或英雄 ID —— 英雄名由程序按编号填入；\n'
  + '· 示例：\n蓝方中期一波团战定胜负\n- 【问题】P3 8分钟经济差-2757，下路视野缺口被越塔\n'
  + '· 不要使用 markdown 标题、加粗、编号或结尾总结。';
// 提示词改动后旧缓存里的文本是"另一种格式", 用版本号隔开, 免得新旧混排
const AI_PROMPT_VER = 'p4';

// 英雄 ID → { id: 英文id, name: 中文名 }。
// 三条回退链: champNumMap(已加载的映射表) → allChampions 全表(按 key 反查) → SGP 的英文名。
// 任何一条都不能把裸数字当名字递给模型 —— 模型看到 "246" 会自己编一个英雄出来。
function reviewChamp(p) {
  const key = String((p && p.championId) != null ? p.championId : '');
  const hit = (typeof champNumMap === 'object' && champNumMap) ? champNumMap[key] : null;
  if (hit && hit.name) return { id: hit.id || String(p.championName || ''), name: hit.name };
  const table = (typeof allChampions === 'object' && allChampions) ? allChampions : null;
  if (table) {
    const row = Object.values(table).find(r => r && String(+r.key) === key);
    if (row && row.name) return { id: row.id || '', name: row.name };
  }
  if (p && p.championName) return { id: p.championName, name: p.championName };
  return null;
}
function reviewChampLabel(p) {
  const c = reviewChamp(p);
  return c ? c.name : ('英雄' + ((p && p.championId) || ''));
}
const AI_STYLE_DEFS = {
  coach: {
    label: '教练',
    sys: '你是一名英雄联盟{{mode}}教练。基于用户提供的对局数据做复盘分析，关注决定胜负的关键节点、双方运营节奏差异、最值得改进的具体行为。只写数据支持的结论，不编造数据里没有的细节，不寒暄。使用中文。'
  },
  tough: {
    label: '毒舌',
    sys: '你是一名嘴很毒但懂行的英雄联盟{{mode}}复盘解说。基于数据吐槽，允许夸张比喻和反问，但每条吐槽必须指向具体数据（KDA/补刀/经济/输出/目标物），禁止人身攻击、地域与性别歧视、劝退或辱骂性表述，不得编造数据里没有的细节。使用中文。'
  },
  formal: {
    label: '正经',
    sys: '你是一名严谨的英雄联盟{{mode}}数据分析师。先按时间顺序客观复述关键节点（经济曲线拐点、目标物、团战结果），再给2条可执行的改进建议。只陈述数据支持的结论，不评价玩家水平。使用中文。'
  }
};
function currentAiReviewStyle() {
  const v = storeGet('aiReviewStyle');
  return AI_STYLE_DEFS[v] ? v : 'coach';
}
function setAiReviewStyle(v) {
  const key = AI_STYLE_DEFS[v] ? v : 'coach';
  storeSet('aiReviewStyle', key);
  if (typeof toolMsg === 'function') {
    toolMsg('<span style="color:var(--positive)">复盘风格已切换为「' + AI_STYLE_DEFS[key].label + '」</span>');
  }
}
// 缓存按风格分开: 换风格后点开旧对局不会看到上一种口吻的旧文本。
function aiReviewCacheKey(gameId, style) {
  const prefix = accountKeyPrefix('aiReview:');
  return prefix && gameId ? prefix + gameId + '.t' + (style || currentAiReviewStyle()) + '.' + AI_PROMPT_VER : null;
}
function readAiReviewCache(gameId, style) {
  try { const raw = storeGet(aiReviewCacheKey(gameId, style)); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}
// 渲染统一的 HTML (标题栏 + 总评 + 分类要点), 并把"复制"接上
function renderAiReviewText(out, value, cached, styleKey, at) {
  if (!out) return;
  const text = String(value || '').trim();
  const md = (typeof window !== 'undefined' && window.PoroAiMd) || null;
  if (md) {
    out.innerHTML = md.render(text || '(空响应: 模型未返回文本)', {
      style: styleKey || currentAiReviewStyle(),
      cached: !!cached,
      at: at || Date.now()
    });
  } else {
    out.textContent = text || '(空响应: 模型未返回文本)';
  }
  const copyBtn = out.querySelector('.rv-ai-copy');
  if (copyBtn) {
    const doCopy = (ev) => {
      ev.stopPropagation();
      const done = () => {
        copyBtn.textContent = '已复制';
        copyBtn.classList.add('ok');
        setTimeout(() => { copyBtn.textContent = '复制'; copyBtn.classList.remove('ok'); }, 1200);
      };
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(() => {});
        return;
      }
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        done();
      } catch (e) {}
    };
    copyBtn.addEventListener('click', doCopy);
    copyBtn.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); doCopy(ev); }
    });
  }
}
async function runAiReview(btn, norm, chart, gameId) {
  if (!reviewAllowsPersonal(norm, gameId)) return;
  const out = btn.parentElement.querySelector('.rv-ai-out');
  const styleKey = currentAiReviewStyle();
  const key = aiReviewCacheKey(gameId, styleKey);
  const seq = _reviewSeq;
  const sameView = reviewViewCurrent();
  const current = () => btn.isConnected !== false && seq === _reviewSeq && sameView()
    && reviewAllowsPersonal(norm, gameId) && aiReviewCacheKey(gameId, styleKey) === key;
  if (!key || !current()) return;
  btn.disabled = true;
  btn.textContent = 'AI 分析中...';
  out.innerHTML = '<div class="rv-ai-loading"><i></i><i></i><i></i><span>正在读这一局的数据…</span></div>';
  try {
    const aramMode = isAramReviewMode(norm);
    // 编号 → 英雄名: 模型只写 {{Pn}}, 名字由这里填, 避免它把英雄叫错
    const roster = norm.participants.map((p, i) => ({ idx: i + 1, label: reviewChampLabel(p), raw: p }));
    const players = norm.participants.map((p, i) => {
      const c = reviewChamp(p);
      return {
        编号: 'P' + (i + 1),
        名字: p.name,
        // 官方中文名 + 英文 id: 后者是跨版本稳定的锚点, 模型认译名认不全时还能对上
        英雄: c ? c.name + '(' + c.id + ')' : (p.championName || ('英雄' + p.championId)),
        阵营: p.teamId === 100 ? '蓝' : '红',
        位置: p.position || '', KDA: `${p.k}/${p.d}/${p.a}`, 补刀: p.cs || 0,
        经济: p.gold || 0, 输出: p.dmg || 0, 承伤: p.dmgTaken || 0,
        ...(aramMode ? {} : { 视野: p.visionScore || 0 }),
        胜负: p.win ? '胜' : '负'
      };
    });
    const goldCurve = [];
    for (const d of chart.diffs) {
      const m = Math.floor(d.t);
      if (!goldCurve.length || goldCurve[goldCurve.length - 1].分钟 !== m) goldCurve.push({ 分钟: m, 蓝方经济差: Math.round(d.diff) });
    }
    const userContent = JSON.stringify({
      本人编号: 'P' + (norm.participants.findIndex(p => p.puuid === reviewOwnerPuuid()) + 1),
      模式: norm.mode, 时长秒: norm.dur, 时间线: goldCurve.filter((_, i) => i % 2 === 0),
      目标物: !aramMode && chart.objectives ? {
        推塔: chart.objectives.towers, 小龙: chart.objectives.dragon.length, 大龙: chart.objectives.baron.length
      } : null,
      玩家: players
    });
    const styleDef = AI_STYLE_DEFS[styleKey] || AI_STYLE_DEFS.coach;
    // 模式限制写在格式要求之前: 顺序反了模型容易只记得格式, 又给大乱斗出"控小龙"的建议
    const systemPrompt = styleDef.sys.replace('{{mode}}', aramMode ? '大乱斗' : '峡谷')
      + (aramMode ? ' 大乱斗没有野区、野怪、插眼控视野或小龙大龙运营，禁止给出这些建议。' : '')
      + '\n' + AI_FORMAT_RULE;
    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent }
    ];
    const resp = await lolAPI.aiChat(messages);
    if (!current()) return;
    if (resp.__error) {
      out.innerHTML = '<div class="rv-ai-err">' + escapeHtml(resp.__error) + '</div>';
    } else {
      const m = resp.choices?.[0]?.message || {};
      let text = typeof m.content === 'string' ? m.content.trim() : '';
      if (!PoroGrowth.validReview(text)) {
        out.textContent = '模型未返回复盘内容，已保留原记录。';
        return;
      }
      // 把 {{Pn}} 换成英雄名后再入库: 缓存里存的是最终文本, 换风格重看不会再问一次模型
      text = (window.PoroAiMd && window.PoroAiMd.fillPlayers) ? window.PoroAiMd.fillPlayers(text, roster) : text;
      const at = Date.now();
      storeSet(key, JSON.stringify({ text, style: styleKey, generatedAt: at }));
      renderAiReviewText(out, text, false, styleKey, at);
    }
  } catch (e) {
    if (current()) out.innerHTML = '<div class="rv-ai-err">AI 请求失败: ' + escapeHtml(e.message) + '</div>';
  } finally {
    if (current()) {
      btn.disabled = false;
      btn.textContent = readAiReviewCache(gameId, styleKey)?.text ? '重新生成' : 'AI 复盘';
    }
  }
}
// AI 配置保存 (userData/ai.json, OpenAI 兼容接口)
// 预览实际请求地址 (与主进程 resolveChatUrl 同规则)
function previewAiUrl(baseUrl) {
  try {
    const u = new URL(baseUrl);
    let path = u.pathname.replace(/\/+$/, '') || '';
    if (!/chat\/completions$/i.test(path)) {
      path += /\/v\d+[a-z]*$/i.test(path) ? '/chat/completions' : '/v1/chat/completions';
    }
    return u.origin + path;
  } catch (e) { return '(地址无效)'; }
}
async function saveAiConfig() {
  const baseUrl = document.getElementById('aiBaseUrl').value.trim();
  const apiKey = document.getElementById('aiApiKey').value.trim();
  const model = document.getElementById('aiModel').value.trim() || 'glm-4-flash';
  if (!baseUrl) return toolMsg('<span style="color:var(--negative)">请填写接口地址</span>');
  const result = await lolAPI.saveAiConfig({ baseUrl, apiKey, model });
  if (result?.__error) return toolMsg('<span style="color:var(--negative)">保存失败: ' + escapeHtml(result.__error) + '</span>');
  const keyEl = document.getElementById('aiApiKey');
  if (keyEl) { keyEl.value = ''; keyEl.placeholder = '已使用 Windows 安全存储保存；留空表示不修改'; }
  toolMsg('<span style="color:var(--positive)">AI 配置已安全保存<br>实际请求: ' + escapeHtml(previewAiUrl(baseUrl)) + '</span>');
}
// 连通性测试: 发送最小请求验证 地址/Key/模型 是否可用
async function testAiConfig() {
  toolMsg('测试连接中...');
  try {
    const cfg = await lolAPI.getAiConfig();
    if (!cfg || cfg.__error || !cfg.hasApiKey || !cfg.baseUrl) return toolMsg('<span style="color:var(--negative)">请先填写并保存配置</span>');
    const resp = await lolAPI.aiChat([{ role: 'user', content: '回复 OK 两个字母即可' }]);
    if (resp.__error) return toolMsg('<span style="color:var(--negative)">测试失败: ' + resp.__error + '</span>');
    const text = resp.choices?.[0]?.message?.content || '(空响应)';
    toolMsg('<span style="color:var(--positive)">测试成功, 模型回复: ' + text.replace(/</g, '&lt;').substring(0, 60) + '</span>');
  } catch (e) {
    toolMsg('<span style="color:var(--negative)">测试失败: ' + e.message + '</span>');
  }
}
// 拉取接口的可用模型: 服务商下线/改名模型是"配置看着对但一直报错"的最常见原因
async function fetchAiModels() {
  toolMsg('正在拉取模型列表...');
  try {
    const cfg = await lolAPI.getAiConfig();
    if (!cfg || cfg.__error || !cfg.hasApiKey || !cfg.baseUrl) {
      return toolMsg('<span style="color:var(--negative)">请先填写并保存配置</span>');
    }
    const res = await lolAPI.listAiModels();
    if (!res || res.__error) {
      return toolMsg('<span style="color:var(--negative)">拉取失败: ' + escapeHtml(res?.__error || '未知错误') + '</span>');
    }
    const all = Array.isArray(res.models) ? res.models : [];
    // 图像/视频/语音/向量模型不能做对话, 先过滤掉, 免得填进去又是一个"用不了"
    const chat = all.filter(m => !/image|video|tts|speech|whisper|embed|rerank/i.test(m));
    const list = document.getElementById('aiModelList');
    if (list) list.innerHTML = chat.map(m => '<option value="' + escapeHtml(m) + '"></option>').join('');
    if (chat.length) storeSet('aiModelCache', JSON.stringify(chat));
    const modelEl = document.getElementById('aiModel');
    const current = (modelEl?.value || '').trim();
    let note = '';
    if (modelEl && chat.length) {
      if (!current) { modelEl.value = chat[0]; note = '；已填入 ' + chat[0]; }
      else if (chat.indexOf(current) < 0) note = '；当前填写的「' + current + '」不在列表里，可能已下线';
    }
    toolMsg('<span style="color:var(--positive)">可用模型 ' + chat.length + ' 个' + escapeHtml(note) + '（点模型输入框可直接选）</span>');
  } catch (e) {
    toolMsg('<span style="color:var(--negative)">拉取失败: ' + escapeHtml(e.message) + '</span>');
  }
}
async function loadAiConfig() {
  try {
    const cfg = await lolAPI.getAiConfig();
    if (!cfg || cfg.__error) return;
    const el1 = document.getElementById('aiBaseUrl'), el2 = document.getElementById('aiApiKey'), el3 = document.getElementById('aiModel');
    if (el1 && cfg.baseUrl) el1.value = cfg.baseUrl;
    if (el3 && cfg.model) el3.value = cfg.model;
    if (el2 && cfg.hasApiKey) { el2.value = ''; el2.placeholder = '已使用 Windows 安全存储保存；留空表示不修改'; }
    const styleEl = document.getElementById('aiReviewStyle');
    if (styleEl) styleEl.value = currentAiReviewStyle();
    // 上次拉取过的模型列表直接复用, 省一次网络请求
    try {
      const cached = JSON.parse(storeGet('aiModelCache') || '[]');
      const list = document.getElementById('aiModelList');
      if (list && Array.isArray(cached) && cached.length) {
        list.innerHTML = cached.map(m => '<option value="' + escapeHtml(String(m)) + '"></option>').join('');
      }
    } catch (e) {}
  } catch (e) {}
}
