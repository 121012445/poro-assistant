// 图标兜底：Node 测试 require 本文件时 icons.js 不在作用域（同 home.js 的守卫）。
if (typeof poroIcon !== 'function') { globalThis.poroIcon = () => '<svg class="pi"></svg>'; }

// 加载页/选人页: 从 gameflow session 拉取10名玩家的段位+最近战绩 (同类工具/同类工具 风格)
const livePlayersCache = { key: "", data: null, premadeGroups: null };
// 本局已知的开黑分组 (puuid -> 组号), 按对局粘住, 同一局内只增不减。
//
// 为什么需要: 「组N」标签有两个来源 —— 选人期的 lobby challengeId (进对局后 gameflow
// session 里就没有这个字段) 和近 30 场同队的推断 (要等 10 人战绩拉完)。实时页每 4/12 秒
// 重入一次, 只要某一帧两个来源都为空 (骨架渲染 / 缓存键漂移 / SGP 抖动 / Live Client Data
// 只返回己方 5 人), 那一帧就按"没有开黑组"画, 下一帧再补回来 —— 用户看到的就是
// "组队标签时而显示时而消失"。
// 现在所有渲染路径 (骨架 / 缓存命中 / 收尾) 渲染前都过 resolveLivePremadeGroups(): 单帧
// 拿不到数据就沿用本局已知结果, 组号按成员集合沿用旧号 (不会在 组1/组2 之间跳)。
const livePremadeSticky = { gameKey: '', groups: {} };

// 把 puuid -> 组号 拆成「成员集合」维度, 用来判断两次结果是同一个组。
function premadeComponents(groups) {
  const byGroup = new Map();
  for (const [puuid, gid] of Object.entries(groups || {})) {
    if (!puuid || gid === null || gid === undefined || gid === '') continue;
    if (!byGroup.has(gid)) byGroup.set(gid, []);
    byGroup.get(gid).push(puuid);
  }
  const out = [];
  for (const [gid, members] of byGroup) {
    const unique = [...new Set(members)].sort();
    if (unique.length < 2) continue;          // 单人不成组
    out.push({ key: unique.join('|'), members: unique, gid });
  }
  return out.sort((a, b) => (Number(a.gid) || 0) - (Number(b.gid) || 0));
}

// 合并「上一帧已知」与「本帧新算」: 本帧为准, 本帧没覆盖到的旧组整组保留。
function mergePremadeGroups(prev, next) {
  const known = premadeComponents(prev);
  const fresh = premadeComponents(next);
  if (!fresh.length) return Object.keys(prev || {}).length ? { ...prev } : {};
  const knownByKey = new Map(known.map(c => [c.key, c]));
  const merged = [];
  const taken = new Set();
  let maxId = known.reduce((max, c) => Math.max(max, Number(c.gid) || 0), 0);
  for (const c of fresh) {
    const same = knownByKey.get(c.key);
    const gid = same && !taken.has(same.gid) ? same.gid : 0;
    if (gid) taken.add(gid);
    merged.push({ members: c.members, gid });
  }
  for (const c of merged) if (!c.gid) c.gid = ++maxId;
  const freshMembers = new Set(fresh.flatMap(c => c.members));
  for (const c of known) {
    if (c.members.some(m => freshMembers.has(m))) continue;   // 与本帧冲突, 以本帧为准
    let gid = c.gid;
    if (taken.has(gid) || merged.some(m => m.gid === gid)) gid = ++maxId;
    taken.add(gid);
    merged.push({ members: c.members, gid });
  }
  const out = {};
  for (const c of merged) for (const puuid of c.members) out[puuid] = c.gid;
  return out;
}

// 渲染前的唯一入口: 任何一次刷新都带上本局已知分组。
function resolveLivePremadeGroups(premadeGroups) {
  // _currentGameKey 声明在 social.js (加载顺序在 live.js 之后), Node 单测只加载本文件时不存在
  const gameKey = typeof _currentGameKey === 'string' ? _currentGameKey : '';
  if (livePremadeSticky.gameKey !== gameKey) {
    livePremadeSticky.gameKey = gameKey;
    livePremadeSticky.groups = {};
  }
  const merged = mergePremadeGroups(livePremadeSticky.groups, premadeGroups);
  livePremadeSticky.groups = merged;
  return merged;
}
// 某个玩家本局已知的组号 (给局部刷新兜底用)
function stickyPremadeGroupOf(puuid) {
  return puuid && livePremadeSticky.groups ? (livePremadeSticky.groups[puuid] ?? null) : null;
}
// 上次实际写进 #liveGameArea 的模板字符串 (见 renderLiveTeams 里的比对说明)
let _livePageHtml = '';
function invalidateLivePageCache() {
  _livePageHtml = '';
  window.PoroGlacierLive?.reset();
}
// 1.5.146b: 自定义对局/训练模式提示条的状态。hint 必须进 renderLiveTeams 的
// pageHtml 由比对守卫统一管理 —— 之前 body.prepend 加在渲染之外, 每次比对重绘
// (pageHtml 不含 hint) 都会把 hint 抹掉, 下一轮全量路径又 prepend 回来,
// 表现为顶部提示条偶尔出现偶尔消失。
// 1.5.148: 顶部自定义对局提示条整体移除 (用户要求不要这一行; 闪烁问题随之消失)
// 选人阶段缓存的玩家列表 (加载页面/游戏开始时复用)
let champSelectParticipants = null;
let liveRenderToken = 0;
// 当前对局是否为大乱斗类模式 (决定玩家卡上显示平衡性调整); 由 renderLiveFromGameflow 按 gameflow 队列更新
let liveBalanceMode = false;
// 当前对局的强度榜模式 (aram / aram_mayhem / urf / null), 用于英雄强度角标
let liveTierMode = null;
// 峡谷排位对局: 无专属强度榜, 用英雄库页那份排位 T 级 (balance.js 的 loadRankedTiers)
let liveRankedTier = false;
// 当前对局的模式家族 (rift/aram/arena/fun/other): 习惯卡的阵亡阈值要按模式走 ——
// 大乱斗一场死 8~10 次很常见, 用峡谷阈值会全员误报 (2026-11 用户反馈)
let liveModeFamily = "other";
// 1.6.21: 当前对局本人 puuid —— 小代标签不对自己贴
let liveSelfPuuid = null;
// 1.6.51: 最近一次渲染时的对局阶段 —— 遭遇记账要按阶段决定记不记 (选人阶段不记)
let livePhase = '';
// 玩家近期战绩缓存 (puuid 维度, TTL 10 分钟): 实时页跨局/首页切账号共用, 避免每局重拉 100 场
const SGP_RECENT_CACHE_TTL = 10 * 60 * 1000;
const sgpRecentCache = new Map(); // key = `${platformId}|${puuid}`

// 1.6.22: 小代标签不能只看胜率 —— 低段位里"个人碾压但队友拖后腿"的那种号,
// 胜率可能只有五成出头, 数据却明显不是这个段位的人。
// 判"队内最佳"用 utils.js 的 championRatingOf (1.6.23 起按位置归一化, 辅助也能竞争),
// 只求我方 5 人里的第一名, 不渲染、不请求额外接口。
// 拿不到同队队友数据时返回 null (= 未知), 绝不返回 false —— 外服/LCU 单人返回的接口
// 每个人都会变成"队内第一", 那会把所有外服玩家都标成小代。
function teamBestFlag(participants, me) {
  if (!me || !Array.isArray(participants)) return null;
  const mates = participants.filter(x => x && x.teamId != null && x.teamId === me.teamId);
  if (mates.length < 5) return null;             // 队友数据不全, 无法比较
  const mine = championRatingOf(me, mates);
  for (const m of mates) {
    if (m === me) continue;
    if (me.puuid && m.puuid === me.puuid) continue;
    if (championRatingOf(m, mates) > mine) return false;
  }
  return true;
}
// 队内占比: 伤害 / 承伤 / 经济 / 参团。
// 玩家卡上的彩色数据标签靠它 —— 只看胜率和 KDA 分不出"被带飞"和"carry 赢", 占比能。
// 取不到字段时整块返回空对象 (而不是写 0), 渲染层据此整排不显示,
// 避免国服某些模式缺字段时出现一排毫无意义的 0%。
function teamShareOf(participants, me, k, a, keys) {
  const K = keys || { dmg: 'totalDamageDealtToChampions', tank: 'totalDamageTaken', gold: 'goldEarned', kills: 'kills', vision: 'visionScore' };
  const mates = (participants || []).filter(x => x && x.teamId === me.teamId);
  if (!mates.length) return {};
  // 1.6.11: 日服/外服走 LCU 兜底, 客户端战绩接口只返回自己 1 人 (队友数据 Riot 不提供)。
  // 此时"我的值 / 同队总和"恒等于 100% (参团 k+a 除以自己的击杀甚至会 >100%),
  // 是一排彻底失真的假占比。占比类字段一律置 null 让渲染层整排跳过,
  // 但保留 dmgGold/vision 这类只靠自己数据就能算的真实指标 (伤转/视野不该跟着一起丢)。
  const soloOnly = mates.length < 2;
  const num = (o, key) => Number(o && o[key]) || 0;
  const total = key => mates.reduce((n, x) => n + num(x, key), 0);
  const pct = (v, all) => (all > 0 ? Math.round((v / all) * 100) : null);
  const dmg = num(me, K.dmg), gold = num(me, K.gold);
  const dmgAll = total(K.dmg);
  const dmgPct = soloOnly ? null : pct(dmg, dmgAll);
  if (!soloOnly && dmgPct == null) return {};
  const teamKills = total(K.kills);
  // 1.5.139: 击杀伤害效率 (同类参考实现 同款公式) = 击杀占比 ÷ 伤害占比。
  // 1.0 = 我的击杀份额和伤害份额持平; >1 说明拿头效率高于输出贡献 (收头型),
  // <1 说明输出打了不少但人头被队友收走 (工具人/补伤位)。纯 summary 可算, 零额外请求。
  // 同样依赖队友, 单人时置 null。
  const kde = !soloOnly && teamKills > 0 && dmg > 0 && dmgAll > 0
    ? Math.round(((k / teamKills) / (dmg / dmgAll)) * 100) / 100
    : null;
  return {
    dmgPct,
    tankPct: soloOnly ? null : pct(num(me, K.tank), total(K.tank)),
    goldPct: soloOnly ? null : pct(gold, total(K.gold)),
    kp: !soloOnly && teamKills > 0 ? Math.round(((k + a) / teamKills) * 100) : null,
    // 伤转率 = 伤害 / 经济。同样是 20% 经济占比, 打出 180% 伤转和 90% 伤转是两种人。
    dmgGold: gold > 0 ? Math.round((dmg / gold) * 100) : null,
    vision: num(me, K.vision) || null,
    kde
  };
}
// 每局 10 人、每条约十几 KB (近 10 场 + 30 场同队记录); 长时间挂着会一直累积, 只保留最近的
const SGP_RECENT_CACHE_MAX = 300;

// 实时概览、卡片和胜率角标共用已载入样本，不为补足场次额外请求。
function liveResult(v) {
  const key = String(v).trim().toLowerCase();
  if (['win', 'true', '1'].includes(key)) return true;
  if (['fail', 'loss', 'lose', 'false', '0'].includes(key)) return false;
  return null;
}

function liveQueueLabel(id) {
  if (!id) return '全部模式';
  return (typeof QUEUE_NAMES !== 'undefined' && QUEUE_NAMES[id])
    || ({ 420: '单双排', 440: '灵活组排', 450: '极地大乱斗', 2400: '海克斯大乱斗' })[id] || '队列 ' + id;
}

function liveQueueMetrics(p) {
  const current = Number(window._poroLiveModeContext?.queueId);
  const queueId = !p?.__idlePreview && Number.isInteger(current) && current > 0 ? current : 0;
  const label = liveQueueLabel(queueId);
  const raw = Array.isArray(p?.recent) ? p.recent : [];
  const all = [];
  for (const row of raw) {
    if (!row || row.pendingSettlement || row.wasRemake || row.remake || row.winKnown === false || row.compareMissing?.includes('win')) continue;
    const win = liveResult(row.win);
    if (win !== null) all.push(row.win === win ? row : { ...row, win });
  }
  const games = queueId ? all.filter(g => +g.queueId === queueId) : all;
  const n = games.length;
  const wins = games.filter(r => liveResult(r.win)).length;
  const allWins = all.filter(r => liveResult(r.win)).length;
  const wr = n ? Math.round(wins * 100 / n) : null;
  const complete = n && games.every(g => [g.k, g.d, g.a].every(v =>
    v != null && v !== '' && Number.isFinite(+v) && +v >= 0));
  const sum = key => games.reduce((total, g) => total + +g[key], 0);
  const kda = complete ? ((sum('k') + sum('a')) / Math.max(1, sum('d'))).toFixed(1) : '--';
  const empty = n ? '' : p?.recentFailed ? '查询失败' : all.length ? '本队列无样本'
    : raw.length || p?.recentIncomplete ? '缺少胜负结果' : p?.recentSettled ? '暂无战绩' : '加载中';
  const record = n ? `${wins} 胜 ${n - wins} 负` : empty;
  const sample = n ? (n < 5 ? '样本少' : `${n} 场`) : empty;
  const summary = label + ' · ' + record + (n && n < 5 ? ' · 样本少' : '');
  const overall = all.length ? `全部模式 ${all.length} 场 · 胜率 ${Math.round(allWins * 100 / all.length)}%` : '';
  const tone = n < 5 ? '' : wr >= 55 ? 'good' : wr <= 45 ? 'poor' : '';
  const rateText = !n ? '--' : n < 5 ? '样本少' : wr + '%';
  const rateClass = tone === 'good' ? 'positive' : tone === 'poor' ? 'negative' : 'neutral';
  const title = queueId || n < 5 ? summary : label + ' · ' + liveRecordText(n, wins, empty);
  return { queueId, label, all, games, n, wins, wr, tone, kda, record, empty, sample, summary, overall,
    rateText, rateClass, title };
}

function liveCardRecent(p) {
  if (!p.recent.length) {
    const message = p.recentOverview.empty;
    return '<span class="' + (message === '加载中' ? 'ri-loading' : 'ri-empty') + '">' + message + '</span>';
  }
  return p.recent.slice(0, recentLimit()).map(r => recentIcon(r, p, { card: true })).join('');
}

function liveQueueView(p) {
  const m = liveQueueMetrics(p);
  const view = { ...p, recent: m.games, recentOverview: m };
  if (window.PoroHabits) view.habitProfile = window.PoroHabits.buildHabitProfile(m.games, liveModeFamily);
  return view;
}

async function sgpProfileFor(platformId, puuid, count = 30) {
  const key = platformId + '|' + puuid;
  const hit = sgpRecentCache.get(key);
  if (hit && Date.now() - hit.t < (hit.ttl || SGP_RECENT_CACHE_TTL)) return hit;
  const recent = [];
  const teamGames = [];
  const flashSamples = [];
  let recentIncomplete = false;
  const behaviorSamples = [];      // 投降/信号统计需要比战绩列表更多的场次 (≥8 场), 单独收集, 见 behavior-tags.js
  try {
    const resp = await lolAPI.sgpMatchHistory(platformId, puuid, 0, count);
    if (!resp || resp.__error) throw new Error(resp?.__error || 'SGP 战绩暂不可用');
    if (resp) {
      const games = resp.games?.games ?? resp.games ?? resp;
      if (!Array.isArray(games)) throw new Error('SGP 战绩格式异常');
      for (const g of games) {
        const gj = g && g.json ? g.json : (g || {});
        const gameMode = modeName(gj);
        if (isExcludedGame({ mode: gameMode, queueId: gj.queueId, gameMode: gj.gameMode, gameType: gj.gameType })) continue;
        const me = (gj.participants || []).find(x => x && x.puuid === puuid);
        if (!me) continue;
        const teammates = (gj.participants || [])
          .filter(x => x && x.puuid && x.teamId === me.teamId)
          .map(x => x.puuid);
        if (teammates.length > 1) teamGames.push({ id: String(gj.gameId || gj.gameCreation || teamGames.length), players: teammates });
        const stats = me.stats || me;
        flashSamples.push([
          me.spell1Id ?? stats.spell1Id ?? me.summoner1Id ?? stats.summoner1Id,
          me.spell2Id ?? stats.spell2Id ?? me.summoner2Id ?? stats.summoner2Id
        ]);
        const win = liveResult(stats.win ?? stats.wins ?? me.win);
        if (me.wasRemake || stats.wasRemake || gj.wasRemake || gj.remake || stats.gameEndedInEarlySurrender === true || gj.pendingSettlement) continue;
        if (win == null || me.winKnown === false || stats.winKnown === false) { recentIncomplete = true; continue; }
        if (recent.length < 20) {
          const k = stats.kills ?? me.kills ?? 0, d = stats.deaths ?? me.deaths ?? 0, a = stats.assists ?? me.assists ?? 0;
          // 1.5.139: 单杀次数 (同类参考实现 同源字段 challenges.soloKills); 字段缺失记 null 而不是 0,
          // 否则少数没有该字段的模式会把场均单杀拉低成假数据。
          const soloRaw = stats.challenges?.soloKills ?? me.challenges?.soloKills;
          recent.push({
            // 1.5.76: 带上 gameId, 实时页点这张卡才能按需拉这一局的完整详情
            gameId: gj.gameId || gj.gameID || gj.gameUuid || gj.gameUUID || 0,
            champId: normalizeChampId(me.championId || stats.championId), win, k, d, a,
            mode: gameMode, ts: gj.gameCreation || gj.gameEndTimestamp || 0,
            // 1.6.21: 小代标签只统计当前排位队列, 战绩行必须带上队列号
            queueId: Number(gj.queueId) || 0,
            position: me.teamPosition || me.individualPosition || me.position || me.lane || stats.teamPosition || stats.lane || '',
            // 1.5.136: 分均CS 数据源 (补刀含野怪)
            cs: (Number(stats.totalMinionsKilled) || 0) + (Number(stats.neutralMinionsKilled) || 0),
            dur: Number(gj.gameDuration) || 0,
            solo: soloRaw == null ? null : (Number(soloRaw) || 0),
            // 1.6.22: 本局是否我方评分第一 (小代标签的"数据碾压"证据)。
            // 队友数据不全时为 null, 由 smurf-tags.js 决定该场不参与比例计算。
            best: teamBestFlag(gj.participants, me),
            // 习惯卡的"一血"用: 拿一血(含参与)。字段缺失记 null —— 不能把"没这个字段"当成"没拿到"。
            fb: (() => {
              const kill = stats.firstBloodKill ?? me.firstBloodKill;
              const assist = stats.firstBloodAssist ?? me.firstBloodAssist;
              if (kill == null && assist == null) return null;
              return !!(kill || assist);
            })(),
            ...teamShareOf(gj.participants, me, k, a)
          });
        }
        const behavior = extractBehavior(Object.assign({}, me, { win }));
        if (behavior && behaviorSamples.length < 30) behaviorSamples.push({ behavior });
      }
    }
  } catch (e) { throw e; }
  // 成功但确实没有历史时只做短负缓存；网络/鉴权失败完全不缓存。
  const profile = { t: Date.now(), ttl: recent.length || teamGames.length ? SGP_RECENT_CACHE_TTL : 30000, recent, teamGames, behaviorSamples, recentIncomplete, flashPreference: summarizeFlashPreference(flashSamples) };
  sgpRecentCache.delete(key);          // 重新写入放到末尾 (最新)
  sgpRecentCache.set(key, profile);
  limitMapSize(sgpRecentCache, SGP_RECENT_CACHE_MAX);
  return profile;
}
async function lcuProfileFor(platformId, puuid, count = 30) {
  const key = 'LCU|' + platformId + '|' + puuid;
  const hit = sgpRecentCache.get(key);
  if (hit && Date.now() - hit.t < (hit.ttl || SGP_RECENT_CACHE_TTL)) return hit;
  const response = await lolAPI.lcuRequest('GET', `/lol-match-history/v1/products/lol/${encodeURIComponent(puuid)}/matches?begIndex=0&endIndex=${Math.max(10, count)}`);
  if (!response || response.__error) throw new Error(response?.__error || 'LCU 战绩暂不可用');
  const recent = [];
  const teamGames = [];
  const flashSamples = [];
  let recentIncomplete = false;
  const rows = response.games?.games ?? response.games ?? response;
  if (!Array.isArray(rows)) throw new Error('LCU 战绩格式异常');
  for (const raw of rows) {
    const game = normalizeGame(raw, false);
    if (isExcludedGame(game)) continue;
    const me = (game.participants || []).find(p => p.puuid === puuid);
    if (!me) continue;
    const teammates = (game.participants || []).filter(p => p.puuid && p.teamId === me.teamId).map(p => p.puuid);
    if (teammates.length > 1) teamGames.push({ id: String(game.gid || game.time || teamGames.length), players: teammates });
    if (me.wasRemake || game.wasRemake || game.remake || game.pendingSettlement) continue;
    const win = me.winKnown === false || me.compareMissing?.includes('win') ? null : liveResult(me.win);
    if (win == null) { recentIncomplete = true; continue; }
    flashSamples.push(me.spells || []);
    if (recent.length < 20) recent.push({
      // 1.5.76: LCU 兜底路径同样带上 gameId (raw 是原始 game 对象, normalizeGame 只留了 gid)
      gameId: raw.gameId || raw.gameIdString || game.gameId || game.gid || 0,
      champId: me.championId, win, k: me.k || 0, d: me.d || 0, a: me.a || 0,
      mode: game.mode, ts: game.time || 0,
      // 1.6.22: 补上队列号 —— 1.6.21 只给 SGP 路径加了, LCU 兜底路径缺这一项,
      // 结果日服/外服样本会退回全量 (大乱斗战绩混进排位胜率)。
      queueId: Number(game.queueId) || 0,
      position: me.position || me.teamPosition || me.individualPosition || me.lane || '',
      // 1.5.136: 分均CS 数据源 (normalizeGame 已把两债合并进 cs)
      cs: me.cs || 0, dur: game.dur || 0,
      // 1.5.139: LCU 战绩接口没有 soloKills 记录 (同类参考实现 同款结论), 只有 challenges 才给
      solo: me.challenges?.soloKills != null ? (Number(me.challenges.soloKills) || 0) : null,
      // 1.6.22: 本局是否我方评分第一 (LCU 路径同样用压平后的 participants)
      best: teamBestFlag(game.participants, me),
      // 习惯卡的"一血"用。LCU 侧 normalizeGame 只映射了 firstBloodKill (没有 assist),
      // 所以这条在 LCU 兜底路径上偏保守: 只认"自己拿到一血", 不算参与。
      fb: typeof me.fb === 'boolean' ? me.fb : null,
      ...teamShareOf(game.participants, me, me.k || 0, me.a || 0, { dmg: 'dmg', tank: 'dmgTaken', gold: 'gold', kills: 'k' })
    });
  }
  const profile = { t: Date.now(), ttl: recent.length || teamGames.length ? SGP_RECENT_CACHE_TTL : 30000, recent, recentIncomplete, teamGames, flashPreference: summarizeFlashPreference(flashSamples) };
  sgpRecentCache.delete(key);          // 重新写入放到末尾 (最新)
  sgpRecentCache.set(key, profile);
  limitMapSize(sgpRecentCache, SGP_RECENT_CACHE_MAX);
  return profile;
}
async function recentProfileFor(platformId, puuid, count = 30) {
  if (!isTencentPlatform(platformId)) return lcuProfileFor(platformId, puuid, count);
  // SGP 网关故障 (如 HTTP 503, 一故障就是几分钟) 期间组队推断/闪现偏好会整体失明:
  // SGP 失败或空数据时回退 LCU 战绩接口, 场次可能少一些但功能不至于整体失效。
  let sgpProfile = null;
  try {
    sgpProfile = await sgpProfileFor(platformId, puuid, count);
    if (sgpProfile.recent.length || sgpProfile.teamGames.length) return sgpProfile;
  } catch (e) { /* SGP 故障, 走 LCU 兜底 */ }
  try {
    const lcu = await lcuProfileFor(platformId, puuid, count);
    if (!sgpProfile || lcu.recent.length || lcu.teamGames.length || lcu.recentIncomplete) return lcu;
  } catch (e) { /* LCU 也不可用 */ }
  return sgpProfile || { t: Date.now(), ttl: 30000, recent: [], recentFailed: true, teamGames: [], flashPreference: null };
}
// Live Client Data 只给 Riot ID ("名字#TAG"), 没有真实 puuid; 选人会话的 theirTeam 在
// 征召阶段也不给真实身份。旧实现把 Riot ID 直接当 puuid 传进 SGP, 接口必然查不到 ——
// 表现就是敌方 5 人卡片上的"最近常用英雄/胜率/习惯标签"整排空白, 而队友正常。
// 这里用客户端的 alias/lookup 反查一次真实 puuid, 查到了再继续拉画像。
// 结果按 Riot ID 缓存: 同一局轮询每 4/12 秒重入一次, 不缓存会反复打同一个请求。
const _riotIdPuuidCache = new Map();     // riotId(小写) → { t, puuid }
const RIOTID_CACHE_TTL = 30 * 60 * 1000;
const RIOTID_FAIL_TTL = 30 * 1000;   // 查不到只压 30 秒: 5 分钟太久, 偶发限流/抖动会让那张卡一直转圈
async function resolvePuuidFromRiotId(riotId) {
  const raw = String(riotId || '').trim();
  const key = raw.toLocaleLowerCase();
  if (!key || key.indexOf('#') < 0) return '';
  const hit = _riotIdPuuidCache.get(key);
  if (hit && Date.now() - hit.t < (hit.puuid ? RIOTID_CACHE_TTL : RIOTID_FAIL_TTL)) return hit.puuid;
  let puuid = '';
  try {
    const at = raw.lastIndexOf('#');
    const gameName = raw.slice(0, at).trim();
    const tagLine = raw.slice(at + 1).trim();
    if (gameName && tagLine) {
      // 国服这张接口必须 gameName 与 tagLine 同时给, 缺一个直接 404
      const r = await lolAPI.lcuRequest(
        'GET',
        '/lol-summoner/v1/alias/lookup?gameName=' + encodeURIComponent(gameName) + '&tagLine=' + encodeURIComponent(tagLine)
      );
      if (r && !r.__error && r.puuid) puuid = String(r.puuid);
    }
  } catch (e) { puuid = ''; }
  _riotIdPuuidCache.delete(key);
  _riotIdPuuidCache.set(key, { t: Date.now(), puuid });
  limitMapSize(_riotIdPuuidCache, 200);
  return puuid;
}
async function announceInferredPremades(players, groups) {
  if (!premadeNotifyOn) return;
  const grouped = new Map();
  for (const player of players) {
    const groupId = player.puuid ? groups[player.puuid] : null;
    if (!groupId) continue;
    if (!grouped.has(groupId)) grouped.set(groupId, []);
    grouped.get(groupId).push(player);
  }
  const valid = [...grouped.values()].filter(group => group.length >= 2);
  const stateEl = document.getElementById('premadeNotifyState');
  if (!valid.length) {
    if (stateEl) stateEl.textContent = '本局未发现开黑组';
    return;
  }
  const key = valid.map(group => group.map(p => p.puuid).sort().join('+')).sort().join('|');
  const label = valid.map(group => group.map(p => p.name || nameCache[p.puuid] || '未知').join(' & ')).join('；');
  if (stateEl) stateEl.textContent = '疑似开黑: ' + label;
  if (_premadeNotifiedFor === key) return;
  _premadeNotifiedFor = key;
  const text = '👥 疑似开黑组合（近30场同队≥3次）: ' + label;
  showToast(text, 'positive');
  if (window._gameflowPhase === 'ChampSelect' && !complianceOn) {
    const result = await sendGameChat(text);
    if (!result.ok) logDebug('[premade] chat skip:', result.error);
  }
}
// 取 Live Client Data 的双方玩家。
//
// 2026-09-27 从 renderLiveFromGameflow 抽出：这一段是「问主进程要 live data」的
// 纯取数逻辑 —— 只依赖 phase 和 session 给的 parts, 只返回玩家数组 (或 null),
// 不碰 DOM、不写模块状态。主流程里紧跟着的「一个都没有就报错返回」仍留在调用点,
// 因为那要动 body/err。
//
// parts 在这里只用来判断"session 到底给没给数据": 兜底路径只在 session 为空时才走。
async function fetchLivePlayers(phase, parts) {
  // 对局中优先用 Live Client Data: 它有完整 10 人 (含对手/BOT), 名字/英雄/位置均齐备
  // session 只在选人阶段有完整 puuid; 海斗 playerChampionSelections 只有已方 5 人, 不足以覆盖双方
  // 国服/海斗早期偶发 allPlayers 只返 1 人 → playerlist 兜底 + 重试最多 3 次 (每次 800ms)
  let livePlayers = null;
  if (phase === "InProgress") {
    for (let attempt = 0; attempt < 3 && (!livePlayers || livePlayers.length < 5); attempt++) {
      try {
        const pl = await lolAPI.livePlayerlist();
        const plInfo = Array.isArray(pl) ? ('len=' + pl.length + ' first=' + JSON.stringify(pl[0] || {}).substring(0, 200)) : 'type=' + typeof pl;
        logDebug(`[livePage] playerlist attempt=${attempt} isArray=${Array.isArray(pl)} ${plInfo}`);
        if (Array.isArray(pl) && pl.length >= 5) { livePlayers = pl; break; }
      } catch (e) {}
      try {
        const gd = await lolAPI.liveGameData();
        if (gd && gd.allPlayers && gd.allPlayers.length >= 5) { livePlayers = gd.allPlayers; break; }
        if (gd && gd.allPlayers && gd.allPlayers.length) livePlayers = gd.allPlayers; // 1人版兜底
      } catch (e) {}
      if (!livePlayers || livePlayers.length < 5) await new Promise(r => setTimeout(r, 800));
    }
  }
  // 兜底: 历史兼容路径 (ChampSelect 等 live data 不可用的阶段)
  // 绝不能在选人阶段读取 Live Client Data：该服务常在下一局选人时仍保留上一局双方阵容。
  if (phase !== 'ChampSelect' && !livePlayers && !parts.length) {
    try {
      const gd = await lolAPI.liveGameData();
      if (gd && !gd.__error && gd.allPlayers && gd.allPlayers.length) {
        livePlayers = gd.allPlayers;
      }
    } catch (e) {}
  }
  return livePlayers;
}

// 把 live data / session 两路数据统一成内部 players 结构。
//
// 2026-09-27 从 renderLiveFromGameflow 抽出。原来这段散在主流程中间: 先建
// championId→puuid 映射, 再定义两个纯工具函数, 然后两个分支各拼一次对象 ——
// 读的时候得在主流程里来回跳。整块搬进来后, 只依赖入参和全局量。
//
// 注意: 两路都取不到时返回 undefined (不是空数组) —— 原实现就是这样,
// applyLoadingTeamFallback 对非数组原样返回, 调用方也没有判空分支。
function buildLivePlayers(livePlayers, parts, phase) {
  // 从 session 抽出 championId -> puuid 映射, 给 live data 玩家回填 puuid (用于黑名单/相识)
  const sessionByChamp = {};
  for (const sp of parts) {
    const cid = normalizeChampId(sp.championId);
    if (cid) sessionByChamp[cid] = sp;
  }
  const normTeam = (t) => {
    if (t == null || t === '') return 0;
    if (typeof t === 'number') return t === 100 ? 100 : t === 200 ? 200 : 0;
    const s = String(t).trim().toUpperCase();
    if (s === 'ORDER' || s === '100' || s === 'BLUE') return 100;
    if (s === 'CHAOS' || s === '200' || s === 'RED') return 200;
    return 0;
  };

  const applyLoadingTeamFallback = (list) => {
    if (!Array.isArray(list) || list.length !== 10) return list;
    const known = list.filter(p => p.team === 100 || p.team === 200).length;
    if (known) return list;
    // 国服加载页的 gameflow participants 真实返回 10 人，但每项只有
    // championId/puuid/skin/spells，没有 team/teamId。该数组仍按双方各 5 人排列；
    // 若不兜底，10 人会全部掉进“队伍识别中”，蓝红两栏就显示 0 人。
    return list.map((p, index) => ({ ...p, team: index < 5 ? 100 : 200 }));
  };

  let players;
  if (livePlayers && livePlayers.length) {
    // 对局中: 直接用 Live Client Data 构建 10 人 (含对手/BOT, 字段完整)
    players = livePlayers.map(lp => {
      let cid = lp.championId || 0;
      if (!cid && lp.championName && allChampions) {
        // Live Client Data 的 championName 是英文皮肤名 (如 "Yasuo"),
        // allChampions[].name 是中文, 先按英文 id 匹配, 中文名仅作兜底。
        const found = Object.values(allChampions).find(c =>
          (c.id || '').toLowerCase() === lp.championName?.toLowerCase() || c.name === lp.championName);
        if (found) cid = +found.key;
      }
      const sp = cid ? sessionByChamp[cid] : null;
      // 国服 Live Client Data 的 playerList 常常只给 riotId ("名字#TAG"),
      // riotIdGameName / summonerName 双双为空。十人卡能显示名字是靠 nameCache 兜底,
      // 车队视角这类没有缓存的调用方就只剩"未知" —— 这里先把 riotId 的前缀切出来。
      const riotName = lp.riotId ? String(lp.riotId).split('#')[0].trim() : '';
      return {
        puuid: sp?.puuid || lp.riotId || '',
        championId: cid,
        team: normTeam(lp.team),
        position: lp.position || '',
        boardPosition: lp.teamPosition || lp.assignedPosition || '',
        name: lp.riotIdGameName || lp.summonerName || riotName || sp?.summonerName || sp?.gameName || '',
        items: (lp.items || []).map(item => +(item?.itemID ?? item?.itemId ?? item) || 0).filter(Boolean),
        // 技能计时用: Live Client Data 给的是技能名 (中文/英文随客户端语言)
        spells: lp.summonerSpells
          ? [lp.summonerSpells.summonerSpellOne?.displayName || '', lp.summonerSpells.summonerSpellTwo?.displayName || '']
          : [],
        challengeId: sp?.challengeId ?? 0,
        isBot: !!lp.isBot
      };
    });
  } else if (parts.length) {
    // 选人/加载阶段: 仅有 session 数据, championId 用 session 的
    players = parts.map(p => ({
      puuid: p.puuid || "",
      championId: normalizeChampId(p.championId),
      team: normTeam(p.team ?? p.teamId ?? ''),
      position: p.position || "",
      boardPosition: p.assignedPosition || p.teamPosition || p.individualPosition || '',
      boardSeat: p.cellId,
      name: p.summonerName || p.gameName || p.displayName || "",
      // 选人/加载阶段只有数字技能 id, 由 game-cd.js 的 SPELL_ID_CN 翻成名字
      spellIds: [p.spell1Id || p.summoner1Id || 0, p.spell2Id || p.summoner2Id || 0],
      challengeId: p.challengeId ?? 0
    }));
  }
  if (phase !== 'ChampSelect') players = applyLoadingTeamFallback(players);
  return players;
}

// 把 resolveNames 解析好的名字回填到 data 本身。
//
// 名字解析结果此前只落进 nameCache, data 项的 name 一直是空的: 十人卡有
// `p.name || nameCache[p.puuid]` 兜底所以看着正常, 但车队/侦察这类直接读 p.name
// 的模块拿到的就是空字符串, 页面上表现为"未知"。与其让每个模块各抄一遍兜底,
// 不如在数据层回填一次 —— 下游拿到的 data 自带名字。
function backfillLiveNames(players) {
  if (!Array.isArray(players)) return 0;
  let n = 0;
  for (const p of players) {
    if (!p || !p.puuid) continue;
    const cached = nameCache[p.puuid];
    if (!cached) continue;
    const broken = !p.name || (typeof hasBrokenText === 'function' && hasBrokenText(p.name));
    if (broken) { p.name = cached; n++; }
  }
  return n;
}

// 作战计划条渲染到页头槽位; 没有阵容 (加载中/出错/不在对局) 时清空, 不留上一局的残留。
// 轮询每 4/12s 重入一次, 计划条内容通常不变 —— 无条件 innerHTML 会造成肉眼可见的闪烁,
// 所以内容相同时直接跳过写入。
let _liveHeadPanelHtml = '';
function setLiveHeadPanel(html) {
  const slot = document.getElementById('liveHeadSlot');
  if (!slot) return;
  const next = html || '';
  if (next === _liveHeadPanelHtml) return;
  _liveHeadPanelHtml = next;
  slot.innerHTML = next;
}

async function renderLiveFromGameflow(body, err, requestedPhase) {
  const renderToken = ++liveRenderToken;
  // 注意: 这里不再无条件清空页头计划条。轮询每 4/12s 重入一次, 先清空再等几百毫秒
  // 网络请求后重建, 计划条就会周期性消失又出现 —— 是"页面一直闪烁"的一半来源。
  // 清空点收敛到: 查不到对局数据 (下方 error 分支) 和 离开对局 (updateLivePage)。
  ensureChampMap();

  // 方式1: gameflow session (选人阶段有完整 puuid)
  const session = await lolAPI.lcuRequest("GET", "/lol-gameflow/v1/session");
  if (renderToken !== liveRenderToken) return;
  const queueId = session?.gameData?.queue?.id || session?.gameData?.queueId || 0;
  const queueMode = session?.gameData?.queue?.gameMode || session?.map?.gameMode || '';
  window.updateAutomationModeContext?.(queueId, queueMode);
  window._poroLiveModeContext = {
    queueId: Number(queueId) || 0,
    gameMode: String(queueMode || ''),
    // 地图号用于「队列号不认识时」的模式兜底 (12 = 嚎哭深渊, 11 = 召唤师峡谷)
    mapId: Number(session?.map?.id) || 0,
    label: QUEUE_NAMES?.[queueId] || MODE_NAMES?.[queueMode] || queueMode || '当前模式'
  };
  liveBalanceMode = isBalanceMode(session?.gameData?.queue?.id, session?.gameData?.queue?.gameMode || session?.map?.gameMode);
  if (liveBalanceMode) loadAramBalance().catch(() => {});
  liveTierMode = tierModeFor(session?.gameData?.queue?.id, session?.gameData?.queue?.gameMode || session?.map?.gameMode);
  liveModeFamily = (typeof window !== "undefined" && window.PoroHabits)
    ? window.PoroHabits.modeFamilyOf(session?.gameData?.queue?.gameMode || session?.map?.gameMode, session?.gameData?.queue?.id)
    : "other";
  // 峡谷排位/匹配: 没有专属模式榜, 用英雄库页那份 KR 排位强度。只认 rift 家族,
  // arena(斗魂) 没有对应榜单, 不能套峡谷 T 级误导。
  liveRankedTier = !liveTierMode && liveModeFamily === 'rift';
  if (liveTierMode) {
    // 强度榜加载完(首次或过期刷新)后重绘一次, 补上角标; 已加载时 loadModeTiers 直接命中缓存, 不会循环触发
    const tierMode = liveTierMode, had = modeTiers[tierMode]?.loadedAt || 0;
    loadModeTiers(tierMode).then(t => {
      if (t && t.loadedAt !== had && liveTierMode === tierMode && window._gameflowPhase) updateLivePage(window._gameflowPhase);
    }).catch(() => {});
  } else if (liveRankedTier) {
    // 同上: 排位榜首次加载完重绘一次, 把 T 级补到已画好的玩家卡上 (缓存命中时不触发)
    const had = rankedTiers.loadedAt || 0;
    loadRankedTiers().then(t => {
      if (t && t.loadedAt !== had && liveRankedTier && window._gameflowPhase) updateLivePage(window._gameflowPhase);
    }).catch(() => {});
  }
  let parts = ((session ?? {}).gameData && (session ?? {}).gameData.participants) || [];
  // 海斗(ARAM)/部分模式用 playerChampionSelections 而非 participants — 结构相同 (puuid+championId+name)
  if (!parts.length) {
    const pcs = session?.gameData?.playerChampionSelections;
    if (Array.isArray(pcs)) parts = pcs;
  }
  const phase = requestedPhase || session?.phase || '';
  livePhase = phase;
  // 缓存键: 每局对局唯一标识 (gameId), 兜底用 phase+玩家数 — 避免跨局复用旧骨架
  let key = session?.gameData?.gameId ? String(session.gameData.gameId) : (phase + ':' + parts.length);
  // 遭遇计数用 key: gameId 优先, 兜底只用 puuid 集合 (不含 name, 避免名字解析进度影响)
  _currentGameKey = session?.gameData?.gameId
    ? 'g:' + session.gameData.gameId
    : 'p:' + parts.map(p => p.puuid).filter(Boolean).sort().join(',').slice(0, 200);

  // 选人阶段缓存玩家数据 (加载页面/游戏开始时复用)
  if (phase === 'ChampSelect') {
    // champ-select 事件是当前选人房间的权威数据，优先于可能仍指向上一局的 gameflow session。
    parts = champSelectParticipants || [];
  } else if (parts.length) {
    champSelectParticipants = parts;
  } else if (phase !== 'ChampSelect' && champSelectParticipants) {
    // 加载页面/游戏开始: 复用选人阶段数据
    parts = champSelectParticipants;
  }

  // 取数见前面的 fetchLivePlayers()
  const livePlayers = await fetchLivePlayers(phase, parts);
  if (renderToken !== liveRenderToken) return;

  if (!parts.length && !livePlayers) {
    if (renderToken !== liveRenderToken) return;
    setLiveHeadPanel('');
    invalidateLivePageCache();
    delete body.dataset.liveKey;   // 1.5.146: 骨架 key 守卫的失效点, 换局必须重画
    // 1.7.32: 客户端开着但并没有真正对局时, LCU 可能把阶段报成 ChampSelect/GameStart
    // (上一局残留 / 房间已退出但 phase 未刷新), 这时取不到阵容。旧行为直接卡在错误提示,
    // 与「不在游戏中也展示自己卡片」的约定冲突。改为回退到与真实对局共用 DOM 的自卡,
    // 只有连空闲卡都渲染失败才保留错误提示。
    let shown = false;
    try { shown = await renderIdleSelfCard(body); } catch (e) {}
    if (!shown) body.innerHTML = `<div class="msg-error">${err || '未获取到对局玩家数据'}</div>`;
    return;
  }

  // 组装见前面的 buildLivePlayers()
  const players = buildLivePlayers(livePlayers, parts, phase);
  // 缓存键同时包含当前阵容；即使 gameflow 暂时沿用旧 gameId，也不会命中上一局数据。
  const rosterKey = players.map(p => `${p.puuid || p.name || '?'}@${p.championId || 0}`).sort().join('|');
  key = `${session?.gameData?.gameId || phase}:${rosterKey}`;
  window.poroSession?.setGame(session?.gameData?.gameId || '', rosterKey);
  const sessionToken = window.poroSession?.token();
  const staleSession = () => renderToken !== liveRenderToken || (sessionToken && !window.poroSession?.isCurrent(sessionToken));
  // 遭遇统计键不能包含英雄或名字：英雄锁定、姓名补全、阶段切换都会刷新 rosterKey，
  // 若用它计数，同一局会被误算多次。gameId 缺失时仅退到稳定的 puuid 集合。
  const encounterRoster = players.map(p => p.puuid).filter(Boolean).sort().join(',');
  _currentGameKey = session?.gameData?.gameId
    ? `g:${session.gameData.gameId}`
    : `p:${encounterRoster.slice(0, 240)}`;
  // 诊断: 数据源路径 + 各边人数
  const blueN = players.filter(p => p.team === 100 || p.team === '100').length;
  const redN = players.filter(p => p.team === 200 || p.team === '200').length;
  const unknownN = players.length - blueN - redN;
  logDebug(`[livePage] path=${livePlayers ? 'live('+livePlayers.length+')' : 'session('+parts.length+')'} players=${players.length} blue=${blueN} red=${redN} unknown=${unknownN} phase=${phase}`);

  // 训练模式/自定义局: LCU 只返回自己 1 人 (isCustomGame:true), 是平台限制而非 bug
  const onlySelf = players.length <= 1;
  // 训练模式只有自己时默认放蓝方 (1.5.148 起顶部提示条已移除)
  if (onlySelf && players.length === 1) players[0].team = 100;
  // premade detection based on challengeId, covering all 10 players
  let premadeGroups = null;
  if (phase === "ChampSelect" || phase === "InProgress" || phase === "GameStart") {
    try {
      const lobbyMembers = await lolAPI.lcuRequest("GET", "/lol-lobby/v2/lobby/members");
      const groupMap = {};
      for (const p of parts) {
        if (!p.puuid) continue;
        const cid = p.challengeId ?? 0;
        if (!groupMap[cid]) groupMap[cid] = [];
        groupMap[cid].push(p.puuid);
      }
      if (lobbyMembers && Array.isArray(lobbyMembers)) {
        for (const m of lobbyMembers) {
          if (!m.puuid) continue;
          const cid = m.challengeId ?? 0;
          if (!groupMap[cid]) groupMap[cid] = [];
          if (!groupMap[cid].includes(m.puuid)) groupMap[cid].push(m.puuid);
        }
      }
      premadeGroups = {};
      let gid = 1;
      for (const [cid, puids] of Object.entries(groupMap)) {
        if (puids.length >= 2 && +cid !== 0) {
          for (const pu of puids) premadeGroups[pu] = gid;
          gid++;
        }
      }
    } catch (e) {}
  }

  // 缓存命中: 只要阵容 key 匹配就复用。data 的写入侧已保证只缓存 Live Client Data
  // 完整双方(≥5人)的结果, rosterKey 含 puuid+英雄防串局, 读侧无需再要求本轮
  // livePlayers 也完整 —— 否则国服 Live Client Data 时好时坏: 偶尔拿不到 ≥5 人的
  // 那一轮会跌进全量路径, 把已填好的战绩重绘成「加载中」骨架再异步补回,
  // 表现为整页闪一下、每张卡的战绩数量跳变 (1.5.144 修复的闪屏根因)。
  if (livePlayersCache.key === key && livePlayersCache.data) {
    // Reuse match history, never stale purchased items.
    for(const old of livePlayersCache.data){
      const now=players.find(p=>p.puuid&&p.puuid===old.puuid&&+p.championId===+old.championId);
      if(Array.isArray(now?.items))old.items=now.items;
      if (now) old.boardPosition = now.position || now.boardPosition || old.boardPosition;
    }
    // 定时刷新命中阵容缓存时也必须重建共同历史分组。旧实现只带 challengeId
    // 临时结果重绘，导致后台刚显示的“组1/组2”在下一轮刷新时立刻消失。
    const cachedProfiles = livePlayersCache.data.map(player => ({ teamGames: player.premadeTeamGames || [] }));
    const cachedInferred = inferPremadeGroups(livePlayersCache.data, cachedProfiles, 3);
    const cachedGroups = Object.keys(cachedInferred).length
      ? cachedInferred
      : (livePlayersCache.premadeGroups || premadeGroups);
    await renderLiveTeams(body, livePlayersCache.data, cachedGroups, renderToken);
    if (staleSession()) return;
    body.dataset.liveKey = key;   // 1.5.146: 与骨架路径同步维护, 保证守卫语义一致
    return;
  }

  // 先解析名字和段位 (快)
  await resolveNames(players.filter(p => p.puuid).map(p => p.puuid));
  // 解析结果只落在 nameCache 里, data 的名字字段仍是空的 —— 在这里回填一次,
  // 车队 / 侦察 / BP 这些直接读 p.name 的模块才不会显示"未知"。
  backfillLiveNames(players);
  await resolveRanks(players.filter(p => p.puuid).map(p => p.puuid));
  if (staleSession()) return;

  // 立即渲染基本阵容 (名字+英雄+段位), 不等 SGP
  const champOf = id => {
    const key = String(id);
    if (champNumMap && champNumMap[key]) return champNumMap[key];
    for (const k in allChampions) {
      if (allChampions[k].key === key) return { id: k, name: allChampions[k].name };
    }
    return null;
  };
  let selfPuuid = null;
  try { const st = await lolAPI.lcuStatus(); selfPuuid = st.summoner?.puuid; } catch(e) {}

  // 1.5.145 防御: 骨架渲染前把缓存里同 puuid 玩家的已填数据带回去。缓存命中条件是
  // 阵容 key 全等, 但 rosterKey 会在数据源切换 (Live Client Data ↔ session) 时漂移 ——
  // 漂移的那一轮走全量路径, 骨架若带空数据, 标签 (指标/组队/常用英雄全部派生自
  // recent) 会整排消失几秒再补回, 表现就是"卡片闪一下、标签没了又出现"。
  // 带上缓存数据后骨架渲染结果与当前 DOM 一致, renderLiveTeams 的 innerHTML 比对
  // 直接跳过重建, 标签永不无故消失。sgpLoad 照常跑, TTL 内命中缓存零请求。
  const cachedProfileByPuuid = livePlayersCache.data && Array.isArray(livePlayersCache.data)
    ? new Map(livePlayersCache.data.filter(p => p && p.puuid).map(p => [p.puuid, p]))
    : null;
  // 1.6.29: 打灵活组排的局里, 原来只取 RANKED_SOLO_5x5 —— 那些人单双排大多是空壳,
  // 整排段位就全空。改为按本局队列优先、另一个队列兜底。
  const liveQueueForRank = Number(window._poroLiveModeContext && window._poroLiveModeContext.queueId) || 0;
  const pickRankEntry = qm => {
    if (!qm) return null;
    if (typeof rankedEntryOf === 'function') {
      return rankedEntryOf(qm, liveQueueForRank === 440 ? 'RANKED_FLEX_SR' : '');
    }
    const solo = qm.RANKED_SOLO_5x5;
    if (solo && solo.tier) return solo;
    const flex = qm.RANKED_FLEX_SR;
    return flex && flex.tier ? flex : null;
  };
  const quickData = players.map(p => {
    const entry = pickRankEntry(rankCache[p.puuid]);
    const div = entry && entry.division && !['NA', ''].includes(entry.division) ? ' ' + entry.division : '';
    const rank = entry ? `${rankTierCN(entry.tier)}${div} ${entry.leaguePoints || 0}LP` : '';
    const c = p.puuid ? cachedProfileByPuuid?.get(p.puuid) : null;
    return {
      ...p,
      recent: c?.recent || [],
      recentSettled: !!c?.recentSettled, recentFailed: !!c?.recentFailed, recentIncomplete: !!c?.recentIncomplete,
      rank,
      tier: (entry && entry.tier) || '',
      flashPreference: c?.flashPreference ?? null,
      behaviorSamples: c?.behaviorSamples || [],
      premadeTeamGames: c?.premadeTeamGames || [],
      isBot: !p.puuid
    };
  });
  const fullData = [...quickData];

  // 1.5.146: 骨架只在「当前 DOM 还不是本局渲染结果」时画。轮询每 12s 重入一次,
  // 之前每轮都重画骨架 (标签数据为空) —— GameStart/加载页阶段 livePlayers=null,
  // 缓存写入侧要求 >=5 人导致缓存永远建立不起来, 1.5.144/145 的读侧修复在这条
  // 路径上没有数据可合并, 表现为标签每隔十几秒整排消失、等 SGP 全部返回才补回。
  // key 含 rosterKey: 玩家集合真变了 (加载页 2 人 → 对局 10 人) key 自然变, 会
  // 正常重绘; 没变就跳过骨架, 增量数据交给 updateLivePlayerRow (1.5.146 起连
  // 标签行也局部同步)。组队徽标变化由 sgpLoad.then 的全量渲染兜底 (带比对)。
  if (body.dataset.liveKey !== key || !body.querySelector('.lp-row')) {
    await renderLiveTeams(body, quickData, premadeGroups, renderToken);
    if (staleSession()) return;
    body.dataset.liveKey = key;
  }
  if (staleSession()) return;

  // 异步获取 SGP 数据, 逐人更新
  let platformId = "";
  try { platformId = await getPlatformId(); } catch (e) {}
  // 1.5.76: 记到玩家对象上 —— 详情浮窗要知道去哪台服务器拉这一局 (SGP 按 platformId 分片)
  if (platformId) for (const p of fullData) { if (!p.platformId) p.platformId = platformId; }

  // 立即缓存骨架数据, 让 updateLivePage 不阻塞 — SGP 拉取改为后台并发填充, 渲染时已有 recent 的玩家立刻显示
  // 只缓存 Live Client Data 完整双方(≥5人), 防止 session-only 数据污染缓存
  if (livePlayers && livePlayers.length >= 5) {
    livePlayersCache.key = key;
    livePlayersCache.data = fullData;
    livePlayersCache.premadeGroups = premadeGroups;
  }

  const sgpLoad = mapWithConcurrency(fullData, 4, async (p, idx) => {
    const settleEmpty = () => {
      p.recent = [];
      p.recentFailed = true;
      p.recentSettled = true;
      if (!staleSession()) updateLivePlayerRow(p, idx);
    };
    if (p.isBot || !platformId || !p.puuid) { settleEmpty(); return; }
    // 带 # 的一定是 Riot ID 而不是 puuid (Live Client Data 只给 Riot ID)。
    // 先把身份修正好, 否则后面全部按错误的 puuid 查询, 敌方的画像永远是空的。
    if (p.puuid.indexOf('#') >= 0) {
      const real = await resolvePuuidFromRiotId(p.puuid);
      if (!real) { settleEmpty(); return; }
      p.puuid = real;
    }
    // 走 10 分钟 TTL 缓存 + 30 场拉取; 命中缓存时是同步返回, 几乎无延迟
    try {
      let profile = await recentProfileFor(platformId, p.puuid, 30);
      const rememberedPlatform = typeof getRememberedPlayerPlatform === 'function' ? getRememberedPlayerPlatform(p.puuid) : '';
      if (isTencentPlatform(platformId) && !profile.recent.length && rememberedPlatform && rememberedPlatform !== platformId) {
        try {
          const fallback = await sgpProfileFor(rememberedPlatform, p.puuid, 30);
          if (fallback.recent.length) profile = fallback;
        } catch (e) { /* 异区查询失败不能抹掉已确认的空记录。 */ }
      }
      p.recent = profile.recent;
      p.recentFailed = !!profile.recentFailed;
      p.recentIncomplete = !!profile.recentIncomplete;
      p.recentSettled = true;  // 本行已处理完 (有战绩或确实没有), 全量重绘不应再显示「加载中...」
      // 与近期摘要一起留在阵容缓存中；即使本轮渲染令牌被下一次轮询取代，
      // 下一帧也能从已完成的共同历史继续推断，不必等十个人重新请求完。
      p.premadeTeamGames = Array.isArray(profile.teamGames) ? profile.teamGames : [];
      p.flashPreference = profile.flashPreference || null;
      p.behaviorSamples = Array.isArray(profile.behaviorSamples) ? profile.behaviorSamples : [];
      if (!staleSession()) updateLivePlayerRow(p, idx);  // 旧对局/旧账号的异步结果不得污染新阵容
      return profile;
    } catch (e) { settleEmpty(); return null; }
  });
  // 后台执行, 不阻塞骨架；战绩分批填充，全部到齐后按共同历史推断开黑组并刷新徽标。
  sgpLoad.then(async profiles => {
    const inferred = inferPremadeGroups(fullData, profiles.filter(Boolean), 3);
    const finalGroups = Object.keys(inferred).length ? inferred : premadeGroups;
    if (livePlayersCache.key === key) livePlayersCache.premadeGroups = finalGroups;
    if (staleSession()) return;
    await renderLiveTeams(body, fullData, finalGroups, renderToken);
    if (!staleSession()) await announceInferredPremades(fullData, inferred);
  }).catch(() => {});
}

// 英雄名 (给"最该盯的人"/简报用): champOfLive 已带 name, 这里只做空值兜底
function champNameOf(id) {
  try {
    const c = typeof champOfLive === 'function' ? champOfLive(id) : null;
    return c && c.name ? c.name : '';
  } catch (e) { return ''; }
}

function champOfLive(id) {
  const key = String(id);
  if (champNumMap && champNumMap[key]) return champNumMap[key];
  for (const k in allChampions) {
    if (allChampions[k].key === key) return { id: k, name: allChampions[k].name };
  }
  return null;
}

function champDataOfLive(id) {
  const key = String(id || '');
  for (const name in allChampions) if (String(allChampions[name]?.key) === key) return allChampions[name];
  return null;
}

function liveTeamComposition(list) {
  const tags = { Tank: 0, Fighter: 0, Mage: 0, Assassin: 0, Marksman: 0, Support: 0 };
  for (const player of list) for (const tag of (champDataOfLive(player.championId)?.tags || [])) if (tag in tags) tags[tag]++;
  const matches = list.reduce((sum, p) => sum + (p.recent?.length || 0), 0);
  const wins = list.reduce((sum, p) => sum + (p.recent || []).filter(r => r.win === true || r.win === 'Win').length, 0);
  const strengths = [];
  const weaknesses = [];
  const frontline = tags.Tank + tags.Fighter;
  if (frontline >= 3) strengths.push('前排充足');
  if (tags.Mage >= 2) strengths.push('魔法输出充足');
  if (tags.Marksman + tags.Assassin >= 2) strengths.push('物理收割能力强');
  if (tags.Support >= 2) strengths.push('保护与续航较强');
  if (!frontline) weaknesses.push('缺少前排');
  else if (frontline === 1) weaknesses.push('前排偏薄');
  if (!tags.Mage) weaknesses.push('魔法伤害不足');
  if (!tags.Marksman && !tags.Assassin) weaknesses.push('持续物理输出不足');
  if (!tags.Support) weaknesses.push('保护能力偏弱');
  const recentRate = matches ? wins / matches : 0.5;
  const balance = Math.min(1, frontline / 2) + Math.min(1, tags.Mage) + Math.min(1, tags.Marksman + tags.Assassin) + Math.min(1, tags.Support);
  const readiness = Math.round(50 + (recentRate - 0.5) * 32 + (balance - 2.6) * 3);
  return { tags, frontline, matches, wins, recentRate, readiness: Math.max(35, Math.min(65, readiness)), strengths, weaknesses };
}

function liveThreatProfile(list) {
  const profile = { physical: 0, magic: 0, dive: 0, control: 0, sustain: 0, tanks: 0 };
  const sustainIds = new Set([16, 37, 40, 44, 117, 147, 201, 267, 350, 497, 526]);
  for (const player of list || []) {
    const data = champDataOfLive(player.championId) || {};
    const tags = data.tags || [];
    if (tags.includes('Marksman') || tags.includes('Assassin')) profile.physical += 2;
    if (tags.includes('Fighter')) profile.physical += 1;
    if (tags.includes('Mage')) profile.magic += 2;
    if (tags.includes('Support')) profile.magic += 1;
    if (tags.includes('Assassin') || tags.includes('Fighter')) profile.dive += 1;
    if (tags.includes('Tank') || tags.includes('Support') || tags.includes('Mage')) profile.control += 1;
    if (tags.includes('Tank')) profile.tanks += 1;
    if (tags.includes('Support') || sustainIds.has(Number(player.championId))) profile.sustain += 1;
  }
  return profile;
}

function liveContextAdvice(self, ownComp, enemyComp, enemyTeam) {
  if (!self) return { items: [], alternatives: [], runes: [], reasons: [], role: '未知位置', mode: window._poroLiveModeContext?.label || '当前模式' };
  const ownTags = champDataOfLive(self.championId)?.tags || [];
  const threat = liveThreatProfile(enemyTeam);
  const advice = [], alternatives = [], runes = [], reasons = [];
  const isMage = ownTags.includes('Mage'), isMarksman = ownTags.includes('Marksman'), isTank = ownTags.includes('Tank');
  if (threat.magic >= threat.physical + 2) {
    advice.push(isMage ? '女妖面纱' : isMarksman ? '玛莫提乌斯之噬' : '自然之力');
    alternatives.push(isTank ? '振奋盔甲' : '水银饰带');
    reasons.push('敌方魔法威胁明显更高');
    runes.push('抗性碎片优先魔抗');
  } else if (threat.physical >= threat.magic + 2) {
    advice.push(isMarksman ? '守护天使' : isMage ? '中娅沙漏' : '兰顿之兆');
    alternatives.push(isTank ? '冰霜之心' : '铁板靴');
    reasons.push('敌方物理与普攻威胁偏高');
    runes.push('抗性碎片优先护甲');
  }
  if (threat.control >= 3) {
    alternatives.push(isTank ? '水银之靴' : '水银饰带');
    runes.push('韧性 / 坚定优先');
    reasons.push('敌方控制链较长');
  }
  if (threat.dive >= 3) {
    alternatives.push(isMage ? '中娅沙漏' : isMarksman ? '守护天使' : '斯特拉克的挑战护手');
    runes.push('保命小符文优先于纯输出');
    reasons.push('敌方突进点较多');
  }
  if (threat.tanks >= 2 || enemyComp.frontline >= 3) {
    advice.push(isMage ? '虚空之杖' : isMarksman ? '多米尼克领主的致意' : '黑色切割者');
    reasons.push('敌方前排厚，需要提前准备穿透');
  }
  if (threat.sustain >= 2) {
    advice.push(isMage ? '莫雷洛秘典' : isTank ? '荆棘之甲' : '凡性的提醒');
    reasons.push('敌方回复与保护较多');
  }
  if (ownComp.frontline <= 1 && (isTank || ownTags.includes('Fighter'))) {
    alternatives.unshift('优先成型一件生存装');
    reasons.push('己方前排不足，你需要承担更多承伤');
  }
  const queueId = Number(window._poroLiveModeContext?.queueId) || 0;
  if ([450, 2400].includes(queueId)) {
    runes.push('大乱斗优先持续作战与续航');
    reasons.push('当前为单线团战模式，成装速度与持续作战权重更高');
  } else if (String(self.position || '').toUpperCase() === 'JUNGLE') {
    runes.push('打野优先第一轮资源节奏与移速');
    reasons.push('当前位置为打野，需要兼顾第一轮资源与支援效率');
  }
  const ownedNames = new Set((self.items || []).map(id => allItems?.[String(id)]?.name).filter(Boolean));
  return {
    items: [...new Set(advice)].filter(name => !ownedNames.has(name)).slice(0, 3),
    alternatives: [...new Set(alternatives)].filter(name => !ownedNames.has(name)).slice(0, 3),
    runes: [...new Set(runes)].slice(0, 3),
    reasons: [...new Set(reasons)].slice(0, 4),
    role: String(self.position || '未知位置').toUpperCase(),
    mode: window._poroLiveModeContext?.label || '当前模式'
  };
}

// 用出装引擎按双方阵容生成三套方案; 引擎未就绪时返回 null, 由 liveContextAdvice 兜底
function liveBuildPlans(self, ownSide, enemySide) {
  if (!self || typeof poroBuildEngine === 'undefined' || !poroBuildEngine.itemDatabase) return null;
  const myId = Number(self.championId);
  if (!Number.isFinite(myId) || myId <= 0) return null;
  try {
    const toList = list => (Array.isArray(list) ? list : [])
      .map(p => ({ championId: Number(p && p.championId) }))
      .filter(p => p.championId > 0);
    const result = poroBuildEngine.recommend(myId, toList(ownSide), toList(enemySide));
    return result && result.builds ? result : null;
  } catch (e) {
    console.warn('[Live] 出装推荐生成失败:', e && e.message);
    return null;
  }
}

// 三套出装并排展示: 图标 + 总价 + 装备名, 主推那套加高亮边框
// 数据来源有两套: OP.GG 真实对局 (plans.real) 和本地按阵容推算 (兜底)。
// 前者用 labels 覆盖「激进/平衡/保守」, 因为真实数据的排序是选取率, 不是风格。
const LIVE_OPGG_POS_CN = { top: '上单', jungle: '打野', mid: '中单', adc: '下路', support: '辅助' };

function renderLiveBuildPlans(plans, opts) {
  const ver = typeof version !== 'undefined' ? version : '';
  const order = [['aggressive', '激进'], ['balanced', '平衡'], ['defensive', '保守']];
  const labels = plans.labels || {};
  const activeKey = plans.activeKey || 'balanced';
  const cards = order.map(([key, fallback]) => {
    const build = plans.builds[key];
    if (!build || !build.items.length) return '';
    const label = labels[key] || fallback;
    const icons = build.items.map(it =>
      `<img src="https://ddragon.leagueoflegends.com/cdn/${ver}/img/item/${it.id}.png" title="${escapeHtml(it.name)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`
    ).join('');
    return `<div class="ld-build${key === activeKey ? ' active' : ''}">
      <div class="ld-build-title"><b>${escapeHtml(label)}</b><span>${build.totalCost}g</span></div>
      <div class="ld-build-items">${icons}</div>
      <p>${escapeHtml(build.items.map(it => it.name).join(' · '))}</p>
    </div>`;
  }).join('');
  if (!cards) return '';
  // 浮窗标题已经写了「推荐出装 · 英雄 · 定位」, 卡组自己的头再重复一遍就成了两行标题。
  const head = opts && opts.hideHead ? '' :
    `<div class="ld-builds-head"><b>推荐出装</b><span>${escapeHtml(plans.champion || '')} · ${escapeHtml(liveRoleCn(plans.role))} · ${plans.real ? 'OP.GG 真实数据' : '按敌方阵容生成'}</span></div>`;

  // 来源与备注: 真实数据要标明出处和分路, 本地推算要标明"这是推的", 不能让用户以为一样可靠
  const notes = (plans.notes || []).filter(Boolean);
  const srcText = plans.custom ? '我的玩法 · 本机根据所选路线和本局阵容推算' : plans.real
    ? `数据来源：OP.GG ${plans.version || ''}${LIVE_OPGG_POS_CN[plans.position] ? ' · ' + LIVE_OPGG_POS_CN[plans.position] : ''} · 按真实对局选取率排序`
    : 'OP.GG 数据未取到，以下按敌方阵容本地推算';
  const foot = `<p class="ld-builds-src${plans.real ? '' : ' local'}">${escapeHtml(srcText)}</p>`
    + (notes.length ? `<p class="ld-builds-note">${escapeHtml(notes.join('　｜　'))}</p>` : '');

  const hints = Array.isArray(plans.counterHints) ? plans.counterHints : [];
  const hintsHtml = hints.length
    ? `<div class="ld-build-threats">${hints.map(h => `<span class="ld-threat-pill ${escapeHtml(h.level || 'info')}">${escapeHtml(h.text)}</span>`).join('')}</div>`
    : '';

  return `<div class="ld-builds">
    ${head}
    ${hintsHtml}
    <div class="ld-builds-grid">${cards}</div>
    ${foot}
  </div>`;
}

// ===== 1.5.122: 出装浮窗 =====
// 三套出装曾经塞在页头那个「本局作战计划」浮层里。那个浮层贴在页头, 展开是绝对定位,
// 高度只有 225px (见 extras.css), 出装卡永远在滚动区外面 —— 表现为"打开也看不到"。
// 往页面主体里铺又会从两列战绩里抢高度 (两列 .lp-recent 本来就是靠压缩才挤进一屏的)。
// 这里改成独立浮窗: fixed 定位 + 遮罩, 完全不参与文档流, 战绩区高度分毫不动。
//
// 1.5.121 上线后出现"点按钮没反应"。排查结论: 代码本身能跑, 但这个函数有静默失败分支
// (拿不到上下文就直接 return), 用户看到的就是"什么都没发生"。所以这里改成:
//   1) 先把浮窗显示出来, 再填内容 —— 任何一步失败都留下可见反馈;
//   2) 入口改用事件委托, 不依赖内联 onclick;
//   3) 上下文支持三级回退, 不再只认 _poroLiveSnapshot。
const LIVE_ROLE_CN = { tank: '坦克', fighter: '战士', assassin: '刺客', mage: '法师', marksman: '射手', support: '辅助' };
function liveRoleCn(role) { return LIVE_ROLE_CN[role] || ''; }

let liveBuildPopEl = null, liveBuildBackdropEl = null;
// 打开浮窗的那一次点击, 会在遮罩插入之后继续派发 (Electron 下同一次按下/抬起可能产生两次
// click), 第二次就落在刚盖满全屏的遮罩上 -> 立刻被当成"点空白处"关掉。
// 表现正是"点了按钮毫无反应"(浮窗闪一下就没了)。这里给一个很短的免疫期。
let _lbpOpenedAt = 0;
const LBP_OPEN_GUARD = 350;

function ensureLiveBuildPop() {
  if (liveBuildPopEl && document.body.contains(liveBuildPopEl)) return liveBuildPopEl;
  const bd = document.createElement('div');
  bd.className = 'lbp-backdrop';
  bd.hidden = true;
  bd.addEventListener('click', () => {
    if (Date.now() - _lbpOpenedAt < LBP_OPEN_GUARD) return;
    closeLiveBuildPop();
  });
  document.body.appendChild(bd);
  liveBuildBackdropEl = bd;

  const el = document.createElement('div');
  el.id = 'liveBuildPop';
  el.className = 'lmp lbp';
  el.hidden = true;
  el.innerHTML = '<div class="lmp-head">'
    + '<span class="lmp-title">推荐出装</span>'
    + '<span class="lmp-hint">Esc 或点空白处关闭</span>'
    + '<button type="button" class="lmp-close" title="关闭">×</button>'
    + '</div><div class="lmp-body lbp-body"></div>';
  el.querySelector('.lmp-close').addEventListener('click', closeLiveBuildPop);
  document.body.appendChild(el);
  liveBuildPopEl = el;
  return el;
}

// 诊断日志: 只有 [RENDERER] 前缀会被转到 crash.log, debugLog 会补这个前缀
function lbpLog(msg) {
  try { if (window.lolAPI && lolAPI.debugLog) lolAPI.debugLog('[BUILD POP] ' + msg); } catch (e) {}
  try { logDebug('[BUILD POP]', msg); } catch (e) {}
}

// 本局上下文: 三级回退。_poroLiveSnapshot 在数据不全时整个为 null,
// _poroLiveCtx 在 renderLiveTeams 里无条件落地, 最后兜到玩家缓存。
function liveBuildContext() {
  const c = window._poroLiveCtx;
  if (c && Array.isArray(c.data) && c.data.length) return c;
  const s = window._poroLiveSnapshot;
  if (s && Array.isArray(s.data) && s.data.length) return s;
  try {
    if (typeof livePlayersCache !== 'undefined' && livePlayersCache
      && Array.isArray(livePlayersCache.data) && livePlayersCache.data.length) {
      return { data: livePlayersCache.data, selfPuuid: window._myPuuid || null };
    }
  } catch (e) {}
  return null;
}

// ===== 真实出装数据 (OP.GG) =====
// 为什么必须走这里: 本地引擎按「角色 + 伤害类型」组装备池, 分不清剑魔和剑姬 ——
// 两者 Data Dragon tags 都是 Fighter, 但真实对局里剑魔是星蚀/朔极之矛/死亡之舞,
// 剑姬才是破败/三相。这类差别只能来自统计数据, 规则写得再细也是猜。
// OP.GG 已在选人阶段用于写符文和装备方案 (见 opgg-loadout.js), 这里复用同一个 IPC。
const LBP_OPGG_TIMEOUT = 6000;

function lbpWithTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('请求超时')), ms);
    Promise.resolve(promise).then(
      v => { clearTimeout(timer); resolve(v); },
      e => { clearTimeout(timer); reject(e); }
    );
  });
}

// 分路解析: 实战数据里 position 经常是 'NONE' —— 训练模式 (PRACTICETOOL)、自定义、
// 以及部分加载阶段的 allPlayers 都不带分路。排位接口必须带分路, 之前遇到这种情况
// 直接放弃真实数据退回本地推算, 等于剑魔又被按战士池算一遍。
// 这里补一层: 用 OP.GG 该英雄各分路的选取率 (role_rate) 挑最高的一条。
// 数据来自已有的 lolAPI.getOpgg() (主进程缓存 10 分钟), 不是猜。
let _lbpPositionCache = null;      // championId -> position key
let _lbpPositionFetching = null;   // 并发去重: 连点两次只发一次请求

async function lbpPositionFromRanking(champId) {
  if (_lbpPositionCache) return _lbpPositionCache[champId] || null;
  if (!_lbpPositionFetching) {
    _lbpPositionFetching = (async () => {
      const map = {};
      try {
        if (!window.lolAPI || typeof lolAPI.getOpgg !== 'function') return map;
        const r = await lbpWithTimeout(lolAPI.getOpgg(), LBP_OPGG_TIMEOUT * 2);
        for (const c of ((r && r.data) || [])) {
          let best = null;
          for (const p of (c.positions || [])) {
            const key = OPGG_POSITION_ALIASES[String((p && p.name) || '').toUpperCase()];
            const rate = Number(p && p.stats && p.stats.role_rate) || 0;
            if (key && (!best || rate > best.rate)) best = { key, rate };
          }
          if (best) map[c.id] = best.key;
        }
        lbpLog('pos ranking loaded=' + Object.keys(map).length);
      } catch (e) {
        lbpLog('pos ranking fail ' + (e && e.message));
      } finally {
        _lbpPositionFetching = null;
      }
      _lbpPositionCache = map;
      return map;
    })();
  }
  const map = await _lbpPositionFetching;
  return map[champId] || null;
}

// 拿不到就返回 null, 由本地推算兜底。失败原因写进 lbpLog, 便于从 crash.log 定位。
async function liveRealBuildPlans(self) {
  try {
    // 合规模式关闭一切 OP.GG 相关能力, 出装也要跟着停, 不能绕过
    if (typeof complianceOn !== 'undefined' && complianceOn) { lbpLog('opgg skip=compliance'); return null; }
    if (!window.lolAPI || typeof lolAPI.getOpggBuild !== 'function') { lbpLog('opgg skip=noIpc'); return null; }
    const champId = Number(self && self.championId);
    if (!champId) return null;
    if (typeof poroBuildEngine === 'undefined' || !poroBuildEngine.recommendFromReal) return null;

    const mc = window._poroLiveModeContext || {};
    let mode = typeof opggModeForQueue === 'function' ? opggModeForQueue(mc.queueId, mc.gameMode) : null;
    if (!mode) {
      // 国服有些队列号 (例如 3140) 既不在映射表里, gameMode 也认不出来。
      // 之前这里直接返回 null, 结果就是这些队列永远只能看到本地推算。
      // 按地图兜底: 12 = 嚎哭深渊(乱斗系), 11 = 召唤师峡谷(用 ranked 数据, 覆盖匹配/自定义)。
      const mapId = Number(mc.mapId) || 0;
      if (mapId === 12) mode = 'aram';
      else if (mapId === 11) mode = 'ranked';
    }
    if (!mode) { lbpLog('opgg skip=mode queue=' + (mc.queueId || 0) + ' gm=' + (mc.gameMode || '') + ' map=' + (mc.mapId || 0)); return null; }

    // 非排位系 (大乱斗/无限火力) 主进程一律按 position='none' 取, 不需要分路
    let position = mode === 'ranked'
      ? (typeof opggPositionFor === 'function' ? opggPositionFor(self.position, champId) : null)
      : 'none';
    if (!position && mode === 'ranked') {
      // 训练模式/自定义的 position 是 'NONE', 拿不到分路。按 OP.GG 榜单里
      // 该英雄选取率最高的分路取, 而不是直接退回本地推算。
      position = await lbpPositionFromRanking(champId);
      if (position) lbpLog('pos fallback=' + position + ' raw=' + (self.position || '空'));
    }
    if (!position) { lbpLog('opgg skip=position pos=' + (self.position || '空') + ' mode=' + mode); return null; }

    const raw = await lbpWithTimeout(lolAPI.getOpggBuild(mode, champId, position), LBP_OPGG_TIMEOUT);
    if (!raw || raw.__error || !Array.isArray(raw.itemBlocks) || !raw.itemBlocks.length) {
      lbpLog('opgg empty mode=' + mode + ' pos=' + position + ' err=' + ((raw && raw.__error) || 'none'));
      return null;
    }
    // 主进程的 getBuild 会带上 mode/position, 但缓存命中或字段缺失时可能没有, 这里补齐
    raw.mode = raw.mode || mode;
    raw.position = raw.position || position;
    const plans = poroBuildEngine.recommendFromReal(raw, {
      champion: poroBuildEngine._championName(champId),
      role: poroBuildEngine._getRole(champId),
      damageType: poroBuildEngine._getDamageType(champId),
    });
    if (!plans) { lbpLog('opgg parse=null blocks=' + raw.itemBlocks.length); return null; }
    lbpLog('opgg ok mode=' + mode + ' pos=' + position + ' blocks=' + raw.itemBlocks.length);
    return plans;
  } catch (e) {
    lbpLog('opgg FAIL ' + (e && e.message));
    return null;
  }
}

async function openLiveBuildPop() {
  const el = ensureLiveBuildPop();
  const body = el.querySelector('.lbp-body');
  const title = el.querySelector('.lmp-title');
  // 先显示再填内容: 后续任何异常都不会变成"点了没反应"
  el.hidden = false;
  if (liveBuildBackdropEl) liveBuildBackdropEl.hidden = false;
  el.classList.add('lmp-open');
  _lbpOpenedAt = Date.now();
  try {
    const ctx = liveBuildContext();
    const self = ctx && ctx.selfPuuid ? ctx.data.find(p => p.puuid === ctx.selfPuuid) : null;
    lbpLog('open ctx=' + (ctx ? 'ok/' + ctx.data.length : 'NULL')
      + ' self=' + (self ? (self.championId || 'noChamp') : 'none')
      + ' engine=' + (typeof poroBuildEngine !== 'undefined' && poroBuildEngine && poroBuildEngine.itemDatabase ? 'ready' : 'notReady'));
    if (!self || !Number(self.championId)) {
      title.textContent = '推荐出装';
      body.innerHTML = '<p class="lbp-empty">还没识别到你本局的英雄。等阵容数据到位后再点一次。</p>';
      return;
    }
    title.textContent = '推荐出装 · ' + (typeof poroBuildEngine !== 'undefined'
      ? (poroBuildEngine._championName(Number(self.championId)) || '') : '');

    // 先给"正在读取", 再等真实数据。不先渲染本地版, 是因为本地版可能就是错的
    // (上一版把破败塞给剑魔), 让用户看到一版错的再替换, 比等两秒更糟。
    body.innerHTML = '<p class="lbp-empty lbp-loading">正在读取本局真实出装（OP.GG）…</p>';

    const own = ctx.data.filter(p => p && Number(p.team) === Number(self.team));
    const enemy = ctx.data.filter(p => p && Number(p.team) !== Number(self.team));

    let plans = window.PoroRoutes?.preferred(self,own,enemy);
    if (!plans) {
      const remote = await liveRealBuildPlans(self);
      plans = window.PoroRoutes?.preferred(self,own,enemy) || remote;
    }
    if (el.hidden) return;   // 等待期间用户已经关掉了
    if (!plans) plans = liveBuildPlans(self, own, enemy);   // 兜底: 本地推算

    if (!plans) {
      title.textContent = '推荐出装';
      body.innerHTML = '<p class="lbp-empty">装备库还没加载完（Data Dragon 首次拉取需要几秒），稍后再点一次。</p>';
      lbpLog('plans=null own=' + own.length + ' enemy=' + enemy.length);
      return;
    }
    if (typeof poroBuildEngine !== 'undefined' && typeof poroBuildEngine.analyzeCounterHints === 'function') {
      plans.counterHints = poroBuildEngine.analyzeCounterHints(enemy, plans.role);
    }
    const roleCn = liveRoleCn(plans.role);
    title.textContent = '推荐出装 · ' + (plans.champion || '') + (roleCn ? ' · ' + roleCn : '');
    body.innerHTML = renderLiveBuildPlans(plans, { hideHead: true });
    lbpLog('ok champ=' + (plans.champion || '') + ' role=' + (plans.role || '') + ' src=' + (plans.real ? 'opgg' : 'local'));
  } catch (e) {
    lbpLog('ERROR ' + (e && e.message));
    title.textContent = '推荐出装';
    body.innerHTML = '<p class="lbp-empty">生成失败：' + escapeHtml((e && e.message) || '未知错误') + '</p>';
  }
}

function closeLiveBuildPop() {
  if (!liveBuildPopEl || liveBuildPopEl.hidden) return;
  liveBuildPopEl.hidden = true;
  liveBuildPopEl.classList.remove('lmp-open');
  if (liveBuildBackdropEl) liveBuildBackdropEl.hidden = true;
}

// 入口用事件委托, 不用内联 onclick: 页面主体每轮轮询都会整体重建 innerHTML,
// 内联属性只要被任一环节拦掉 (CSP / 属性清理 / 提前 return), 表现就是"点了完全没反应"。
// 委托挂在 document 上并在脚本加载时立即绑定, 不依赖浮窗是否已创建。
// 用 typeof 判断而不是直接调用: 有几个单元测试用 vm + 假 document 跑 live.js,
// 假对象没有 addEventListener, 直接调用会在加载期抛错把整个测试带崩。
if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
  document.addEventListener('click', e => {
    const btn = e.target && e.target.closest ? e.target.closest('#liveBuildBtn') : null;
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    // openLiveBuildPop 是 async (要等 OP.GG), 兜住 promise 免得失败时没有痕迹
    openLiveBuildPop().catch(err => lbpLog('open fail ' + (err && err.message)));
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && liveBuildPopEl && !liveBuildPopEl.hidden) closeLiveBuildPop();
  });
}

function buildLiveDecisionPanel(data, selfPuuid) {
  const blue = data.filter(p => p.team === 100 || p.team === '100');
  const red = data.filter(p => p.team === 200 || p.team === '200');
  if (!blue.length || !red.length) {
    window._poroCurrentDecision = '';
    return '';
  }
  const blueComp = liveTeamComposition(blue), redComp = liveTeamComposition(red);
  const total = Math.max(1, blueComp.readiness + redComp.readiness);
  const blueEdge = Math.round(blueComp.readiness / total * 100);
  const redEdge = 100 - blueEdge;
  const self = data.find(p => selfPuuid && p.puuid === selfPuuid) || data.find(p => p.name && window._myPuuid && p.puuid === window._myPuuid);
  const ownComp = self && (self.team === 200 || self.team === '200') ? redComp : blueComp;
  const enemyComp = ownComp === blueComp ? redComp : blueComp;
  const enemyTeam = ownComp === blueComp ? red : blue;
  const draft = window.PoroDraftCoach ? window.PoroDraftCoach.build(data, {
    selfTeam: self && +self.team === 200 ? 200 : 100,
    champOf: champOfLive,
    // 模式决定规则集: 海斗没有兵线/视野, 峡谷才讲分推和资源
    mode: (typeof liveModeFamily === 'string' ? liveModeFamily : '')
  }) : null;
  const contextAdvice = liveContextAdvice(self, ownComp, enemyComp, enemyTeam);
  const itemAdvice = contextAdvice.items;
  // 出装卡不再放在这个浮层里: 浮层高度有限, 塞进去要么被裁掉、要么顶开页面压缩战绩。
  // 现在由队伍标题栏的「推荐出装」按钮唤起独立浮窗 (openLiveBuildPop), 见下方实现。
  const phase = window._gameflowPhase || 'ChampSelect';
  const plan = phase === 'ChampSelect'
    ? (draft?.winCondition || '先确认阵容缺口，再围绕资源安排英雄选择。')
    : ownComp.frontline < enemyComp.frontline
    ? '避免正面先手，先消耗并保护后排，等敌方关键技能交出后反打。'
    : ownComp.tags.Mage + ownComp.tags.Marksman >= 3
      ? '围绕后排持续输出，前排只需限制突进，不必追击过深。'
      : '利用前排主动逼团，优先压缩敌方后排输出空间。';
  const teamCard = (name, comp, edge, cls) => `<div class="ld-team ${cls}">
    <div class="ld-team-title"><b>${name}</b><strong>${edge}</strong><span>综合态势</span></div>
    <div class="ld-tags"><i>前排 ${comp.frontline}</i><i>法系 ${comp.tags.Mage}</i><i>物理 ${comp.tags.Marksman + comp.tags.Assassin}</i><i>保护 ${comp.tags.Support}</i></div>
    <p><b>优势：</b>${escapeHtml(comp.strengths.join('、') || '阵容较均衡')}</p>
    <p><b>短板：</b>${escapeHtml(comp.weaknesses.join('、') || '暂无明显结构短板')}</p>
  </div>`;
  window._poroCurrentDecision = plan;
  const draftHtml = window.PoroDraftCoach ? window.PoroDraftCoach.render(draft) : '';
  window._poroLiveSnapshot = { data, selfPuuid, ownComp, enemyComp, phase };
  return `<details class="live-decision">
    <summary><b>本局作战计划</b><span class="ld-score blue">蓝 ${blueEdge}</span><span class="ld-score red">红 ${redEdge}</span><span class="ld-summary-plan">${escapeHtml(plan)}</span>${itemAdvice.length ? `<em>${escapeHtml(itemAdvice.join(' / '))}</em>` : ''}<i>展开</i></summary>
    <div class="ld-body">
      <div class="ld-head"><div><span>综合态势不是官方胜率，由阵容结构与玩家近期表现生成</span></div></div>
      ${draftHtml}
      <div class="ld-grid">${teamCard('蓝方', blueComp, blueEdge, 'blue')}${teamCard('红方', redComp, redEdge, 'red')}</div>
      <div class="ld-plan"><b>己方建议</b><span>${escapeHtml(plan)}</span>
        <div class="ld-context-grid">
          <section><small>${escapeHtml(contextAdvice.mode)} · ${escapeHtml(contextAdvice.role)}</small><strong>装备偏离</strong><p>${escapeHtml(itemAdvice.join(' / ') || '保持英雄常规核心装')}</p>${contextAdvice.alternatives.length ? `<em>备选：${escapeHtml(contextAdvice.alternatives.join(' / '))}</em>` : ''}</section>
          <section><small>按阵容调整</small><strong>符文方向</strong><p>${escapeHtml(contextAdvice.runes.join(' / ') || '保持熟悉的通用符文')}</p>${contextAdvice.reasons.length ? `<em>${escapeHtml(contextAdvice.reasons.join('；'))}</em>` : ''}</section>
        </div>
      </div>
      <div class="ld-ask"><label>问本局 <select onchange="answerLiveQuestion(this.value)"><option value="">选择一个问题…</option><option value="danger">谁最危险？</option><option value="fight">这波该不该打？</option><option value="win">我们怎么赢？</option><option value="weak">阵容短板是什么？</option></select></label><span id="liveQuestionAnswer"></span></div>
    </div>
  </details>`;
}

function answerLiveQuestion(question) {
  const out = document.getElementById('liveQuestionAnswer');
  const snap = window._poroLiveSnapshot;
  if (!out) return;
  if (!question || !snap) { out.textContent = ''; return; }
  const e = snap.enemyComp || { tags: {}, frontline: 0 };
  const o = snap.ownComp || { tags: {}, frontline: 0 };
  if (question === 'danger') {
    const p = snap.data.filter(x => +x.team && +x.team !== +((snap.data.find(y => y.puuid === snap.selfPuuid) || {}).team || 100)).sort((a, b) => (b.recent?.length || 0) - (a.recent?.length || 0))[0];
    out.textContent = p ? `优先关注 ${p.name || '对方核心'}：先看其装备和闪现，再决定是否接团。` : '敌方数据还不完整，先不要主动接战。';
  } else if (question === 'fight') {
    out.textContent = o.frontline >= e.frontline ? '可以在有视野和关键技能齐全时接团。' : '不建议正面先手，先清线、消耗并等对手犯错。';
  } else if (question === 'win') {
    out.textContent = window._poroCurrentDecision || '围绕兵线和下一条资源做准备，不要无视野接战。';
  } else {
    out.textContent = e.frontline >= 2 && e.tags?.Marksman + e.tags?.Mage >= 2 ? '对方前排和后排都完整，己方需要先处理突进或避免被长时间正面消耗。' : '对方阵容结构尚未完整，继续观察关键英雄和资源节奏。';
  }
}

// 加载最近 20 场 (SGP 单次请求 30 场, 多存 10 场零成本); 折叠态每卡先展示 6 场 (1.5.150),
// 其余收进「展开全部战绩」; 展开态完整显示 20 场。
function recentLimit() {
  return 20;
}
// 1.5.150: 折叠态每页固定先展示 6 场 —— 省下的高度让玩家 ID 两行全宽显示。
const LIVE_RECENT_PAGE = 6;

// 战绩摘要文案: "近10场 6胜4负"。原先"近 N 场"单独占一行，并进来后玩家卡少一行，战绩区更高。
function liveRecordText(total, wins, emptyText) {
  return total ? `近${total}场 ${wins}胜${total - wins}负` : emptyText;
}

// 「全部收起 / 全部展开」: 默认两队挤在一屏内、战绩在卡片里滚动；展开后每人完整显示最近 20 场，页面整体滚动。
// 只切换 #page-live 上的样式类，不重绘，所以和实时刷新互不影响。
// 1.6.40: ① 两队标题栏各挂一个 (滚到红方也能收起来) ② 选择记住 (下一局进来还是上次的档)
//          ③ 文案改成「全部展开 / 全部收起」—— 之前叫「展开全部战绩」, 一是不像开关, 二是只挂了蓝方。
let liveRecentExpanded = false;
// 注意: persist.js 排在 live.js **后面**, 顶层直接 storeGet 会拿到 undefined (函数还不存在),
// 档位就永远读不回来。所以延迟到第一次渲染时再读一次 (那时 persist.js 已就位)。
let _liveExpandPrefLoaded = false;
function loadLiveExpandPref() {
  if (_liveExpandPrefLoaded) return;
  _liveExpandPrefLoaded = true;
  try {
    if (typeof storeGet === 'function') liveRecentExpanded = storeGet('liveRecentExpanded') === '1';
  } catch (e) {}
}
function syncLiveExpandButton(show) {
  const btns = [];
  if (typeof document.querySelectorAll === 'function') {
    const list = document.querySelectorAll('#page-live .lp-expand-btn');
    for (let i = 0; i < list.length; i++) btns.push(list[i]);
  }
  const legacy = document.getElementById ? document.getElementById('liveExpandBtn') : null;
  if (legacy && btns.indexOf(legacy) < 0) btns.push(legacy);
  btns.forEach(btn => {
    if (typeof show === 'boolean') btn.hidden = !show;
    btn.textContent = liveRecentExpanded ? '全部折叠' : '全部展开';
    btn.classList.toggle('is-selected', liveRecentExpanded);
    btn.setAttribute('aria-pressed', String(liveRecentExpanded));
  });
}
function toggleLiveRecentExpanded(force) {
  liveRecentExpanded = typeof force === 'boolean' ? force : !liveRecentExpanded;
  const page = document.getElementById('page-live');
  page?.classList.toggle('live-expanded', liveRecentExpanded);
  // 记住选择: 一局里翻几次、下一局进来都保持同一档 (玩家嫌 7 场太少时只需要点一次)
  try { if (typeof storeSet === 'function') storeSet('liveRecentExpanded', liveRecentExpanded ? '1' : ''); } catch (e) {}
  // 展开后把视线拉回顶部: 展开的是"从第一场开始看全", 停在半截会看不出发生了什么
  if (liveRecentExpanded) {
    const host = document.getElementById('liveGameArea');
    if (host) host.scrollTop = 0;
  }
  syncLiveExpandButton();
  // 1.5.150: 提示行文案随展开态切换 (先展示 6 场 ⇄ 全部), 战绩行重新收口/解除隐藏
  if (page && typeof page.querySelectorAll === 'function') page.querySelectorAll('.lp-row').forEach(row => {
    const p = window._poroLivePlayerMap?.get(row.dataset.playerKey);
    if (p) syncLiveRecentHint(row, p);
  });
  scheduleLiveRowAlignment();
}

// 战绩时间: "01-18 19:31"。SGP 给毫秒时间戳, LCU 也是; 缺失时返回空串, 不占位。
function formatMatchTime(ts) {
  const n = Number(ts);
  if (!n || !Number.isFinite(n)) return '';
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return '';
  const p2 = v => String(v).padStart(2, '0');
  return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
// 单场战绩: 两行 —— 上「模式」、下「日期 + 胜/负」, 右侧独立一列放 KDA。
// 单行塞不下日期, 而日期是判断"最近状态是不是当前的"的关键 (连跪 3 场和 3 个月前连跪 3 场完全不同);
// 两行后 KDA 能单独成列右对齐, 竖着扫一遍就是一串等宽数字, 比夹在文字后面好读。
// 胜负靠整行微染 + 胜/负字标出, 颜色只做辅助, 不靠它单独承载信息。
function recentIcon(r, p, opts) {
  // card=true 时给实时卡片用：KDA 拆出死亡数，死亡数字用语义色强调。
  // 详情浮窗(lpd-recent)不传这个参数，保持原样，不受卡片观感改动影响。
  const card = !!(opts && opts.card);
  const rc = champOfLive(r.champId);
  const isWin = r.win === true || r.win === 'Win';
  const mode = r.mode || '对局';
  const when = formatMatchTime(r.ts);
  // 1.5.76: 有 gameId 的卡可点 —— 点开显示这一局的完整详情浮窗。
  // 没 gameId (老缓存 / 某些模式) 就保持原来的静态卡片, 不给一个点了没反应的假按钮。
  const gid = r.gameId ? String(r.gameId) : '';
  const clickable = gid
    ? ` data-game-id="${escapeHtml(gid)}" data-puuid="${escapeHtml(p?.puuid || '')}"`
      + ` data-platform="${escapeHtml(p?.platformId || '')}"`
      + ` data-label="${escapeHtml(`${mode}${when ? ' ' + when : ''} · ${r.k}/${r.d}/${r.a} · ${isWin ? '胜' : '负'}`)}"`
      + ` onclick="openLiveMatchDetail(this)"`
    : '';
  const kdaHtml = card
    ? `${r.k}<span class="ri-kda-slash">/</span><span class="ri-death">${r.d}</span><span class="ri-kda-slash">/</span>${r.a}`
    : `${r.k}/${r.d}/${r.a}`;
  return `<div class="ri-card ${isWin ? 'ri-win' : 'ri-loss'}${gid ? ' ri-clickable' : ''}${card ? ' ri-akari' : ''}"${clickable} title="${escapeHtml(mode)}${when ? ' ' + when : ''} ${r.k}/${r.d}/${r.a} ${isWin ? '胜' : '负'}${gid ? ' · 点击查看这一局详情' : ''}">
    <img src="${rc ? champImg(rc.id) : placeholder('?')}" ${rc ? champIconAttrs(rc.id, rc.name) : `onerror="this.src='${placeholder('?')}'"`}>
    <span class="ri-body">
      <span class="ri-mode">${escapeHtml(mode)}</span>
      <span class="ri-sub">${when ? `<span class="ri-date">${when}</span>` : ''}<span class="ri-result">${isWin ? '胜' : '负'}</span></span>
    </span>
    <span class="ri-kda">${kdaHtml}</span>
  </div>`;
}

function livePlayerKey(p) {
  return String(p?.puuid || p?.name || `${p?.team || 0}:${p?.championId || 0}`);
}

const LIVE_ROLE_LABELS = { TOP: '上路', JUNGLE: '打野', MIDDLE: '中路', MID: '中路', BOTTOM: '下路', ADC: '下路', UTILITY: '辅助', SUPPORT: '辅助', NONE: '未识别' };
let liveDrawerFilters = { champion: 'all', role: 'all', queue: 'all' };

function normalizeLiveRole(value) {
  const key = String(value || '').toUpperCase();
  return key === 'MID' ? 'MIDDLE' : key === 'ADC' ? 'BOTTOM' : key === 'SUPPORT' ? 'UTILITY' : (key || 'NONE');
}

function liveDrawerRecent(player, metrics = liveQueueMetrics(player)) {
  return metrics.all.filter(row => {
    if (liveDrawerFilters.queue !== 'all' && String(+row.queueId) !== liveDrawerFilters.queue) return false;
    if (liveDrawerFilters.champion !== 'all' && String(row.champId) !== liveDrawerFilters.champion) return false;
    if (liveDrawerFilters.role !== 'all' && normalizeLiveRole(row.position) !== liveDrawerFilters.role) return false;
    return true;
  });
}

function renderLivePlayerDrawer(player) {
  const body = document.getElementById('livePlayerDrawerBody');
  if (!body || !player) return;
  const metrics = liveQueueMetrics(player);
  const allRecent = metrics.all;
  const queues = [...new Set([metrics.queueId, ...allRecent.map(g => +g.queueId)].filter(id => Number.isInteger(id) && id > 0))];
  const recent = liveDrawerRecent(player, metrics);
  const queueSummary = [metrics.summary, metrics.queueId && metrics.overall].filter(Boolean).join('　/　');
  const wins = recent.filter(row => row.win === true || row.win === 'Win').length;
  const kills = recent.reduce((sum, row) => sum + Number(row.k || 0), 0);
  const deaths = recent.reduce((sum, row) => sum + Number(row.d || 0), 0);
  const assists = recent.reduce((sum, row) => sum + Number(row.a || 0), 0);
  const kda = recent.length ? ((kills + assists) / Math.max(1, deaths)).toFixed(1) : '--';
  const champIds = [...new Set(allRecent.map(row => String(row.champId || '')).filter(Boolean))];
  const roles = [...new Set(allRecent.map(row => normalizeLiveRole(row.position)).filter(role => role !== 'NONE'))];
  const behavior = typeof deriveBehaviorTags === 'function' ? deriveBehaviorTags(player.behaviorSamples || []) : [];
  const currentChamp = champOfLive(player.championId);
  const heroCounts = allRecent.reduce((map, row) => map.set(String(row.champId), (map.get(String(row.champId)) || 0) + 1), new Map());
  const heroPool = [...heroCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id, count]) => `${champOfLive(id)?.name || '未知英雄'} ${count}场`).join(' · ');
  const premade = player.premadeGroupId ? `本局识别为开黑组 ${player.premadeGroupId}；依据挑战组或近 30 场共同出场记录推断。` : '本局未发现达到阈值的共同出场证据。';
  const jungleText = normalizeLiveRole(player.position) === 'JUNGLE' || roles.includes('JUNGLE')
    ? `近期英雄池：${heroPool || '样本不足'}。打野样本 ${allRecent.filter(row => normalizeLiveRole(row.position) === 'JUNGLE').length} 场。`
    : `当前识别位置：${LIVE_ROLE_LABELS[normalizeLiveRole(player.position)] || player.position || '未知'}。近期英雄池：${heroPool || '样本不足'}。`;
  body.innerHTML = `<header class="lpd-head">
      <img src="${currentChamp ? champImg(currentChamp.id) : placeholder('?')}" ${currentChamp ? champIconAttrs(currentChamp.id, currentChamp.name) : ''}>
      <div><h2 id="livePlayerDrawerTitle">${escapeHtml(player.name || '未知玩家')}</h2><p>${escapeHtml(player.rank || '无段位')} · ${escapeHtml(currentChamp?.name || '英雄未识别')}</p></div>
      <button type="button" id="pf-pin" hidden>关注到浮窗</button>
      ${player.puuid ? `<button type="button" class="btn-secondary" onclick="searchPlayerByPuuid(${inlineArg(player.puuid)},${inlineArg(player.name || '')},null,{platformId:${inlineArg(player.platformId || '')}})">打开主页</button>` : ''}
    </header>
    <section class="lpd-section"><h3>本次载入</h3><p>${escapeHtml(queueSummary)}</p></section>
    <div class="lpd-stats"><span><b>${recent.length ? Math.round(wins / recent.length * 100) + '%' : '--'}</b><small>筛选胜率</small></span><span><b>${kda}</b><small>KDA</small></span><span><b>${recent.length}</b><small>有效样本</small></span><span><b>${player.flashPreference?.preferred || '--'}</b><small>闪现位置</small></span></div>
    <div class="lpd-filters">
      <label>队列<select onchange="setLiveDrawerFilter('queue',this.value)"><option value="all">全部模式</option>${queues.map(id => `<option value="${id}"${liveDrawerFilters.queue === String(id) ? ' selected' : ''}>${escapeHtml(liveQueueLabel(id))}</option>`).join('')}</select></label>
      <label>英雄<select onchange="setLiveDrawerFilter('champion',this.value)"><option value="all">全部英雄</option>${champIds.map(id => `<option value="${escapeHtml(id)}"${liveDrawerFilters.champion === id ? ' selected' : ''}>${escapeHtml(champOfLive(id)?.name || id)}</option>`).join('')}</select></label>
      <label>位置<select onchange="setLiveDrawerFilter('role',this.value)"><option value="all">全部位置</option>${roles.map(role => `<option value="${escapeHtml(role)}"${liveDrawerFilters.role === role ? ' selected' : ''}>${escapeHtml(LIVE_ROLE_LABELS[role] || role)}</option>`).join('')}</select></label>
    </div>
    <section class="lpd-section"><h3>近期对局</h3><div class="lpd-recent">${recent.length ? recent.map(row => recentIcon(row, player)).join('') : '<p class="lpd-empty">' + (metrics.empty && (!allRecent.length || liveDrawerFilters.queue === String(metrics.queueId)) ? metrics.empty : '当前筛选没有对局') + '</p>'}</div></section>
    <div class="lpd-two-col">
      <section class="lpd-section"><h3>行为画像</h3>${behavior.length ? behavior.map(tag => `<div class="lpd-evidence"><b>${escapeHtml(tag.label)}</b><span>${escapeHtml(tag.detail)}</span></div>`).join('') : '<p class="lpd-empty">样本不足，暂不下结论</p>'}</section>
      <section class="lpd-section"><h3>组队证据</h3><p>${escapeHtml(premade)}</p>${encounterDetailHtml(player.puuid)}</section>
    </div>
    <section class="lpd-section"><h3>习惯（近 ${allRecent.length} 场）</h3>${habitDrawerHtml(player)}</section>
    <section class="lpd-section"><h3>英雄与位置倾向</h3><p>${escapeHtml(jungleText)}</p></section>`;
  window.PoroRoutes?.drawer(player);
}

// 抽屉里的习惯清单: 用同一份 player-habits 判定, 但把全部结论列出来 (带 tip 证据)
function habitDrawerHtml(player) {
  if (typeof window === 'undefined' || !window.PoroHabits || !player) return '<p class="lpd-empty">样本不足，暂不下结论</p>';
  const profile = player.habitProfile || window.PoroHabits.buildHabitProfile(player.recent);
  const items = window.PoroHabits.habitItems(profile);
  if (!items.length) return '<p class="lpd-empty">样本不足，暂不下结论</p>';
  return items.map(it =>
    `<div class="lpd-evidence"><b>${escapeHtml(it.label)} ${escapeHtml(it.value)}</b><span>${escapeHtml(it.tip)}</span></div>`
  ).join('');
}

function openLivePlayerDrawer(event, key) {
  if (event?.target?.closest('button,select,a,.lp-name-link,.lp-mark,.ri-card,input,label')) return;
  const player = window._poroLivePlayerMap?.get(String(key));
  if (!player) return;
  window._poroLiveDrawerPlayer = player;
  liveDrawerFilters = { champion: 'all', role: 'all', queue: String(liveQueueMetrics(player).queueId || 'all') };
  renderLivePlayerDrawer(player);
  const backdrop = document.getElementById('livePlayerDrawerBackdrop');
  if (backdrop) { backdrop.hidden = false; requestAnimationFrame(() => backdrop.classList.add('show')); }
  document.body.classList.add('live-drawer-open');
}

function closeLivePlayerDrawer() {
  const backdrop = document.getElementById('livePlayerDrawerBackdrop');
  if (!backdrop) return;
  backdrop.classList.remove('show');
  setTimeout(() => { if (!backdrop.classList.contains('show')) backdrop.hidden = true; }, 180);
  document.body.classList.remove('live-drawer-open');
}

function setLiveDrawerFilter(type, value) {
  if (type !== 'champion' && type !== 'role' && type !== 'queue') return;
  liveDrawerFilters[type] = String(value || 'all');
  renderLivePlayerDrawer(window._poroLiveDrawerPlayer);
}

if (typeof window?.addEventListener === 'function') {
  window.addEventListener('keydown', event => { if (event.key === 'Escape') closeLivePlayerDrawer(); });
}

function flashPreferenceHtml(pref) {
  if (!pref || !pref.total) return '';
  const label = pref.inconsistent
    ? `闪 D${pref.d}/F${pref.f}`
    : `${pref.preferred || (pref.d ? 'D' : 'F')}闪`;
  const title = pref.inconsistent
    ? `该玩家放置闪现的位置不一致。在最近的对局中，D位置${pref.d}次，F位置${pref.f}次`
    : `最近${pref.total}场使用闪现的对局中，闪现均放在${pref.d ? 'D' : 'F'}位置`;
  return `<span class="lp-flash${pref.inconsistent ? ' mixed' : ''}" title="${escapeHtml(title)}">${escapeHtml(label)}</span>`;
}

// 1.5.136: 抽屉「组队证据」下的相遇详情 (同类参考实现 MET 口径): 次数 + 上次同队/对手 + 胜负 + 日期
function encounterDetailHtml(puuid) {
  if (!puuid || typeof getEncounterInfo !== 'function') return '';
  const enc = getEncounterInfo(puuid);
  if (!enc.count && !enc.lastResult) return '';
  const parts = [`遇见 ${enc.count} 次`];
  if (enc.lastResult) {
    parts.push(`上次${enc.lastSameTeam === true ? '同队' : enc.lastSameTeam === false ? '对手' : ''}${enc.lastResult === 'win' ? '胜' : '负'}`
      + (enc.lastGameTs ? `（${new Date(enc.lastGameTs).toLocaleDateString()}）` : ''));
  }
  return `<div class="lpd-evidence"><b>历史相遇</b><span>${escapeHtml(parts.join(' · '))}</span></div>`;
}

// 近 10 场「队内占比」标签: 伤害 / 承伤 / 经济 / 参团。
// 这排标签是玩家卡里唯一能说明"他是怎么赢的"的信息 —— 70% 胜率可能是被带飞,
// 也可能是每场打 30% 伤害 carry 出来的, 光看胜率和 KDA 分不开。
// 数据缺失时整排不渲染 (不占位), 所以国服某些模式取不到字段时卡片会自然收紧。
// 连胜 / 连败: 只看最近一段连续同结果, 2 场起才显示 (1 场不值得占一个标签位)。
// 这是 Poro 自己算的「势头」——胜率 60% 但正在 4 连败的人, 和刚 3 连胜的人不是一回事。
function liveStreak(recent) {
  const list = (recent || []).filter(r => r && typeof r.win === 'boolean');
  if (list.length < 2) return null;
  const first = list[0].win;
  let n = 0;
  for (const r of list) { if (r.win === first) n++; else break; }
  return n >= 2 ? { win: first, n } : null;
}

function liveMetricPills(recent, reservedSlots = 0) {
  // 1.6.11: 入口不再只看 dmgPct。日服/外服单人或缺队友数据时 dmgPct 为 null,
  // 但伤转(dmgGold)/视野/分均CS 仍是真实值, 应继续显示。占比类标签由下面
  // items 的 `it[2] != null` 自动跳过 (avg 全 null -> 不渲染)。
  const rs = (recent || []).filter(r => r && (
    r.dmgPct != null || r.dmgGold != null || r.vision != null ||
    (Number(r.cs) > 0 && Number(r.dur) > 0)
  ));
  if (!rs.length) return '';
  const avg = f => {
    const v = rs.filter(r => r[f] != null);
    return v.length ? Math.round(v.reduce((s, r) => s + Number(r[f]), 0) / v.length) : null;
  };
  // 1.5.136: 分均CS —— 逐局 cs/时长 再平均, 保留 1 位小数 (整数会抹平 7.2 和 7.8 的差距)
  const csmVals = rs.filter(r => Number(r.cs) > 0 && Number(r.dur) > 0).map(r => Number(r.cs) / (Number(r.dur) / 60));
  const csmAvg = csmVals.length ? Math.round(csmVals.reduce((s, v) => s + v, 0) / csmVals.length * 10) / 10 : null;
  // 1.5.139: 单杀 / 击杀伤害效率 (同类参考实现 同款, 字段缺失的局不计入分母, avgIfAllNonNull 口径)
  const soloVals = rs.filter(r => r.solo != null);
  const soloAvg = soloVals.length ? Math.round(soloVals.reduce((s, r) => s + (Number(r.solo) || 0), 0) / soloVals.length * 10) / 10 : null;
  const kdeVals = rs.filter(r => r.kde != null);
  const kdeAvg = kdeVals.length ? Math.round(kdeVals.reduce((s, r) => s + Number(r.kde), 0) / kdeVals.length * 100) / 100 : null;
  const items = [
    ['dmg', '伤害', avg('dmgPct'), '%', '队内伤害占比'],
    ['tank', '承伤', avg('tankPct'), '%', '队内承伤占比'],
    ['kp', '参团', avg('kp'), '%', '击杀参与率'],
    ['dmgGold', '伤转', avg('dmgGold'), '%', '伤害 / 经济, 越高说明钱花得越值'],
    ['gold', '经济', avg('goldPct'), '%', '队内经济占比'],
    ['csm', '分均CS', csmAvg, '', '分均补刀(含野怪)'],
    ['vision', '视野', avg('vision'), '', '场均视野得分'],
    // 单杀: 场均 >0 才占位 (0 单杀的人不值得一个标签位, 同类参考实现 同口径)
    ...(soloAvg != null && soloAvg > 0 ? [['solo', '单杀', soloAvg, '', '场均单杀次数']] : []),
    // 击杀伤害效率: 只在极端值出现 (>1.35 拿头快 / <0.65 输出转化差), 正常区间不占位
    ...(kdeAvg != null && (kdeAvg > 1.35 || kdeAvg < 0.65)
      ? [[kdeAvg > 1.35 ? 'kdehi' : 'kdelo', '拿头', kdeAvg.toFixed(2), '',
          kdeAvg > 1.35 ? '击杀伤害效率高: 击杀占比远超伤害占比, 收头能力强' : '击杀伤害效率低: 输出打了不少但击杀转化差, 常见补伤/工具位']]
      : []),
  ].filter(it => it[2] != null);
  if (!items.length) return '';
  const streak = liveStreak(recent);
  const streakHtml = streak
    ? `<span class="lp-metric lp-metric-${streak.win ? 'winstreak' : 'lossstreak'}" title="最近 ${streak.n} 场${streak.win ? '全胜' : '全负'}">${streak.n}${streak.win ? '连胜' : '连败'}</span>`
    : '';
  // 1.5.142: 全部指标直接展示 (同类参考实现 式), 指标行自动折行 (§24 CSS 两行封顶 36px),
  // 「+N」收纳入口整体退役 —— 收纳判定正是 1.5.137「标签全部隐藏」bug 的根源,
  // 也不再占 reservedSlots; reservedSlots 参数保留以兼容调用方签名。
  const allHtml = items.map(([cls, label, val, unit, tip]) =>
    `<span class="lp-metric lp-metric-${cls}" title="近 ${rs.length} 场平均${tip}">${label}<b>${val}${unit}</b></span>`
  ).join('');
  return streakHtml + allHtml;
}

// 概览行的 KDA 用「大数字 + 小标签」，与胜率形成一对主指标。
// 首次渲染与局部刷新 (updateLivePlayerRow) 必须共用这一个结构，否则刷新会把排版冲掉。
function liveKdaHtml(kda, sampleSize) {
  // 1.5.134: KDA 分档上色 —— ≥4 好 / <2.5 差 / 中间与未知中性 (同类参考实现 同款阈值思路)
  const v = parseFloat(kda);
  const cls = sampleSize < 5 || isNaN(v) ? '' : v >= 4 ? ' is-good' : v < 2.5 ? ' is-poor' : '';
  return `<b class="${cls.trim()}">${escapeHtml(String(kda))}</b><em>KDA</em>`;
}

// 1.7.31: 「近期状态」角标 —— 复用 scout-report.js 的加权评分，不新增数据源、不打分替用户下结论。
// 只放在 inline-stats 的 KDA 行内（父级是纵向 flex，不能新增 flex 子项撑高卡片）。
// 样本 < 5 场时 evalPlayer 返回 null，直接不渲染 —— 不拿一局巧合当证据。
// 文案刻意叫「状态」而非「战力/评分」，tooltip 交代口径与理由，不排名不预测。
function liveFormBadgeHtml(p) {
  if (typeof PoroScout === 'undefined' || !PoroScout || typeof PoroScout.evalPlayer !== 'function') return '';
  let ev;
  try { ev = PoroScout.evalPlayer(p || {}); } catch (e) { return ''; }
  if (!ev || ev.score == null) return '';
  const score = ev.score;
  const cls = score >= 6.5 ? ' is-good' : score <= 3.5 ? ' is-poor' : '';
  const why = (ev.reasons || []).join(' · ');
  const tip = `近期状态 ${score}/10：${why}。由近 ${PoroScout.MIN_GAMES}+ 场的胜率 / KDA / 连胜连败 / 段位加权得出，只说明近期表现，不是胜率预测。`;
  return `<span class="lp-form${cls}" title="${escapeHtml(tip)}">状态 ${score}</span>`;
}

// 1.5.150: 战绩尾部提示 —— 折叠态每页只展示 6 场, 场次更多时交代总量并可点展开;
// 展开态只交代总量。放在 .lp-recent 兄弟节点 (不进列表内部), 不干扰行距分摊。
// 1.5.150: 提示行随展开态切换; 折叠态场次多于每页 6 场时可点展开。
// 样本不超过 6 场 / 展开态只交代总量, 不可点 (pointer-events 保持 none, 不挡战绩卡点击)。
// 列表已改为卡内滚动 (滚动条本身就说明了), 底部那行「共 N 场 · 滚轮查看」纯属噪音。
// 返回空串, syncLiveRecentHint 会把已存在的旧节点一并移除。
function liveRecentHint() {
  return '';
}

function syncLiveRecentHint(row, p) {
  if (!row) return;
  const prev = row.querySelector(':scope > .lp-recent-hint');
  const hint = liveRecentHint(p);
  if (hint) {
    if (prev) { if (prev.outerHTML !== hint) prev.outerHTML = hint; }
    else row.querySelector('.lp-recent')?.insertAdjacentHTML('afterend', hint);
  } else if (prev) prev.remove();
}

// 最近常用英雄 (同类参考实现 同款模块): 聚合近 20 场的英雄使用, 按场次降序取前 9 枚 20px 图标。
// ring 颜色跟这个英雄自己的胜率走 —— 同一个人, 玩亚索 60% 胜率和玩亚索 30% 胜率是两种人,
// 这排图标回答的是"他最近在玩什么、玩得怎么样", 而不是整体胜率。
// 数据复用已加载的 recent, 不发任何新请求; 总使用 ≤1 个英雄时没有"常用"可言, 整行不出。
function championUsageHtml(recent) {
  const rs = (recent || []).filter(r => r && r.champId);
  if (!rs.length) return '';
  const byChamp = new Map();
  for (const r of rs) {
    const e = byChamp.get(r.champId) || { id: r.champId, n: 0, w: 0 };
    e.n++;
    if (r.win === true || r.win === 'Win') e.w++;
    byChamp.set(r.champId, e);
  }
  const list = [...byChamp.values()].sort((a, b) => b.n - a.n).slice(0, 9);
  if (list.length < 2) return '';
  const dots = list.map(e => {
    const c = champOfLive(e.id);
    const wr = Math.round(e.w / e.n * 100);
    const cls = e.n < 5 ? '' : wr >= 50 ? ' is-pos' : ' is-neg';
    const tip = `${c ? c.name : ''} ${e.n}场 ${wr}%胜率`;
    return `<img class="lp-usage-champ${cls}" src="${c ? champImg(c.id) : placeholder('?')}" ${c ? champIconAttrs(c.id, c.name) : `onerror="this.src='${placeholder('?')}'"`} title="${escapeHtml(tip)}">`;
  }).join('');
  return `<div class="lp-champ-usage">${dots}</div>`;
}
function syncLiveChampUsage(row, p) {
  if (!row) return;
  const prev = row.querySelector(':scope > .lp-champ-usage');
  const usage = championUsageHtml(p.recent);
  if (usage) {
    if (prev) { if (prev.outerHTML !== usage) prev.outerHTML = usage; }
    else row.querySelector('.lp-profile-line')?.insertAdjacentHTML('afterend', usage);
  } else if (prev) prev.remove();
}

// ---- 习惯卡 ----
// 把近 20 场聚合成的"计数型结论"挂 1-2 条在标签行下面 (主玩位置 / 场均阵亡 / 一血)。
// 判定与阈值全在 player-habits.js (纯函数, 可单测); 这里只负责 DOM 与"样本不足不显示"。
// 数据复用已加载的 recent, 不发任何新请求。
function habitLineHtml(p) {
  if (typeof window === 'undefined' || !window.PoroHabits || !p) return '';
  const profile = p.habitProfile || window.PoroHabits.buildHabitProfile(p.recent, liveModeFamily);
  const items = window.PoroHabits.habitPills(profile, 2);
  if (!items.length) return '';
  const pills = items.map(it =>
    `<span class="lp-habit lp-habit-${escapeHtml(it.tone || 'info')}" title="${escapeHtml(it.tip)}">${escapeHtml(it.label)}<b>${escapeHtml(it.value)}</b></span>`
  ).join('');
  return `<div class="lp-habit-line">${pills}</div>`;
}

function syncLiveHabits(row, p) {
  if (!row) return;
  if (typeof window !== 'undefined' && window.PoroHabits && p) {
    p.habitProfile = window.PoroHabits.buildHabitProfile(p.recent, liveModeFamily);
  }
  const prev = row.querySelector(':scope > .lp-habit-line');
  const html = habitLineHtml(p);
  if (html) {
    if (prev) { if (prev.outerHTML !== html) prev.outerHTML = html; }
    else {
      const usage = row.querySelector(':scope > .lp-champ-usage');
      if (usage) usage.insertAdjacentHTML('beforebegin', html);
      else row.querySelector('.lp-profile-line')?.insertAdjacentHTML('afterend', html);
    }
  } else if (prev) prev.remove();
}

function updateLivePlayerRow(p, idx) {
  const key = livePlayerKey(p);
  // 先取出本行已知的组号, 再覆盖 playerMap。
  // 旧顺序是 `map.set(key, p)` 之后才读 `map.get(key).premadeGroupId` —— 那时 map 里
  // 已经是 p 自己, 而 p (本轮新建的 fullData 项) 没有 premadeGroupId, 于是**恒为 null**,
  // 这一行的标签行被重建一次就丢了「组N」, 要等下一轮全量渲染才补回。
  // 十个人的战绩陆续返回 → 标签逐个消失 → 12 秒后整页重建才统一恢复,
  // 这就是"组队标签时而显示时而消失"的直接来源。
  const knownGroupId = p.premadeGroupId
    ?? window._poroLivePlayerMap?.get(key)?.premadeGroupId
    ?? stickyPremadeGroupOf(p.puuid)
    ?? null;
  if (knownGroupId != null) p.premadeGroupId = knownGroupId;
  window._poroLivePlayerMap?.set(key, p);
  window.PoroGlacierLive?.patch(p, idx);
  if (window._poroLiveDrawerPlayer && livePlayerKey(window._poroLiveDrawerPlayer) === key
      && document.body?.classList.contains('live-drawer-open')) {
    window._poroLiveDrawerPlayer = p;
    renderLivePlayerDrawer(p);
  }
  const rows = [...document.querySelectorAll('.lp-row')];
  // idx 兜底仅对没有 puuid 的条目 (BOT/名字未补全) 开放: 有 puuid 时按下标写
  // 可能在队伍分组变化后把战绩写到别的玩家卡上, 宁可等下一次全量重绘。
  const row = rows.find(el => el.dataset.playerKey === key)
    || (!p?.puuid && rows[idx] ? rows[idx] : null);
  if (!row) return;
  p = liveQueueView(p);
  const { kda, rateText, rateClass, title } = p.recentOverview;
  const recentHtml = liveCardRecent(p);
  const recentEl = row.querySelector('.lp-recent');
  const flashEl = row.querySelector('.lp-flash-slot');
  const winRateEl = row.querySelector('.lp-winrate');
  const kdaEl = row.querySelector('.lp-kda');
  // 差异守卫 (1.5.144): 内容没变就不动 DOM。无脑重写 innerHTML 会把战绩图标/英雄
  // 图标节点全部重建, 图片重新解码 → 行内闪一下。轮询 12s 一次, 数据未变时必须零 DOM 写。
  if (recentEl && recentEl.innerHTML !== recentHtml) recentEl.innerHTML = recentHtml;
  syncLiveRecentHint(row, p);
  syncLiveChampUsage(row, p);
  syncLiveHabits(row, p);
  const flashHtml = flashPreferenceHtml(p.flashPreference);
  if (flashEl && flashEl.innerHTML !== flashHtml) flashEl.innerHTML = flashHtml;
  if (winRateEl) {
    winRateEl.textContent = rateText;
    winRateEl.className = 'lp-winrate ' + rateClass;
    if (winRateEl.parentElement) winRateEl.parentElement.title = title;
  }
  if (kdaEl) {
    const kdaHtml = liveKdaHtml(kda, p.recent.length) + liveFormBadgeHtml(p);
    if (kdaEl.innerHTML !== kdaHtml) kdaEl.innerHTML = kdaHtml;
  }
  // 1.5.146: 标签行局部同步 (组队/大腿/本命/指标/行为)。之前只更新战绩区,
  // 标签要等全量重绘才出现; 全量重绘又被骨架周期性重置打断 → 标签间歇消失。
  const pillsEl = row.querySelector('.lp-profile-line');
  if (pillsEl) {
    const pillsHtml = buildLivePills(p, knownGroupId);
    if (pillsEl.innerHTML !== pillsHtml) pillsEl.innerHTML = pillsHtml;
  }
  scheduleLiveRowAlignment();
}

// 卡片可用高度经常不是战绩行高的整数倍。把滚动区收敛到完整行，
// 避免底部露出半条记录；10 场数据、滚动与展开模式都保持不变。
// [LIVE-HEAD] 一次性诊断: 名字为什么看不见 —— 记录卡头各元素的实测宽高与 display。
// 只在渲染后跑一次 (session 级), 结果进 %APPDATA%\poro-assistant\crash.log, 不占正常路径。
let _liveHeadDiagDone = false;
function diagLiveHeadOnce() {
  if (_liveHeadDiagDone) return;
  _liveHeadDiagDone = true;
  try {
    const row = document.querySelector('#page-live .lp-row:not(.lp-empty)');
    if (!row) return;
    const pick = sel => {
      const el = row.querySelector(sel);
      if (!el) return sel + ':missing';
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return sel + ':' + Math.round(r.width) + 'x' + Math.round(r.height)
        + ' [' + cs.display + ' flex=' + cs.flex + ' minW=' + cs.minWidth + ' vis=' + cs.visibility + ' op=' + cs.opacity + ']';
    };
    const text = ['.lp-name', '.lp-name-line', '.lp-identity', '.lp-info', '.lp-card-head'].map(pick).join(' | ');
    const nameEl = row.querySelector('.lp-name');
    lolAPI.debugLog('[LIVE-HEAD] ' + text + ' | 文本=' + (nameEl ? JSON.stringify(nameEl.textContent) : '无'));
  } catch (e) {}
}

// 本局简报: 纯文本, 只写能确认的事实 (段位/近 N 场胜率/KDA/主玩英雄)
async function copyLiveBrief() {
  try {
    const ctx = window._poroLiveCtx || {};
    const data = Array.isArray(ctx.data) ? ctx.data : [];
    if (!data.length) { if (typeof showToast === 'function') showToast('还没有可复制的数据', 'negative'); return; }
    if (!window.PoroInsights || typeof window.PoroInsights.teamBrief !== 'function') { if (typeof showToast === 'function') showToast('简报模块未加载', 'negative'); return; }
    const text = PoroInsights.teamBrief(data.map(liveQueueView), ctx.selfPuuid || '', {
      mode: (typeof liveModeFamily === 'string' && liveModeFamily !== 'other') ? liveModeFamily : '',
      championName: id => champNameOf(id)
    });
    if (!text) { if (typeof showToast === 'function') showToast('还没有可复制的数据', 'negative'); return; }
    const ok = await lolAPI.copyText(text).catch(() => false);
    if (typeof showToast === 'function') {
      if (ok) showToast('简报已复制, 可直接粘贴', 'positive');
      else showToast('复制失败', 'negative');
    }
  } catch (e) {
    try { lolAPI.debugLog('[BRIEF] ' + (e && e.message)); } catch (e2) {}
  }
}

function scheduleLiveRowAlignment() {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { fitLiveMetricRows(); alignLiveRecentRows(); });
  else { fitLiveMetricRows(); alignLiveRecentRows(); }
}

// 指标行标签收纳已退役 (1.5.142): 全部直接展示, 折行由 §24 CSS 控制。
function fitLiveMetricRows() {
  // 1.5.142: 标签收纳逻辑整体退役 —— 指标全部直接展示 (§24 指标行自动折行,
  // 两行封顶), 「+N」入口不再渲染。保留空函数: 轮询与 switchPage 的调用点不动,
  // 1.5.137 修的「隐藏页 rect 全 0 误判溢出」随收纳一起消失。
}

// 1.5.150: 折叠态每卡固定先展示 6 场 (LIVE_RECENT_PAGE), 其余场次隐藏,
// 靠提示行/「展开全部战绩」进入全量。旧版"能塞几场塞几场 + 列表内滚动"会露出
// 8~9 行战绩, 把头部空间吃光 —— 卡头里长 ID 被徽章和胜率挤压到 0 宽 (整行不可见)。
// 展开态解除隐藏全部显示; 可见行间距仍把剩余高度分摊掉, 不留卡底空白。
// 1.5.160: 列表改为「卡内滚动」—— 旧逻辑按容量隐藏多余行 + 把剩余高度摊进 gap,
// 结果是每张卡只看得见 5~6 场, 想看更多只能点「展开全部战绩」(整页变高)。
// 现在行不再隐藏、间距固定 2px, 溢出交给 CSS 的 overflow-y: auto, 滚轮直接翻。
// 这里只负责把历史上写过的内联样式复位干净 (展开/收起/窗口变化都要从干净状态起算)。
function alignLiveRecentRows() {
  document.querySelectorAll('#page-live .lp-recent').forEach(list => {
    list.style.removeProperty('height');
    list.style.removeProperty('flex');
    list.style.removeProperty('gap');
    list.style.removeProperty('margin-bottom');
    list.querySelectorAll('.ri-card').forEach(el => { el.hidden = false; });
  });
}

// 选人期对手情报: 复用已拉到的近期战绩, 聚合出"对手在玩什么"和一条 ban 建议。
// 只在选人阶段显示 —— 那时 ban 还有意义; 进对局后再看只是噪音。
function enemyIntelHtml(data, selfPuuid) {
  if (!window.PoroEnemyIntel) return '';
  if (window._gameflowPhase !== 'ChampSelect') return '';
  const norm = t => (t === 100 || t === '100') ? 100 : (t === 200 || t === '200') ? 200 : 0;
  const self = (selfPuuid && data.find(p => p.puuid === selfPuuid)) || null;
  const selfTeam = self ? norm(self.team) : 0;
  if (!selfTeam) return '';
  try {
    const intel = window.PoroEnemyIntel.build(data, {
      selfTeam,
      champName: id => (champOfLive(id) || {}).name || ''
    });
    return window.PoroEnemyIntel.render(intel);
  } catch (e) {
    console.warn('[enemy-intel]', e && e.message);
    return '';
  }
}

// 1.5.146: 卡片标签行 (组队/大腿/本命/指标/行为) 构建抽出来, 首次渲染与局部刷新
// (updateLivePlayerRow) 共用同一结构, 否则刷新会把排版冲掉或标签迟迟不出。
// 1.5.141: 组队标签按组号着色 (同类参考实现 小队 A-G 各一色), 同组的人在两张卡上一眼对上;
// 特色标签: 大腿 = 近 14 场以上胜率 ≥65%; 本命 = 同一个英雄玩了 ≥5 场。样本不够不贴。
// 1.6.21: 小代标签要拿"当前排位队列"的段位 —— 单双排看单双, 灵活组排看灵活。
// 直接用 p.tier 会串味: quickData 只塞了 RANKED_SOLO_5x5, 打灵活时拿单双段位去比,
// 高段玩家打低段灵活会被误判。rankCache 里两个队列都在, 按队列号取即可。
function liveRankedEntryOf(puuid, queueId) {
  try {
    if (!puuid || typeof rankCache === 'undefined' || !rankCache) return null;
    const qm = rankCache[puuid];
    if (!qm) return null;
    const key = Number(queueId) === 440 ? 'RANKED_FLEX_SR' : 'RANKED_SOLO_5x5';
    return qm[key] || null;
  } catch (e) { return null; }
}

function isEnemyPlayer(p) {
  const my = Number(window._poroSelfTeam) || 0;
  const t = Number(p && p.team) || 0;
  return my > 0 && t > 0 && t !== my;
}

function buildLivePills(p, premadeGroupId) {
  const premadeTag = premadeGroupId ? `<span class="lp-premade lp-pg-${((premadeGroupId - 1) % 6) + 1}" title="该玩家与本队其他成员有共同对局，推断为开黑组 ${premadeGroupId}">组${premadeGroupId}</span>` : '';
  // 1.6.21: 小代 (排位专属) —— 战绩与段位明显不符, 判定逻辑与阈值在 smurf-tags.js
  const liveQueueId = Number(window._poroLiveModeContext && window._poroLiveModeContext.queueId) || 0;
  const rankedEntry = liveRankedEntryOf(p.puuid, liveQueueId);
  const smurfTag = typeof smurfTagHtml === 'function'
    ? smurfTagHtml(p, {
        queueId: liveQueueId,
        isSelf: !!p.puuid && p.puuid === liveSelfPuuid,
        tier: (rankedEntry && rankedEntry.tier) || p.tier || '',
        division: (rankedEntry && rankedEntry.division) || ''
      })
    : '';
  const games = p.recent.length;
  const specialTags = [];
  // 1.6.42: 「好抓」—— 只贴敌方, 只在召唤师峡谷 (匹配/排位同口径), 判定与阈值全在 gank-tags.js。
  // 排在小代前面: 小代是"小心这个人", 好抓是"去打这个人", 后者是本局直接要执行的动作。
  // 折叠态标签行只有一行, 所以这个位置决定了它能不能被第一眼看到。
  const gank = (typeof window !== 'undefined' && window.PoroGank)
    ? window.PoroGank.tagInfo(p.recent, {
        enemy: isEnemyPlayer(p),
        family: liveModeFamily,
        position: p.position || p.teamPosition || ''
      })
    : null;
  if (gank) specialTags.push(`<span class="lp-metric lp-tag-gank" title="${escapeHtml(gank.tip)}">${gank.label}</span>`);
  // 小代排在大腿/本命之前: 它是"这个人要注意"的信号, 比大腿/本命更需要第一眼看到。
  // 放进 specialTags 而不是单开一段 —— 标签行的拼接顺序/占位约定只有一套, 不另起分支。
  if (smurfTag) specialTags.push(smurfTag);
  // 1.6.60: 大腿从"只看胜率"改成加权 KDA 判定 —— 胜率高但战绩差的人以前也会被贴,
  // 照着它打反而吃亏。判定与阈值全在 thigh-tag.js (助攻按半次计, 胜率仅作兜底)。
  const thigh = (typeof window !== 'undefined' && window.PoroThigh)
    ? window.PoroThigh.judge(p.recent)
    : null;
  if (thigh && thigh.hit) {
    specialTags.push(`<span class="lp-metric lp-tag-thigh" title="${escapeHtml(thigh.tip)}">大腿</span>`);
  }
  // 1.7.35: 对局风格称号 (K头能手/输出核心/团战发动机/...) —— 只看近期战绩里已算好的队内占比,
  // 零新增请求; 判定与阈值全在 role-tags.js, 每人最多 1 个, 字段缺失/样本不足不贴。
  const roleTag = (typeof window !== 'undefined' && window.PoroRoleTags && typeof window.PoroRoleTags.tagHtml === 'function')
    ? window.PoroRoleTags.tagHtml(p.recent)
    : '';
  if (roleTag) specialTags.push(roleTag);
  const champCounts = {};
  for (const r of p.recent) champCounts[r.champId] = (champCounts[r.champId] || 0) + 1;
  let mainChampId = 0, mainChampN = 0;
  for (const [cid, n] of Object.entries(champCounts)) if (n > mainChampN) { mainChampN = n; mainChampId = Number(cid); }
  const mainChamp = mainChampN >= 5 ? champOfLive(mainChampId) : null;
  if (mainChamp) {
    specialTags.push(`<span class="lp-metric lp-tag-main" title="${escapeHtml(mainChamp.name)} 近 ${games} 场玩了 ${mainChampN} 场 — 本命英雄，熟练度大概率不低">本命</span>`);
  }
  const behaviorHtml = behaviorTagsHtml(p.behaviorSamples);
  const reservedSlots = (premadeTag ? 1 : 0) + (behaviorHtml ? 1 : 0) + specialTags.length;
  // 实时卡片不显示"近期稳定 / 需要观察"画像标签，避免和队内指标标签争夺空间。
  return `${premadeTag}${specialTags.join('')}${liveMetricPills(p.recent, reservedSlots)}${behaviorHtml}`;
}

// 1.7.30: 队伍面板 HTML 生成抽成顶层纯函数 —— 真实对局渲染与「无对局时的自己卡片预览」
// 共用同一套容器 / 队头 / 5 列网格 / 空位占位, 保证改卡片或面板 CSS 时预览所见即所得。
// opts: { label, cls, withExpand, withBuild, playerRow }
function buildLiveTeamPanelHtml(list, opts) {
  opts = opts || {};
  const label = opts.label || '';
  const cls = opts.cls || '';
  const withExpand = opts.withExpand;
  const withBuild = opts.withBuild;
  const playerRow = opts.playerRow;
  const emptySlot = () => '<div class="lp-row lp-empty"><span>等待数据</span></div>';
  const matches = list.reduce((sum, p) => sum + p.recent.length, 0);
  const wins = list.reduce((sum, p) => sum + p.recent.filter(r => r.win === true || r.win === "Win").length, 0);
  const kills = list.reduce((sum, p) => sum + p.recent.reduce((n, r) => n + r.k, 0), 0);
  const deaths = list.reduce((sum, p) => sum + p.recent.reduce((n, r) => n + r.d, 0), 0);
  const assists = list.reduce((sum, p) => sum + p.recent.reduce((n, r) => n + r.a, 0), 0);
  const rate = matches ? Math.round(wins / matches * 100) : null;
  const kda = matches ? ((kills + assists) / Math.max(1, deaths)).toFixed(2) : null;
  const rateCls = matches < 5 ? ' neutral' : rate >= 55 ? ' positive' : rate <= 45 ? ' negative' : ' neutral';
  const scope = list[0]?.recentOverview?.label || liveQueueMetrics(list[0]).label;
  const state = !list.length || list.some(p => !p.recentSettled) ? '加载中'
    : list.some(p => p.recentFailed) ? '查询失败' : list.some(p => p.recentOverview?.all.length) ? '本队列无样本' : '暂无有效战绩';
  const summary = matches
    ? `<span class="lp-team-rate${rateCls}">${rate}%</span><span class="lp-team-kda">KDA <b>${kda}</b></span>`
    : '<span class="lp-team-kda">' + state + '</span>';
  // 真实对局保留 5 列占位；无对局只预览自己一张时传 fillEmpty:false，
  // 不再画满 4 张“等待数据”的空卡（布局仍由 5 列网格撑出同样卡宽）。
  const slots = opts.fillEmpty === false ? 0 : Math.max(0, 5 - list.length);
  const expandBtn = withExpand
    ? '<button type="button" class="lp-expand-btn"' + (withExpand === 'primary' ? ' id="liveExpandBtn"' : '') +
      ' onclick="toggleLiveRecentExpanded()"' +
      ' title="全部展开: 标签铺开 + 每人完整显示最近 20 场(页面可滚); 全部折叠: 标签只留一行, 战绩多露 3 场">全部展开</button>'
    : '';
  const buildBtn = withBuild
    ? '<button type="button" class="lp-build-btn" id="liveBuildBtn"' +
      ' title="按本局双方阵容推荐三套出装: 激进 / 平衡 / 保守">推荐出装</button>'
    : '';
  const watch = (!withBuild && typeof PoroInsights !== 'undefined')
    ? PoroInsights.watchTarget(list, { minGames: 6 }) : null;
  const watchHtml = watch
    ? `<span class="lp-team-watch" title="按近 ${watch.dmgGames} 场伤害占比中位数挑出的火力核心, 与载入侦察的威胁分口径不同">输出核心 <b>${escapeHtml(watch.name || '未知')}</b>` +
      ` <em>伤害 ${watch.dmg}%</em>${watch.deaths == null ? '' : ` <em>场均死亡 ${watch.deaths}</em>`}` +
      `${watch.main ? ` <em>${escapeHtml(champNameOf(watch.main.championId))} ${watch.main.games} 场</em>` : ''}</span>`
    : '';
  const briefBtn = withBuild
    ? '<button type="button" class="lp-brief-btn" onclick="event.stopPropagation();copyLiveBrief()" title="把双方 10 人的关键事实复制成 6 行文本">复制简报</button>'
    : '';
  return `<section class="lp-team ${cls}">
    <div class="lp-team-head"><i class="lp-team-dot"></i><strong>${label} · ${escapeHtml(scope)}</strong>${summary}${watchHtml}<span class="lp-team-count">${list.length} 名玩家</span>${briefBtn}${buildBtn}${expandBtn}</div>
    <div class="lp-team-grid">${list.map(playerRow).join('')}${Array.from({ length: slots }, emptySlot).join('')}</div>
  </section>`;
}

// 1.7.30: 玩家卡 HTML 生成抽成顶层纯函数 —— 真实对局渲染与「无对局时的自己卡片预览」
// 共用同一份 DOM 结构, 保证改卡片 CSS 时预览所见即所得。
// ctx: { selfPuuid, premadeGroups, benchReady }（其余依赖都是全局, 与抽离前一致）
function buildLiveCardHtml(p, ctx) {
  ctx = ctx || {};
  const selfPuuid = ctx.selfPuuid, premadeGroups = ctx.premadeGroups, benchReady = ctx.benchReady;
  // 预览占位卡只复用 DOM/CSS，不挂抽屉/标记/主页跳转，避免点示例卡触发空数据弹窗。
  const preview = !!ctx.preview;
  const c = champOfLive(p.championId);
  if (!p.recentOverview) p = liveQueueView(p);
  const { kda, rateText, rateClass, title } = p.recentOverview;
  const recentHtml = liveCardRecent(p);
  // 反查 puuid 失败的行 p.name 可能为空, 但此时 puuid 仍是 Riot ID ("游戏名#TAG") ——
  // 取 # 前的游戏名兜底, 免得这张卡连名字都显示「未知」。仅空名时生效, 不影响正常路径。
  const riotFallbackName = !p.name && typeof p.puuid === 'string' && p.puuid.indexOf('#') > 0
    ? p.puuid.slice(0, p.puuid.indexOf('#')) : '';
  const name = p.name || nameCache[p.puuid] || riotFallbackName || '未知';
  const isSelf = selfPuuid && p.puuid === selfPuuid;
  const tag = isSelf ? '<span class="lp-self-tag">自己</span>' : '';
  const premadeGroupId = premadeGroups && p.puuid ? premadeGroups[p.puuid] : null;
  const premadeRowCls = premadeGroupId ? ` lp-premade-row lp-pm-${((premadeGroupId - 1) % 6) + 1}` : '';
  const challengeHtml = isSelf && typeof PoroChallenge !== 'undefined' ? PoroChallenge.html(null, { suffix: '本机账号' }) : '';
  const marksHtml = !preview && !isSelf && p.puuid ? `<span class="lp-mark" onclick="showMarkModal(${inlineArg(p.puuid)},${inlineArg(name)})" title="标记该玩家">${poroIcon('pin')}</span>${getPlayerMarksHtml(p.puuid)}${encounterTagHtml(p.puuid)}` : '';
  const tierBadge = liveTierMode ? modeTierBadgeHtml(liveTierMode, p.championId)
    : liveRankedTier ? modeTierBadgeHtml('ranked', p.championId) : '';
  const balanceHtml = (liveBalanceMode ? balanceBadgeHtml(p.championId) : '') + tierBadge;
  const pills = buildLivePills(p, premadeGroupId);
  const inlineStats = `<span class="lp-inline-stats" title="${escapeHtml(title)}"><span class="lp-winrate ${rateClass}">${rateText}</span><span class="lp-kda">${liveKdaHtml(kda, p.recent.length)}${liveFormBadgeHtml(p)}</span></span>`;
  const profileClick = p.puuid && !preview
    ? ` onclick="event.stopPropagation();searchPlayerByPuuid(${inlineArg(p.puuid)},${inlineArg(name)},null,{platformId:${inlineArg(p.platformId || '')}})" role="button" tabindex="0"`
    : '';
  const drawerKey = livePlayerKey(p);
  const rowClickAttrs = preview
    ? ''
    : ` onclick="openLivePlayerDrawer(event,${inlineArg(drawerKey)})" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openLivePlayerDrawer(event,${inlineArg(drawerKey)})}"`;
  return `<div class="lp-row${isSelf ? ' lp-self' : ''}${premadeRowCls}" data-player-key="${escapeHtml(drawerKey)}"${rowClickAttrs}>
    <div class="lp-card-head">
      <img class="lp-champ" src="${c ? champImg(c.id) : placeholder('?')}" ${c ? champIconAttrs(c.id, c.name) : `onerror="this.src='${placeholder('?')}'"`}>
      <div class="lp-info">
        <div class="lp-identity">
          <div class="lp-name-line"><span class="lp-name lp-name-link" title="点击查看 ${escapeHtml(name)} 的主页"${profileClick}>${escapeHtml(name)}</span>${tag}${challengeHtml}${balanceHtml}${marksHtml}</div>
          <div class="lp-rank">${p.rank ? `<span class="lp-tier" data-tier="${p.tier || ''}">${escapeHtml(p.rank)}</span>` : '无段位'} <span class="lp-flash-slot">${flashPreferenceHtml(p.flashPreference)}</span></div>
          ${inlineStats}
        </div>
      </div>
    </div>
    <div class="lp-profile-line">${pills}</div>
    ${typeof PoroPositionKpi !== 'undefined' ? PoroPositionKpi.html(p.recent, p.position || p.teamPosition, {
      prefer: p.position,
      ref: (benchReady && typeof PoroRankBench !== 'undefined') ? PoroRankBench.refSync(p.position || p.teamPosition || p.position) : null
    }) : ''}
    ${habitLineHtml(p)}
    ${championUsageHtml(p.recent)}
    <div class="lp-recent">${recentHtml}</div>
    ${liveRecentHint(p)}
  </div>`;
}

async function renderLiveTeams(body, data, premadeGroups, expectedToken) {
  checkBlacklist(data);
  // 本局已知分组并进来 (只增不减): 骨架渲染 / 缓存漂移 / SGP 抖动都不会让标签消失
  premadeGroups = resolveLivePremadeGroups(premadeGroups);
  let selfPuuid = null;
  try { const st = await lolAPI.lcuStatus(); selfPuuid = st.summoner?.puuid; } catch(e) {}
  if (expectedToken != null && expectedToken !== liveRenderToken) return;
  liveSelfPuuid = selfPuuid || null;   // 1.6.21: 小代标签用, 不对自己贴
  // 1.6.31 同段位基准线: 以"我"的段位当整局的尺子。只拉一份 (OP.GG 一次 180KB),
  // 2.5 秒软超时 —— 取不到就退回 position-kpi 里的本地经验带, 不拖住首屏。
  let benchReady = false;
  try {
    const meRow = selfPuuid ? data.find(x => x && x.puuid === selfPuuid) : null;
    const myTier = (meRow && meRow.tier) || window.__poroMyTier || '';
    if (myTier && typeof PoroRankBench !== 'undefined') {
      const got = await PoroRankBench.ensureSoft(myTier, 'global', 2500);
      benchReady = !!got;
      window.__poroMyTier = myTier;
    }
  } catch (e) { benchReady = false; }
  if (expectedToken != null && expectedToken !== liveRenderToken) return;
  window._poroLivePlayerMap = new Map(data.map(player => {
    player.premadeGroupId = premadeGroups && player.puuid ? premadeGroups[player.puuid] : null;
    // 习惯卡: 每次渲染按当前 recent 重算 (纯函数, 20 场循环, 可忽略)
    if (typeof window !== 'undefined' && window.PoroHabits) {
      player.habitProfile = window.PoroHabits.buildHabitProfile(player.recent, liveModeFamily);
    }
    return [livePlayerKey(player), player];
  }));
  // 每次姓名补全后都允许重试；addEncounter 内部按 gameKey 持久去重，既不会漏记
  // 首次为空、稍后才解析出的姓名，也不会因实时页重复刷新而虚增次数。
  // 1.6.51: 选人阶段**不记账** —— /lol-gameflow/v1/session 在选人期间给的 gameData
  // 还是上一局的, 按它记会得到"g:<上一局id>", 进游戏后再按真 id 记一次, 同一个人
  // 一局就被算成 2 次 (本机实测: 有人 seenGames 里挂着自己没参加过的局)。
  // 顺带把语义拨正: 遭遇 = 真的同局打过, 而不是同处一个选人房 (选人还可能被秒退)。
  const canCountEncounter = livePhase !== 'ChampSelect';
  const encounterSig = data.map(p => (p && p.puuid) || '').filter(Boolean).sort().join(',');
  if (canCountEncounter) {
    const seen = new Set();
    for (const p of data) {
      if (!p.puuid || !isKnownPlayerName(p.name) || seen.has(p.puuid)) continue;
      if (selfPuuid && p.puuid === selfPuuid) continue;
      seen.add(p.puuid);
      addEncounter(p.puuid, p.name, _currentGameKey, encounterSig);
    }
  }
  // 1.7.30: 卡片 HTML 生成统一走顶层 buildLiveCardHtml, 与无对局自己卡片预览共用。
  const playerRow = p => buildLiveCardHtml(p, { selfPuuid, premadeGroups, benchReady });
  const isBlue = p => p.team === 100 || p.team === "100";
  const isRed = p => p.team === 200 || p.team === "200";
  // 按本局队列生成独立视图，保留原始缓存给详情筛选和同场记录。
  const scoped = data.map(liveQueueView);
  const blue = scoped.filter(isBlue), red = scoped.filter(isRed), unknown = scoped.filter(p => !isBlue(p) && !isRed(p));
  // 空位占位: 数据没到 / 人数不足时也保持 5 列形状，避免半屏空白看起来像页面坏了
  const emptySlot = () => '<div class="lp-row lp-empty"><span>等待数据</span></div>';
  // 1.7.30: 面板 HTML 生成统一走顶层 buildLiveTeamPanelHtml, 与无对局预览共用。
  const teamPanel = (list, label, cls, withExpand, withBuild) =>
    buildLiveTeamPanelHtml(list, { label, cls, withExpand, withBuild, playerRow });
  // 数据不完整时 buildLiveDecisionPanel 返回空串，避免“对局准备”占用顶部整行。
  // 双方阵容齐全时仍保留作战计划入口。
  setLiveHeadPanel(buildLiveDecisionPanel(scoped, selfPuuid));
  // 「推荐出装」只挂在自己那一队的标题栏: 挂对面没有意义, 而且两边都挂会让两个面板宽度不一致。
  const selfPlayer = selfPuuid ? data.find(p => p.puuid === selfPuuid) : null;
  const selfTeamNum = selfPlayer ? Number(selfPlayer.team) : 0;
  // 1.6.42: 「好抓」标签只贴敌方, 需要知道"我在哪一边"。拿不到 (LCU 状态失败 / 自己不在名单)
  // 就写 0 —— isEnemyPlayer 会因此全判 false, 标签整批不出现, 而不是给全十个人乱贴。
  window._poroSelfTeam = selfTeamNum || 0;
  // 1.6.61: 分工表不再在页面里铺整张卡 —— 它会挤压战绩区, 而且进对局后根本发不了
  // 选人聊天, 展示出来纯占地方。评级仍在后台算好缓存, 只服务「发分工表」按钮;
  // 按钮也只在选人阶段出现, 所以这里只在选人阶段才计算 (进对局后一次都不跑)。
  const isChampSelect = window._gameflowPhase === 'ChampSelect';
  if (isChampSelect && typeof PoroDuty !== 'undefined' && PoroDuty && typeof PoroDuty.build === 'function') {
    try {
      const dutyRank = PoroDuty.build(data, { selfPuuid, champName: id => champNameOf(id) });
      if (dutyRank && dutyRank.ready) window._poroDutyRank = dutyRank;
    } catch (e) { try { console.warn('[duty]', e && e.message); } catch (e2) {} }
  }
  // 1.6.62: 工具箱里那张「分工表」卡要有东西看 —— 选人阶段每次渲染顺手刷一遍预览。
  // refreshDutyPreview 自己会判元素是否存在、阶段是否还对, 在对局页等于空转。
  refreshDutyPreview();
  // 装备库没就绪时不出按钮, 避免点开是个空壳 (Data Dragon 首次加载有延迟)
  const canBuild = !!(selfPlayer && Number(selfPlayer.championId) > 0
    && typeof poroBuildEngine !== 'undefined' && poroBuildEngine && poroBuildEngine.itemDatabase);
  // 出装浮窗的上下文在这里无条件落地: 这里的 data/selfPuuid 就是刚渲染出按钮的那一份,
  // 不依赖 buildLiveDecisionPanel —— 那个函数在数据不全时会提前 return, 快照就是空的,
  // 而空快照正是"点按钮毫无反应"的来源。
  window._poroLiveCtx = { data, selfPuuid, premadeGroups };
  const pageHtml = `
    ${typeof PoroScout !== 'undefined' ? PoroScout.html(PoroScout.build(scoped, { selfPuuid, champName: id => champNameOf(id) }), { collapsed: (typeof storeGet === 'function' && storeGet('scoutCollapsed') === '1') }) : ''}
    ${enemyIntelHtml(scoped, selfPuuid)}
    <div class="lp-wrap">${teamPanel(blue, '蓝方', 'lp-blue', 'primary', canBuild && selfTeamNum === 100)}${teamPanel(red, '红方', 'lp-red', 'mirror', canBuild && selfTeamNum === 200)}${unknown.length ? teamPanel(unknown, '队伍识别中', 'lp-unknown') : ''}</div>`;
  // 轮询每 4/12s 带着同样一份数据重入: 生成的 HTML 与上一次写进 DOM 的模板一致时跳过,
  // 不再拆掉整个 DOM 重建 (重建会让全部头像重载、滚动位置归零 —— 表现为整页闪烁)。
  // 注意比对的是**上一次写进去的模板字符串**, 不能用 body.innerHTML: 紧随其后的
  // scheduleLiveRowAlignment() 会给超出的战绩行加 hidden、写 inline gap —— 落地后的 DOM
  // 和模板永远不相等, 旧实现因此每轮都判定"变了", 每 12 秒整页重建一次。
  if (pageHtml !== _livePageHtml) {
    _livePageHtml = pageHtml;
    body.innerHTML = pageHtml;
  }
  window.PoroGlacierLive?.render(data, selfPuuid, canBuild);
  // 1.6.40: 展开档位是持久化的 —— 重进对局 / 关掉重开时页面要先回到上次的档,
  // 否则「全部展开」看起来像没记住 (按钮文案同步在 syncLiveExpandButton 里做)。
  loadLiveExpandPref();
  const livePageEl = document.getElementById('page-live');
  if (livePageEl) livePageEl.classList.toggle('live-expanded', liveRecentExpanded);
  diagLiveHeadOnce();
  scheduleLiveRowAlignment();
  // F9 战报浮窗: 选人阶段为浮窗准备数据 (进对局后浮窗随时可呼出)
  pushGameLiveBoard(scoped, premadeGroups);
  // 浮窗里的技能计时条 (F11 可点): 只推"敌方 5 人的技能名 + 基础 CD", 倒计时在浮窗里算
  pushGameCdRows(data);
  updateChampSelectCounterHint(data);
  syncLiveExpandButton(true);
}

// ---------- 载入侦察折叠状态 (跨刷新保留) ----------
function toggleScoutReport(headEl) {
  const card = headEl && headEl.closest ? headEl.closest('.sr-card') : null;
  if (!card) return;
  const collapsed = card.classList.toggle('collapsed');
  const tip = headEl.querySelector('.sr-toggle');
  if (tip) tip.textContent = collapsed ? '展开' : '收起';
  try { if (typeof storeSet === 'function') storeSet('scoutCollapsed', collapsed ? '1' : ''); } catch (e) {}
}

// ---------- 分工表: 只保留「发到选人聊天」(1.6.61 起页面不再展示评级) ----------

// 1.6.62: 档位名可自定义 (工具箱里改) + 工具箱内联预览。
// 名字只影响"叫法", 阈值写死在 PoroDuty 里, 改名字不会让分档变宽松。
function fillDutyLabelInputs(obj) {
  const map = {
    top: 'dutyLabelTop', mid: 'dutyLabelMid', low: 'dutyLabelLow',
    ox: 'dutyLabelOx', zero: 'dutyLabelZero', unknown: 'dutyLabelUnknown'
  };
  for (const k in map) {
    const el = document.getElementById(map[k]);
    if (el && obj && obj[k] != null) el.value = obj[k];
  }
}
function dutyLabelsFromInputs() {
  const map = {
    top: 'dutyLabelTop', mid: 'dutyLabelMid', low: 'dutyLabelLow',
    ox: 'dutyLabelOx', zero: 'dutyLabelZero', unknown: 'dutyLabelUnknown'
  };
  const out = {};
  for (const k in map) {
    const el = document.getElementById(map[k]);
    if (el) out[k] = el.value;
  }
  return out;
}
// 边打边生效: 只改内存并重画预览, 每敲一个字就写一次 localStorage 没必要
function applyDutyLabels() {
  if (typeof PoroDuty === 'undefined' || !PoroDuty) return;
  PoroDuty.setLabels(dutyLabelsFromInputs());
  refreshDutyPreview();
}
function saveDutyLabels() {
  if (typeof PoroDuty === 'undefined' || !PoroDuty) return;
  const applied = PoroDuty.setLabels(dutyLabelsFromInputs());
  try { if (typeof storeSet === 'function') storeSet('dutyLabels', JSON.stringify(applied)); } catch (e) {}
  // 回填清洗后的值: 超长被截断、清空回默认, 得让用户看见真正生效的是什么
  fillDutyLabelInputs(applied);
  refreshDutyPreview();
}
function initDutyLabels() {
  if (typeof PoroDuty === 'undefined' || !PoroDuty) return;
  let saved = null;
  try {
    const raw = (typeof storeGet === 'function') ? storeGet('dutyLabels') : null;
    if (raw) saved = JSON.parse(raw);
  } catch (e) { saved = null; }
  const cur = (saved && typeof saved === 'object' && !Array.isArray(saved))
    ? PoroDuty.setLabels(saved)
    : PoroDuty.getLabels();
  fillDutyLabelInputs(cur);
  refreshDutyPreview();
}
function resetDutyLabels() {
  if (typeof PoroDuty === 'undefined' || !PoroDuty) return;
  const cur = PoroDuty.resetLabels();
  try { if (typeof storeSet === 'function') storeSet('dutyLabels', JSON.stringify(cur)); } catch (e) {}
  fillDutyLabelInputs(cur);
  refreshDutyPreview();
  if (typeof showToast === 'function') showToast('档位名已恢复默认', 'neutral');
}
function refreshDutyPreview() {
  const box = document.getElementById('dutyPreview');
  if (!box || typeof PoroDuty === 'undefined' || !PoroDuty) return;
  // 离开选人阶段就不算旧账: 上一局的名单留在工具箱里会被当成这局的分工
  if (window._gameflowPhase !== 'ChampSelect') {
    box.innerHTML = PoroDuty.previewHtml(null, { empty: '进入选人阶段后自动显示本局分工' });
    return;
  }
  let rank = window._poroDutyRank;
  if ((!rank || !rank.ready) && window._poroLiveCtx && window._poroLiveCtx.data) {
    try {
      rank = PoroDuty.build(window._poroLiveCtx.data, {
        selfPuuid: window._poroLiveCtx.selfPuuid,
        champName: id => (typeof champNameOf === 'function' ? champNameOf(id) : '')
      });
      if (rank && rank.ready) window._poroDutyRank = rank;
    } catch (e) {}
  }
  box.innerHTML = PoroDuty.previewHtml((rank && rank.ready) ? rank : null, { empty: '战绩还在加载，几秒后会自动出现' });
}

function dutyTextNow() {
  let rank = window._poroDutyRank;
  // 选人阶段首屏战绩可能还没拉完, 那时缓存是空的 —— 点按钮时用同一份 10 人数据现场补算一次,
  // 而不是直接弹"还没有可发送的评级"让人再点一遍。窗口只在页面渲染时落地, 不额外发请求。
  if ((!rank || !rank.ready || !rank.chatText)
    && typeof PoroDuty !== 'undefined' && window._poroLiveCtx && window._poroLiveCtx.data) {
    try {
      rank = PoroDuty.build(window._poroLiveCtx.data, {
        selfPuuid: window._poroLiveCtx.selfPuuid,
        champName: id => (typeof champNameOf === 'function' ? champNameOf(id) : '')
      });
      if (rank && rank.ready) window._poroDutyRank = rank;
    } catch (e) {}
  }
  if (!rank || !rank.ready || !rank.chatText) return '';
  return rank.chatText;
}

// 只做"用户点一下才发"的手动发送, 复用 chat.js 的选人房间识别与消息信封。
let _dutyChatSentFor = '';
async function sendDutyChat() {
  const text = dutyTextNow();
  if (!text) { if (typeof showToast === 'function') showToast('还没有可发送的评级', 'negative'); return; }
  if (window._gameflowPhase !== 'ChampSelect') { if (typeof showToast === 'function') showToast('只在选人阶段可用', 'negative'); return; }
  if (typeof complianceOn !== 'undefined' && complianceOn) { if (typeof showToast === 'function') showToast('合规模式已开启，不发送聊天', 'negative'); return; }
  try {
    const [convs, session, chatSelf] = await Promise.all([
      lolAPI.lcuRequest('GET', '/lol-chat/v1/conversations'),
      lolAPI.lcuRequest('GET', '/lol-champ-select/v1/session').catch(() => null),
      lolAPI.lcuRequest('GET', '/lol-chat/v1/me')
    ]);
    // 会话列表可能返回 {__error}, activeChampSelectConversation 会安全地返回 null
    let room = (typeof activeChampSelectConversation === 'function')
      ? activeChampSelectConversation(convs, session) : null;
    if (!room && _champSelectChatCid) room = { id: _champSelectChatCid };
    if (!room || !room.id) { if (typeof showToast === 'function') showToast('还没拿到选人聊天房间，稍后再试', 'negative'); return; }
    if (_dutyChatSentFor === room.id + '|' + text) { if (typeof showToast === 'function') showToast('这局已经发过了', 'neutral'); return; }
    const payload = buildLcuChatMessage(room.id, text, chatSelf, 'chat');
    if (!payload.fromId || !payload.fromPid || !payload.fromSummonerId) {
      if (typeof showToast === 'function') showToast('聊天身份还没就绪', 'negative'); return;
    }
    // 1.6.64: 消息改成一人一行。LCU 一般收换行, 但万一这版客户端把它判成非法
    // 请求, 就退回用 " ｜ " 连起来的单行版, 不能因为格式问题让人以为功能坏了。
    const post = body => lolAPI.lcuRequest('POST', `/lol-chat/v1/conversations/${encodeURIComponent(room.id)}/messages`, body);
    let r = await post(payload);
    let sentText = text;
    if (r && r.__error && text.indexOf('\n') >= 0) {
      sentText = (window._poroDutyRank && window._poroDutyRank.chatFlat) || text.split('\n').join(' ｜ ');
      if (_dutyChatSentFor === room.id + '|' + sentText) { if (typeof showToast === 'function') showToast('这局已经发过了', 'neutral'); return; }
      r = await post(buildLcuChatMessage(room.id, sentText, chatSelf, 'chat'));
      try { lolAPI.debugLog('[DUTY] multiline rejected, flat fallback'); } catch (e) {}
    }
    if (r && r.__error) { if (typeof showToast === 'function') showToast('发送失败', 'negative'); return; }
    _dutyChatSentFor = room.id + '|' + sentText;
    if (typeof showToast === 'function') showToast('分工表已发到选人聊天', 'positive');
    try { lolAPI.debugLog('[DUTY] chat sent room=' + room.id); } catch (e) {}
  } catch (e) {
    try { lolAPI.debugLog('[DUTY] send ' + (e && e.message)); } catch (e2) {}
    if (typeof showToast === 'function') showToast('发送失败', 'negative');
  }
}

// 1.6.67: 选人阶段快捷键 (默认 Ctrl+Shift+D) 一键发分工表。
// 主进程只在 ChampSelect 注册这个键, 阶段判断仍是双保险 (热键注册与阶段切换之间有几十毫秒窗口)。
// 刚进选人就按的情况, 缓存可能还没算好 —— 先驱动一次实时页刷新把 10 人战绩拉齐, 再发。
async function sendDutyChatByHotkey() {
  if (window._gameflowPhase !== 'ChampSelect') {
    if (typeof showToast === 'function') showToast('只在选人阶段可用', 'negative');
    return;
  }
  const cached = window._poroDutyRank;
  if (!cached || !cached.ready) {
    if (typeof showToast === 'function') showToast('正在拉取本局战绩…', 'neutral');
    try { if (typeof updateLivePage === 'function') await updateLivePage('ChampSelect'); } catch (e) {}
  }
  await sendDutyChat();
}

if (window.lolAPI && lolAPI.onDutyShortcut) {
  lolAPI.onDutyShortcut(() => {
    try { lolAPI.debugLog('[DUTY] hotkey fired'); } catch (e) {}
    sendDutyChatByHotkey();
  });
}

// ---------- 浮窗技能计时: 推"敌方 5 人 + 基础 CD" ----------
let _gameCdKey = '';
function pushGameCdRows(data) {
  if (typeof PoroCd === 'undefined' || !lolAPI.gameLivePushCd) return;
  const phase = window._gameflowPhase;
  if (!['InProgress', 'GameStart', 'ChampSelect'].includes(phase)) return;
  if (!Array.isArray(data) || !data.length) return;
  const self = data.find(p => p.puuid && p.puuid === window._myPuuid);
  const selfTeam = self ? Number(self.team) : 0;
  if (!selfTeam) return;
  try {
    ensureChampMap();
    const rows = PoroCd.rowsFor(data, {
      selfTeam,
      // champOfLive 给的是精简对象 (id/name), 大招 CD 要从 DDragon 的完整条目里取
      champOf: id => {
        const c = champOfLive(id);
        if (!c) return null;
        const full = allChampions && allChampions[c.id];
        return full ? Object.assign({}, c, { champion: full }) : c;
      }
    });
    const key = String(window.poroSession?.snapshot?.().generation) + JSON.stringify(rows.map(r => [r.key, r.champKey, r.spells.map(s => s.name + ':' + s.cd).join('|'), r.ult.cd]));
    if (key === _gameCdKey) return;
    _gameCdKey = key;
    lolAPI.gameLivePushCd({ rows });
  } catch (e) {
    try { lolAPI.debugLog('[GAME CD] push error: ' + (e?.message || e)); } catch (e2) {}
  }
}

if (typeof window?.addEventListener === 'function') {
  window.addEventListener('resize', scheduleLiveRowAlignment);
}
// ---------- F9 对局战报浮窗: 数据准备 (推送紧凑版 10 人摘要) ----------
let _gameLiveBoardKey = '';
function pushGameLiveBoard(data, premadeGroups) {
  if (window._gameflowPhase !== 'InProgress' && window._gameflowPhase !== 'GameStart' && window._gameflowPhase !== 'ChampSelect') return;
  if (!lolAPI.gameLivePush || !Array.isArray(data) || !data.length) return;
  try {
    // premadeGroups 是 puuid -> gid (gid 形态不定), 按首次出现顺序编成 开黑1/开黑2
    const groupLabel = {};
    let gi = 0;
    for (const p of data) {
      const gid = premadeGroups && p.puuid ? premadeGroups[p.puuid] : null;
      if (!gid) continue;
      if (!groupLabel[gid]) groupLabel[gid] = '开黑' + (++gi);
    }
    ensureChampMap();
    const players = data.map(p => {
      const c = champOfLive(p.championId);
      const wins = p.recent.filter(r => r.win === true || r.win === 'Win').length;
      const flash = p.flashPreference
        ? (p.flashPreference.inconsistent ? '闪现混乱' : (p.flashPreference.preferred || (p.flashPreference.d ? 'D' : 'F') || '') + '闪')
        : '';
      return {
        team: p.team === 200 || p.team === '200' ? 200 : 100,
        name: p.name || nameCache[p.puuid] || '未知',
        champKey: c ? c.id : '',
        champName: c ? c.name : '',
        isSelf: !!(p.puuid && p.puuid === (window._myPuuid || '')),
        isBot: !!p.isBot,
        games: p.recent.length,
        recent: p.recent.slice(0,10).map(r=>{
          const champ=champOfLive(r.champId);
          return {key:champ?.id,champion:champ?.name,mode:r.mode,same:!!r.champId && +r.champId===+p.championId,
            win:r.win===true || r.win==='Win', k:r.k,d:r.d,a:r.a,cs:r.cs,dur:r.dur};
        }),
        wins,
        k: p.recent.reduce((s, r) => s + r.k, 0),
        d: p.recent.reduce((s, r) => s + r.d, 0),
        a: p.recent.reduce((s, r) => s + r.a, 0),
        flash, rank: p.rank || '',
        premade: p.puuid && groupLabel[premadeGroups && premadeGroups[p.puuid]] || ''
      };
    });
    let extra={};
    try{extra=window.PoroRoutes?.snapshot(data,premadeGroups)||{}}catch(e){console.warn('战报附加信息不可用',e?.message)}
    const key = JSON.stringify([window.poroSession?.snapshot?.().generation,players,extra,typeof version !== 'undefined' ? version : '']);
    if (key === _gameLiveBoardKey) return;   // 数据没变不重复推
    _gameLiveBoardKey = key;
    lolAPI.gameLivePush({ players, ...extra, ddragonVersion: (typeof version !== 'undefined' && version) || '' });
  } catch (e) { try { lolAPI.debugLog('[GAME LIVE] push error: ' + (e?.message || e)); } catch (e2) {} }
}

// Build advice is fetched only after a click. Reuse the same recommendation
// paths, including compliance settings, as the main live page.
async function answerHudBuild(id) {
  const token=window.poroSession?.token?.();
  const ctx=liveBuildContext();
  const self=ctx?.data?.find(p=>p.puuid && p.puuid===(ctx.selfPuuid || window._myPuuid));
  const send=data=>window.lolAPI.sendLiveBuild(id,data);
  if (!self?.championId || window._gameflowPhase!=='InProgress')return send(null);
  const own=ctx.data.filter(p=>+p.team===+self.team);
  const enemy=ctx.data.filter(p=>+p.team!==+self.team);
  let plans=window.PoroRoutes?.preferred(self,own,enemy);
  if(!plans){
    const remote=await liveRealBuildPlans(self);
    plans=window.PoroRoutes?.preferred(self,own,enemy) || remote || liveBuildPlans(self,own,enemy);
  }
  if ((token && !window.poroSession.isCurrent(token)) || window._gameflowPhase!=='InProgress')return;
  if (!plans || (plans.real && typeof complianceOn!=='undefined' && complianceOn))return send(null);
  const routes=['aggressive','balanced','defensive'].map((key,i)=>({
    label:plans.labels?.[key] || ['进攻','均衡','防守'][i],
    active:key===(plans.activeKey||'balanced'),
    items:(plans.builds[key]?.items||[]).map(it=>{
      const item=typeof allItems!=='undefined' && allItems[it.id];
      const summary=String(item?.plaintext || item?.description || '').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim().slice(0,140);
      return {id:it.id,name:it.name || item?.name,gold:item?.gold?.total || it.cost,summary};
    })
  })).filter(r=>r.items.length);
  const champ=champOfLive(self.championId);
  return send({champion:champ?.name || plans.champion,championKey:champ?.id,real:!!plans.real,routes});
}
if (typeof window !== 'undefined' && typeof window.lolAPI?.onLiveBuildRequest==='function') {
  window.lolAPI.onLiveBuildRequest(id=>answerHudBuild(id).catch(()=>window.lolAPI.sendLiveBuild(id,null)));
}

// ---------- 选人克制提醒: 我的锁定英雄 vs 敌方已锁定英雄 ----------
let _counterHintKey = '';
function updateChampSelectCounterHint(data) {
  if (window._gameflowPhase !== 'ChampSelect') return;
  const area = document.getElementById('liveGameArea');
  // 1.6.70: 克制数据只剩一个来源 —— bp-advisor 的 countersOf（克制页删掉后
  // hex.js 那份实现一并移除，两处各算一套迟早会不一致）。
  const bpApi = window.PoroBPAdvisor;
  if (!area || !bpApi || typeof bpApi.countersOf !== 'function') return;
  let strip = document.getElementById('csCounterHint');
  try {
    const me = data.find(p => p.puuid && p.puuid === window._myPuuid);
    const myChampId = me && me.championId ? +me.championId : 0;
    const enemies = data
      .filter(p => p.championId && p.team !== (me ? me.team : null))
      .map(p => +p.championId);
    if (!myChampId || !enemies.length) {
      if (strip) strip.remove();
      _counterHintKey = '';
      return;
    }
    const key = myChampId + ':' + enemies.slice().sort((a, b) => a - b).join(',');
    if (key === _counterHintKey && strip) return;
    _counterHintKey = key;
    ensureChampMap();
    const cData = bpApi.countersOf(myChampId);
    const pick = list => (list || [])
      .filter(t => enemies.includes(+t.id))
      .slice(0, 4)
      .map(t => {
        const ck = champNumMap?.[String(t.id)];
        return ck ? '<span class="ch-champ">' + escapeHtml(ck.name) + ' <i>' + (t.wr * 100).toFixed(0) + '%</i></span>' : '';
      })
      .filter(Boolean);
    const bad = pick(cData ? cData.bad : []);
    const good = pick(cData ? cData.good : []);
    const myName = champNumMap?.[String(myChampId)]?.name || '';
    const html = (bad.length ? '<span class="ch-sec danger">⚠ 打不过:</span>' + bad.join('')
      + (good.length ? '<span class="ch-sec sep"></span>' : '') : '')
      + (good.length ? '<span class="ch-sec good">✦ ' + escapeHtml(myName) + ' 好打:</span>' + good.join('') : '');
    if (!html) { if (strip) strip.remove(); return; }
    if (!strip) {
      strip = document.createElement('div');
      strip.id = 'csCounterHint';
      strip.className = 'counter-hint';
      area.prepend(strip);
    }
    strip.innerHTML = html;
  } catch (e) { try { lolAPI.debugLog('[COUNTER HINT] ' + (e?.message || e)); } catch (e2) {} }
}

// ===== 1.7.30: 无对局时, 实时对局页常驻一张「自己」的卡片 =====
// 目的: 改实时卡样式时, 不用每次进游戏才能看到效果。数据来源是成长页写下的
// 自己持久缓存 (home-cache-*.json), 完全离线 —— 客户端没开、不在对局也能渲染。
// 卡片 HTML 走 buildLiveCardHtml, 与真实对局共用同一 DOM, 改 CSS 所见即所得。
async function renderIdleSelfCard(body) {
  if (!body) return false;
  const requestedAt = liveRenderToken;
  let cache = null;
  try { if (typeof readHomeSelfCache === 'function') cache = await readHomeSelfCache(false); } catch (e) {}
  // 慢返回的离线卡片不能覆盖已经进入选人或对局的名单。
  if (requestedAt !== liveRenderToken) return true;
  const s = cache && cache.s;
  const puuid = (s && s.puuid) || (() => { try { return localStorage.getItem('poro.selfPuuid') || ''; } catch (e) { return ''; } })();
  const name = s ? (s.gameName || s.displayName || s.name || '我') : '我';
  // 段位文字: 缓存 ranked 可能是带 queueMap 的 stats, 也可能直接是 queueMap
  let rank = '', tier = '';
  try {
    const rk = cache && cache.ranked;
    const qm = rk && (rk.queueMap || rk);
    const q = (typeof rankedEntryOf === 'function' && rankedEntryOf(qm)) || null;
    if (q && q.tier) {
      tier = String(q.tier).toUpperCase();
      const cn = typeof rankTierCN === 'function' ? rankTierCN(tier) : tier;
      const div = q.division && !['NA', ''].includes(q.division) ? ' ' + q.division : '';
      const lp = q.leaguePoints != null ? ' ' + q.leaguePoints + 'LP' : '';
      rank = cn + div + lp;
    }
  } catch (e) {}
  // games -> recent (自己那一行, 字段口径与 live.js 的 recent 一致)
  const recent = [];
  const behaviorSamples = [];
  const games = (cache && Array.isArray(cache.games)) ? cache.games : [];
  for (const g of games) {
    try {
      const me = (typeof findProfileParticipant === 'function') ? findProfileParticipant(g, s || { puuid }) : null;
      if (!me) continue;
      const champId = Number(me.championId) || 0;
      const mode = g.mode || '对局';
      const k = Number(me.k) || 0, d = Number(me.d) || 0, a = Number(me.a) || 0;
      if (me.wasRemake || g.wasRemake || g.remake || g.pendingSettlement) continue;
      const win = me.winKnown === false || me.compareMissing?.includes('win') ? null : liveResult(me.win);
      if (win == null) continue;
      // 首页缓存是原始对局数据；按实时对局的同一口径补算队内占比/分均CS/视野，
      // 这样 buildLivePills 才能把「伤害/承伤/参团/伤转/分均CS/视野/连胜」这些标签画出来。
      const share = (typeof teamShareOf === 'function') ? teamShareOf(g.participants, me, k, a, {
        dmg: 'dmg', tank: 'dmgTaken', gold: 'gold', kills: 'k', vision: 'visionScore'
      }) : {};
      const soloRaw = me.solo ?? me.soloKills ?? (me.challenges && me.challenges.soloKills);
      if (recent.length < 20) recent.push({
        gameId: g.gid || g.gameId || 0, champId, win, k, d, a,
        mode, ts: g.time || g.gameCreation || 0,
        queueId: Number(g.queueId) || 0,
        position: me.position || me.teamPosition || '',
        platformId: cache.platformId || '',
        cs: Number(me.cs) || 0,
        dur: Number(g.dur) || 0,
        solo: soloRaw == null ? null : (Number(soloRaw) || 0),
        ...share
      });
      if (typeof extractBehavior === 'function' && behaviorSamples.length < 30) {
        const behavior = extractBehavior(Object.assign({}, me, { win }));
        if (behavior) behaviorSamples.push({ behavior });
      }
    } catch (e) {}
  }
  // 主英雄取最近一场用过的 (没有就用 0, 卡片显示 ? 占位)
  const championId = recent.length && recent[0].champId ? recent[0].champId : 0;
  const self = {
    puuid: puuid || 'idle-self', name, championId, team: 100, rank, tier,
    position: recent.length ? recent[0].position : '',
    platformId: cache && cache.platformId || '', recent, behaviorSamples,
    flashPreference: null, recentSettled: true, __idlePreview: true
  };
  // 1.7.30: 只渲染自己的真实战绩卡。仍走真实对局同一套 5 列网格与 buildLiveCardHtml,
  // 所以卡片宽度、标签/徽章、战绩行、队头都和游戏里一致；不再画任何示例卡或空位卡。
  const selfCtx = { selfPuuid: self.puuid, premadeGroups: null, benchReady: false };
  const panelHtml = buildLiveTeamPanelHtml([self], {
    label: '我的卡片', cls: 'lp-blue', withExpand: 'primary', withBuild: false,
    fillEmpty: false, playerRow: p => buildLiveCardHtml(p, selfCtx)
  });
  const tip = '<div class="lp-idle-tip">当前不在对局中 · 这是你的战绩卡片预览，卡片尺寸与标签和游戏中一致，改完刷新即可看到效果</div>';
  body.innerHTML = tip + '<div class="lp-wrap">' + panelHtml + '</div>';
  delete body.dataset.liveKey;
  window._poroLivePlayerMap = new Map([[self.puuid, self]]);
  window._poroSelfTeam = 100;
  window.PoroGlacierLive?.idle(self);
  loadLiveExpandPref();
  const livePageEl = document.getElementById('page-live');
  if (livePageEl) livePageEl.classList.toggle('live-expanded', liveRecentExpanded);
  syncLiveExpandButton(false);
  return true;
}

async function updateLivePage(phase) {  const startedAt = performance.now();
  const body = document.getElementById("liveGameArea");
  if (!body) return;
  const gpEl = document.getElementById("gameflowPhase"); if (gpEl) gpEl.textContent = PHASE_TEXT[phase] || phase || "未知";
  if (phase !== "InProgress" && phase !== "ChampSelect" && phase !== "PRACTICETOOL" && phase !== "GameStart") {
    // 离开对局, 清除选人缓存
    champSelectParticipants = null;
    livePlayersCache.key = '';
    livePlayersCache.data = null;
    livePlayersCache.premadeGroups = null;
    livePremadeSticky.gameKey = '';
    livePremadeSticky.groups = {};
    liveRenderToken++;
    setLiveHeadPanel('');
    window._poroLiveSnapshot = null;
    window._poroCurrentDecision = '';
    closeLiveBuildPop();
    invalidateLivePageCache();
    delete body.dataset.liveKey;   // 1.5.146: 骨架 key 守卫的失效点, 新对局必须重画
    const shown = await renderIdleSelfCard(body);
    if (!shown) body.innerHTML = '<div class="meta-loading">当前不在对局中。进入游戏后此处显示: 双方阵容、玩家战绩/段位、游戏时间、大龙/小龙/Buff 倒计时</div>';
    syncLiveExpandButton(false);
    return;
  }
  // 所有阶段都显示玩家战绩; 加载界面数据未就绪时给出等待提示 (轮询会持续重试)
  try {
    await renderLiveFromGameflow(body, phase === "GameStart" ? "对局加载中, 玩家数据拉取中..." : null, phase);
  } finally {
    // 没有阵容 (加载中/出错/训练模式提示) 时不显示「展开全部战绩」，避免一个不起作用的按钮
    syncLiveExpandButton(!!body.querySelector('.lp-wrap'));
    window.poroPerf?.record('live.render', performance.now() - startedAt, { phase: phase || '' });
  }
}
const PHASE_TEXT = { None: "无", Lobby: "房间中", Matchmaking: "匹配中", ReadyCheck: "匹配确认", ChampSelect: "选人中", GameStart: "对局开始", InProgress: "对局进行中", WaitingForStats: "对局结束统计", EndOfGame: "对局结束", TerminatedInError: "异常退出" };

// ===== 1.5.76: 实时页「单场战绩详情」浮窗 =====
// 以前实时页的近期战绩卡只是"看着有信息": 想知道那局到底怎么赢/怎么输的, 只能等打完
// 再去战绩页一局一局翻。这里给每张卡挂一个详情浮窗 —— 点哪局看哪局, 不用离开当前页。
//
// 数据链复用战绩页那一套, 不另写一份渲染:
//   sgpGameSummary(platformId, gameId) → normalizeGame → resolveNames/Ranks
//   → renderOpggGameDetail (hex.js)
// 国服走 SGP, 其他服/失败回退 LCU /lol-match-history/v1/games/{gameId}。
// 渲染结果按 gameId 缓存: 同一局反复点不再打接口 (详情页一局 10 人, 请求不便宜)。
let liveMatchPopEl = null;
let _lmpSeq = 0;                          // 连续点不同卡时, 只让最后一次的结果落地
let _lmpDismissBound = false;
const liveMatchDetailCache = new Map();   // gameId -> { html, norm }
const LMP_CACHE_MAX = 40;

function ensureLiveMatchPop() {
  if (liveMatchPopEl && document.body.contains(liveMatchPopEl)) return liveMatchPopEl;
  const el = document.createElement('div');
  el.id = 'liveMatchPop';
  el.className = 'lmp';
  el.hidden = true;
  el.innerHTML = '<div class="lmp-head">'
    + '<span class="lmp-title">对局详情</span>'
    + '<span class="lmp-hint">Esc 关闭</span>'
    + '<button type="button" class="lmp-close" title="关闭">×</button>'
    + '</div><div class="lmp-body"></div>';
  el.querySelector('.lmp-close').addEventListener('click', closeLiveMatchPop);
  bindLiveMatchPopInteractions(el);
  document.body.appendChild(el);
  liveMatchPopEl = el;
  bindLiveMatchPopDismiss();
  return el;
}

// 浮窗内容是 innerHTML 贴进去的, renderOpggGameDetail 里绑在临时 holder 上的
// 标签切换 / 长图按钮监听器会随 innerHTML 一起丢失。改在固定的 .lmp-body 上
// 做一次事件委托, 内容无论重建多少次都有效。
function bindLiveMatchPopInteractions(pop) {
  const body = pop.querySelector('.lmp-body');
  if (!body || body.__lmpBound) return;
  body.__lmpBound = true;
  body.addEventListener('click', (ev) => {
    const tab = ev.target.closest && ev.target.closest('[data-tab]');
    if (tab) {
      ev.stopPropagation();
      const key = tab.dataset.tab;
      const tabs = body.querySelector('[data-ogd-tabs]');
      if (tabs) for (const b of tabs.querySelectorAll('[data-tab]')) b.classList.toggle('active', b === tab);
      for (const pane of body.querySelectorAll('.ogd-pane')) pane.classList.toggle('is-on', pane.dataset.pane === key);
      // 曲线页 display:none 时 canvas 宽度为 0, 切过来补画一次。
      const cv = body.querySelector('.ogd-pane[data-pane="' + key + '"] canvas.rv-canvas');
      if (cv && typeof cv.__poroTlPaint === 'function') cv.__poroTlPaint();
      return;
    }
    // 生成战绩长图: norm 缓存在 body 上, 不重新打接口。
    const gen = ev.target.closest && ev.target.closest('[data-gen-poster]');
    if (gen) {
      ev.stopPropagation();
      const norm = body.__lmpNorm;
      if (norm && typeof PoroMatchPoster !== 'undefined' && PoroMatchPoster && typeof PoroMatchPoster.save === 'function') {
        PoroMatchPoster.save(norm, { myPuuid: norm.__myPuuid, mode: norm.mode });
      }
      return;
    }
  });
}

function closeLiveMatchPop() {
  if (!liveMatchPopEl) return;
  liveMatchPopEl.hidden = true;
  liveMatchPopEl.classList.remove('lmp-open');
}

// 浮窗跟着被点的那张卡: 优先放右边, 右边放不下放左边, 再不行就压着卡片对齐。
// 竖向夹在视口内 —— 战绩卡可能在页面底部, 直接往下弹会被切掉一半。
function placeLiveMatchPop(el, rect) {
  const pad = 10;
  const w = el.offsetWidth || 880;
  const h = el.offsetHeight || 420;
  let left = rect.right + pad;
  if (left + w > window.innerWidth - pad) left = rect.left - w - pad;
  if (left < pad) left = Math.max(pad, window.innerWidth - w - pad);
  let top = rect.top - 40;
  if (top + h > window.innerHeight - pad) top = window.innerHeight - h - pad;
  if (top < pad) top = pad;
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(top) + 'px';
}

// 取一局的完整数据 (10 人统计), 统一成 normalizeGame 的结构
async function fetchLiveMatchNorm(gameId, platformId) {
  let pid = platformId;
  if (!pid) { try { pid = await getPlatformId(); } catch (e) { pid = ''; } }
  if (pid && isTencentPlatform(pid)) {
    try {
      const resp = await lolAPI.sgpGameSummary(pid, gameId);
      if (resp && !resp.__error) {
        const g = resp.json || resp;
        if (g && Array.isArray(g.participants) && g.participants.length) return normalizeGame(g, true);
      }
    } catch (e) { /* SGP 挂了走 LCU */ }
  }
  try {
    const d = await lolAPI.lcuRequest('GET', `/lol-match-history/v1/games/${gameId}`);
    const g = (d && d.games && d.games.games && d.games.games[0]) || d;
    if (g && Array.isArray(g.participants) && g.participants.length) return normalizeGame(g, false);
  } catch (e) { /* 两个源都没拿到 */ }
  return null;
}

async function openLiveMatchDetail(cardEl) {
  if (!cardEl) return;
  const gameId = cardEl.getAttribute('data-game-id') || '';
  if (!gameId) return;
  const platformId = cardEl.getAttribute('data-platform') || '';
  const label = cardEl.getAttribute('data-label') || '对局详情';

  const pop = ensureLiveMatchPop();
  const bodyEl = pop.querySelector('.lmp-body');
  const titleEl = pop.querySelector('.lmp-title');
  titleEl.textContent = label;
  pop.hidden = false;
  pop.classList.add('lmp-open');

  // 缓存命中: 直接贴, 不闪加载态。norm 一起还原, 长图按钮还能用。
  const cached = liveMatchDetailCache.get(gameId);
  if (cached) {
    bodyEl.innerHTML = cached.html;
    bodyEl.__lmpNorm = cached.norm;
    placeLiveMatchPop(pop, cardEl.getBoundingClientRect());
    return;
  }

  bodyEl.innerHTML = '<div class="lmp-loading">正在拉取这一局的详情…</div>';
  placeLiveMatchPop(pop, cardEl.getBoundingClientRect());
  const seq = ++_lmpSeq;
  try {
    const norm = await fetchLiveMatchNorm(gameId, platformId);
    if (seq !== _lmpSeq) return;                       // 用户已经点了别的卡
    if (!norm) { bodyEl.innerHTML = '<div class="lmp-error">这一局的详情暂时取不到（对局记录可能已过期）</div>'; return; }
    // 名字/段位: 与战绩页同源。空名字不补的话详情里会出现一排空白
    try {
      const all = (norm.participants || []).map(p => p.puuid).filter(Boolean);
      const emptyNames = (norm.participants || [])
        .filter(p => p.puuid && (!p.name || hasBrokenText(p.name))).map(p => p.puuid);
      if (emptyNames.length) {
        await resolveNames(emptyNames);
        for (const p of norm.participants) {
          if ((!p.name || hasBrokenText(p.name)) && nameCache[p.puuid]) p.name = nameCache[p.puuid];
        }
      }
      await resolveRanks(all);
    } catch (e) { /* 名字/段位缺失不影响主体统计 */ }
    if (seq !== _lmpSeq) return;
    const holder = document.createElement('div');
    renderOpggGameDetail(norm, holder);
    // 详情里有两块在浮窗场景下没意义:
    //  · 「保存战报卡」按钮 —— 它的点击是在 renderOpggGameDetail 里绑到 holder 上的,
    //    我们只取 innerHTML, 拿出来的按钮没有监听器, 点了没反应;
    //  · 「组队关系识别中…」占位 —— 它靠 applyMatchPremadeBadges 收尾, 这里没算组队,
    //    留着就是一句永远不消失的"识别中"。
    holder.querySelector('.ogd-actions')?.remove();
    holder.querySelector('[data-party-summary]')?.remove();
    const html = holder.innerHTML || '<div class="lmp-error">这一局没有可展示的数据</div>';
    // 长图按钮要 norm, 但浮窗只取 innerHTML, 把 norm 挂到缓存与 body 上供委托读取。
    norm.__myPuuid = cachedSummoner && cachedSummoner.puuid;
    liveMatchDetailCache.set(gameId, { html, norm });
    if (liveMatchDetailCache.size > LMP_CACHE_MAX) {
      liveMatchDetailCache.delete(liveMatchDetailCache.keys().next().value);
    }
    bodyEl.innerHTML = html;
    bodyEl.__lmpNorm = norm;
    placeLiveMatchPop(pop, cardEl.getBoundingClientRect());
  } catch (e) {
    if (seq !== _lmpSeq) return;
    bodyEl.innerHTML = '<div class="lmp-error">详情渲染失败: ' + escapeHtml(e && e.message ? e.message : String(e)) + '</div>';
  }
}

// Esc 关闭 + 点空白处关闭。点另一张战绩卡不算"空白" —— 那是要换一局看。
// 挂在**首次打开浮窗时**, 不做顶层副作用: 这个功能没用过就一个监听器都不该占,
// 单测里也不会因为 document 没有 addEventListener 就整个文件加载失败。
function bindLiveMatchPopDismiss() {
  if (_lmpDismissBound) return;
  _lmpDismissBound = true;
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && liveMatchPopEl && !liveMatchPopEl.hidden) closeLiveMatchPop();
  });
  document.addEventListener('mousedown', e => {
    if (!liveMatchPopEl || liveMatchPopEl.hidden) return;
    if (liveMatchPopEl.contains(e.target)) return;
    if (e.target.closest && e.target.closest('.ri-card[data-game-id]')) return;
    closeLiveMatchPop();
  });
  window.addEventListener('resize', () => closeLiveMatchPop());
}

let champNumMap = null;
let toolMsgTimer;
function toolMsg(html) {
  const node = document.getElementById("toolMsg");
  if (!node) return;
  clearTimeout(toolMsgTimer);
  node.innerHTML = html;
  toolMsgTimer = setTimeout(() => { node.textContent = ""; }, 6000);
}
function showToast(text, type) {
  const el = document.getElementById('globalToast');
  if (!el) return;
  el.textContent = text;
  el.className = 'global-toast show ' + (type || 'positive');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => { el.className = 'global-toast'; }, 3000);
}
