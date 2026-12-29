// 图标兜底：Node 测试 require 本文件时 icons.js 不在作用域（同 home.js 的守卫）。
if (typeof poroIcon !== 'function') { globalThis.poroIcon = () => '<svg class="pi"></svg>'; }

// 海克斯大乱斗强化 + 克制关系
// 由 _debug_archive/split_renderer.py 从 app.js 抽出; 依赖 utils.js 与 app.js 里的全局函数,
// 因此 index.html 中必须排在 app.js 之前加载。

// ========== 海克斯大乱斗强化 (HexBox 式自采样本库) ==========
// 样本数据: 战绩 SUMMARY 的 playerAugment1-6 (queueId 2400), 随战绩查询自动积累
// 名称/图标: CommunityDragon cherry-augments.json (zh_cn 优先)
// 内置表 (assets/augments-meta.js, 随包分发): 启动时就有名称与图标地址,
    // 不用等 CommunityDragon —— 统计卡片的强化行以前在"还没拉完/拉失败"时是空的。
    let hexAugMeta = (typeof window !== 'undefined' && window.PORO_AUG_META)
      ? Object.assign({}, window.PORO_AUG_META)
      : {};    // id -> { name, icon, rarity, key, desc }
// 离线效果描述表 (assets/augment-desc-zh.js, CommunityDragon 官方中文 + 数值):
// cherry-augments.json 只有名称/图标/稀有度, 没有效果说明; 内置这份表让战绩详情
// 离线也看得到"获得20%攻击力"这类具体数值, 不必等外网拉取。
const BUNDLED_AUG_DESC = (typeof window !== 'undefined' && window.PORO_AUG_DESC) || {};
for (const _aid of Object.keys(BUNDLED_AUG_DESC)) {
  if (!hexAugMeta[_aid]) hexAugMeta[_aid] = {};
  if (!hexAugMeta[_aid].desc) hexAugMeta[_aid].desc = BUNDLED_AUG_DESC[_aid];
}
// v2 同时保留全局统计与按英雄统计。champSeen 与 seen 分开，旧库再次读到历史对局时
// 只补英雄维度，不会把已有的全局统计重复计算。
let hexDB = { version: 2, seen: [], champSeen: [], aug: {}, champs: {} };
let _hexCollectorTimer = null;
let hexRecommendContext = { isHex: false, champId: 0, queueId: 0, checkedAt: 0, checking: false };
let _hexContextToken = 0;
let hexDataScope = 'all';
let hexBrowseStage = 'all';
// 手动选英雄(不在游戏中也能查适配海克斯): 0=未选, 否则是英雄数字 ID。
// 与 hexRecommendContext.champId(游戏内自动识别)互不覆盖: 手动优先, 进游戏自动识别时让位。
let hexManualChampId = 0;
let hexWinStats = { championId: 0, scope: 'all', loading: false, data: null, error: '', requestId: 0 };

function setHexDataScope(scope) {
  hexDataScope = scope === 'high' ? 'high' : 'all';
  storeSet('hexDataScope', hexDataScope);
  const id = hexBrowseChampion();
  hexWinStats = { championId: 0, scope: hexDataScope, loading: false, data: null, error: '', requestId: hexWinStats.requestId + 1 };
  if (id) loadHexWinStats(id, true);
  renderHexList();
}

function setHexBrowseStage(stage) {
  hexBrowseStage = ['1', '2', '3', '4'].includes(String(stage)) ? String(stage) : 'all';
  renderHexList();
}

// ---------- 手动选英雄(不在游戏中也能查适配海克斯) ----------
// 不在海克斯大乱斗对局里时, 玩家可自己选一个英雄, 查看该英雄适配的强化胜率排序。
function setHexManualChampion(id) {
  hexManualChampId = Math.max(0, Number(id) || 0);
  try { storeSet('hexManualChamp', hexManualChampId ? String(hexManualChampId) : ''); } catch (e) {}
  if (hexManualChampId && !hexRecommendContext.isHex) loadHexWinStats(hexManualChampId);
  renderHexList();
}
function clearHexManualChampion() { setHexManualChampion(0); }
// 英雄字典懒加载: 启动时 allChampions 可能还没拉取完(或没连客户端), 这里主动补一次。
// 用主进程已有的 gamedata 缓存, 不额外增加网络请求。
let hexChampDictLoading = false;
async function ensureHexChampDict() {
  ensureChampMap();
  if (champNumMap && Object.keys(champNumMap).length) return true;
  if (hexChampDictLoading) return false;
  if (!lolAPI || typeof lolAPI.getChampions !== 'function') return false;
  hexChampDictLoading = true;
  try {
    const res = await lolAPI.getChampions();
    const champs = res?.champions || {};
    if (Object.keys(champs).length) {
      allChampions = champs;
      champNumMap = {};
      // DDragon 的 name 是称号(疾风剑豪/盲僧), title 才是常用名(亚索/李青)。
      // 两个都存, 搜索时两个都能匹配。
      Object.keys(champs).forEach(k => {
        champNumMap[champs[k].key] = { id: k, name: champs[k].name, title: champs[k].title || '' };
      });
      return true;
    }
  } catch (e) {}
  finally { hexChampDictLoading = false; }
  return false;
}

// 渲染英雄选择器的候选列表(按名字/ID过滤; 字典来自 allChampions, 缺失时懒加载)
async function renderHexChampPicker(query) {
  const box = document.getElementById('hexChampHits');
  if (!box) return;
  const q = String(query || '').trim().toLowerCase();
  if (!q) { box.innerHTML = ''; box.hidden = true; return; }
  await ensureHexChampDict();
  const entries = Object.keys(champNumMap || {}).map(id => ({
    id: +id,
    name: champNumMap[id]?.name || '',
    title: champNumMap[id]?.title || '',
    key: champNumMap[id]?.id || ''
  }))
    // DDragon: name=称号(疾风剑豪), title=常用名(亚索)。两个都匹配, 用户怎么叫都能搜到。
    .filter(c => (c.name || c.title) && (
      c.name.toLowerCase().includes(q) || c.title.toLowerCase().includes(q) || String(c.id) === q
    ))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    .slice(0, 40);
  box.hidden = false;
  box.innerHTML = entries.length
    ? entries.map(c => '<button type="button" class="hex-champ-hit" data-id="' + c.id + '">' +
        (c.key ? '<img src="' + escapeHtml(champImg(c.id)) + '" alt="" onerror="this.style.display=\'none\'">' : '') +
        '<span>' + escapeHtml(c.name) + (c.title && c.title !== c.name ? ' · ' + escapeHtml(c.title) : '') + '</span></button>').join('')
    : '<div class="hex-champ-none">没有匹配的英雄</div>';
  Array.from(box.querySelectorAll('.hex-champ-hit')).forEach(btn => {
    btn.addEventListener('click', () => {
      setHexManualChampion(btn.getAttribute('data-id'));
      const input = document.getElementById('hexChampSearch');
      if (input) { input.value = ''; box.innerHTML = ''; box.hidden = true; }
    });
  });
}
const HEX_RARITY_CN = { kSilver: '白银', kGold: '黄金', kPrismatic: '棱彩', kNone: '' };

// 强化小图标 (augmentSmallIconPath) 本身是**纯白剪影 + alpha**, 直接放在白底卡片上
// 等于看不见 (实测: 64x64、opaque 像素全是 #FFFFFF)。官方 UI 的做法是给白剪影垫一个
// 稀有度色块, 这里统一成同一份色表, 战报卡与首页战绩卡共用。
const HEX_RARITY_BG = {
  '白银': '#6f7c8a',
  '黄金': '#b8892b',
  '棱彩': 'linear-gradient(135deg,#7d5bd6 0%,#3fa6c9 100%)',
  '活动': '#8a5bc9'
};

// 1.6.95: 概览「属性面板」列要的六项。数据来源经实测确认 —— 不是战报 participant 上的字段,
// 而是 SGP DETAILS 时间轴**最后一帧**的 participantFrames[participantId].championStats
// (同帧还带 currentGold/totalGold/xp/level/minionsKilled)。之前这里只取了 frames 画曲线,
// championStats 整块被丢掉, 于是被误判成"战报里没有面板数据"。
//
// 1.6.98: 照参考图改成两段式 —— 上半是「血量 / 蓝量」两条带当前值的彩色横条, 直接读同一帧的
// health/healthMax、power/powerMax (参考图取的就是最后一帧的这两个值, 不是满血上限);
// 下半是 2 列 × 3 行的图标数值网格。生命原本占网格一格, 挪去横条后网格补上攻速。
// attackSpeed 在 SGP 里是百分之一单位 (179 = 1.79), 除以 100 才是面板上的数。
// 1.7.0: 照参考图把 6 个属性图标换成彩色矢量图 (攻击橙/法强紫/护甲金/魔抗青/攻速黄/移速灰白)。
const HEX_STAT_ICON = {
  attack: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.5 3.5c-3 .1-6 1-8.4 3.4L4 14.9l1.8 1.8 3.4-3.4-1.6-1.6 1.4-1.4 1.6 1.6 7.2-7.2c.7-.7 1.6-1.1 2.7-1.2z"/><path d="M3 17l4 4-2.5.5L.5 20z"/></svg>',
  ap: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l3.2 5.6a6.6 6.6 0 1 1-6.4 0z"/><path d="M9.4 15.2a2.8 2.8 0 1 0 5.2-1.4c-.7-1-2.6-2.4-2.6-4.2-.9.9-2.9 3.2-2.6 5.6z" fill="#fff" opacity=".55"/></svg>',
  armor: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l8 3.2v5.6c0 5-3.4 9-8 10.7-4.6-1.7-8-5.7-8-10.7V5.7z"/><path d="M12 6.5l5 2v3.9c0 3-2 5.5-5 6.6-3-1.1-5-3.6-5-6.6V8.5z" fill="#fff" opacity=".35"/></svg>',
  mr: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="9"/><path d="M12 5a7 7 0 0 0 0 14z" fill="#fff" opacity=".35"/><circle cx="12" cy="12" r="4.2" fill="#fff" opacity=".5"/></svg>',
  as: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13.5 2L5 13h6l-1.5 9L19 10.5h-6.5z"/></svg>',
  ms: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 9h11a3 3 0 1 0-3-3"/><path d="M3 14h15a3 3 0 1 1-3 3"/><path d="M3 19h7"/></svg>'
};
const HEX_PANEL_FIELDS = [
  ['attackDamage', '攻击', 'attack', 'c-atk', v => String(Math.round(v))],
  ['abilityPower', '法强', 'ap', 'c-ap', v => String(Math.round(v))],
  ['armor', '护甲', 'armor', 'c-armor', v => String(Math.round(v))],
  ['magicResist', '魔抗', 'mr', 'c-mr', v => String(Math.round(v))],
  ['attackSpeed', '攻速', 'as', 'c-as', v => (v / 100).toFixed(2)],
  ['movementSpeed', '移速', 'ms', 'c-ms', v => String(Math.round(v))]
];

// SGP DETAILS 共享缓存: 概览的面板属性与「曲线 / 事件」页的时间线读的是同一份报文,
// 同一次展开只发一次请求 (之前两处各拉一次, 一份 DETAILS 动辄几 MB)。
const _sgpDetailCache = new Map();
function sgpDetailsCached(platformId, gameId) {
  const gid = gameId ? String(gameId) : '';
  if (!gid) return Promise.resolve(null);
  const key = String(platformId || '') + ':' + gid;
  if (_sgpDetailCache.has(key)) return _sgpDetailCache.get(key);
  const p = (async () => {
    try {
      if (!lolAPI || typeof lolAPI.sgpGameDetails !== 'function') return null;
      const resp = await lolAPI.sgpGameDetails(platformId, gameId);
      if (!resp || resp.__error) return null;
      return resp.json || resp;
    } catch (e) { return null; }
  })();
  _sgpDetailCache.set(key, p);
  // 失败不进缓存, 下次展开还能重试
  p.then(v => { if (!v) _sgpDetailCache.delete(key); }).catch(() => _sgpDetailCache.delete(key));
  return p;
}
if (typeof window !== 'undefined') window.poroSgpDetails = sgpDetailsCached;

async function loadHexWinStats(championId, force = false) {
  const id = Number(championId) || 0;
  if (!id || typeof lolAPI.getHexChampionAugments !== 'function') return;
  if (!force && hexWinStats.championId === id && hexWinStats.scope === hexDataScope && (hexWinStats.loading || hexWinStats.data || hexWinStats.error)) return;
  const requestId = ++hexWinStats.requestId;
  hexWinStats = { championId: id, scope: hexDataScope, loading: true, data: null, error: '', requestId };
  if (document.querySelector('.page.active')?.id === 'page-hex') renderHexList();
  try {
    const data = await lolAPI.getHexChampionAugments(id, hexDataScope);
    if (requestId !== hexWinStats.requestId || id !== hexWinStats.championId || hexDataScope !== hexWinStats.scope) return;
    if (!data || data.__error || !data.augments) throw new Error(data?.message || '暂时无法获取胜率数据');
    hexWinStats = { championId: id, scope: hexDataScope, loading: false, data, error: '', requestId };
  } catch (error) {
    if (requestId !== hexWinStats.requestId || id !== hexWinStats.championId) return;
    hexWinStats = { championId: id, scope: hexDataScope, loading: false, data: null, error: error.message, requestId };
  }
  if (document.querySelector('.page.active')?.id === 'page-hex') renderHexList();
}

// 内置表打底 + 新数据覆盖: 覆盖率只增不减。曾经这里是整体替换, 于是"网络表比内置表少"
// 的那些强化会在首页/战报卡上凭空消失 (表现为偶尔显示不出来)。
function mergeAugMeta(extra) {
  const base = (typeof window !== 'undefined' && window.PORO_AUG_META) || {};
  const out = Object.assign({}, base);
  // 逐条浅合并: 网络/缓存条目没有 local 字段, 顶层覆盖会把内置表的包内路径弄丢,
  // 前端就只能退回外网地址 (弱网 -> 空色块)。这里保留本地字段, 只覆盖同名键。
  for (const id of Object.keys(extra || {})) {
    out[id] = Object.assign({}, base[id] || {}, extra[id] || {});
    if (!out[id].desc && BUNDLED_AUG_DESC[id]) out[id].desc = BUNDLED_AUG_DESC[id];
  }
  return out;
}

// 1.6.53 起缓存里多存一个 desc（生涯海报要用）。不换 key：每次启动本来就会重新拉，
// 拉成功即覆盖旧条目；离线时旧条目只少一句描述，不影响识别。
const HEX_AUG_META_CACHE_KEY = 'poro.hexAugMeta.v1';
let _hexAugFetching = null;
let _hexAugLastTryAt = 0;

// 强化元数据 (id -> 名称/图标) 由强化元数据表提供 (cherry-augments)。
// 2026-09-28 教训: 用户在"重连进对局"的同时启动应用, 启动那一瞬间拉取失败,
// 而这里原本只在启动时拉一次、没有重试也没有兜底 —— 整个会话强化列表一直是空的,
// 三选一识别全程报"强化图标资料尚未加载"。现在三层防御:
//   1) 列表为空时扫描入口会自动补拉 (下方 ensureHexAugments, 带 20s 冷却);
//   2) 拉取失败时回退 localStorage 里上次成功的完整列表 (离线/断网也能识别);
//   3) 成功结果写回 localStorage, 供下次兜底。
async function loadHexAugments(force = false) {
  const now = Date.now();
  // 冷却: 自动扫描每 ~1s 一轮, 不能把 CDN 打爆; force 只用于用户手动刷新
  if (!force && now - _hexAugLastTryAt < 20000) return Object.keys(hexAugMeta).length > 0;
  _hexAugLastTryAt = now;
  if (_hexAugFetching) return _hexAugFetching;
  _hexAugFetching = (async () => {
    const base = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global';
    const urls = [base + '/zh_cn/v1/cherry-augments.json', base + '/default/v1/cherry-augments.json'];
    for (const u of urls) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 10000);
        const r = await fetch(u, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!r.ok) continue;
        const arr = await r.json();
        const meta = {};
        for (const a of arr) {
          if (!a || a.id == null || a.id < 0) continue;
          const small = (a.augmentSmallIconPath || '').replace(/^\/lol-game-data\/assets\//i, '').toLowerCase();
          meta[a.id] = {
            name: a.nameTRA || a.augmentNameId || String(a.id),
            icon: small ? 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/' + small : '',
            rarity: HEX_RARITY_CN[a.rarity] || '',
            // 生涯海报/战绩详情的强化卡片要显示效果数值；cherry-augments.json 不含描述，
            // 留空会覆盖掉内置描述表，这里回退到同一条目的已有 desc。
            desc: a.descTRA || a.desc || a.tooltipTRA || (hexAugMeta[a.id] && hexAugMeta[a.id].desc) || '',
            key: a.augmentNameId || ''
          };
        }
        if (Object.keys(meta).length) {
          hexAugMeta = mergeAugMeta(meta);
          try { localStorage.setItem(HEX_AUG_META_CACHE_KEY, JSON.stringify(hexAugMeta)); } catch (e) {}
          return true;
        }
      } catch (e) {}
    }
    // 网络拉不到: 回退上次成功的缓存。元数据不含胜率, 陈旧一两个版本只影响
    // 少数新强化, 远好于整个会话无法识别。
    if (!Object.keys(hexAugMeta).length) {
      try {
        const cached = JSON.parse(localStorage.getItem(HEX_AUG_META_CACHE_KEY) || 'null');
        if (cached && Object.keys(cached).length) { hexAugMeta = mergeAugMeta(cached); return true; }
      } catch (e) {}
    }
    return false;
  })();
  try {
    return await _hexAugFetching;
  } finally {
    _hexAugFetching = null;
  }
}
function normalizeHexDB(db) {
  const d = db && typeof db === 'object' ? db : {};
  d.version = 2;
  d.seen = Array.isArray(d.seen) ? d.seen : [];
  d.champSeen = Array.isArray(d.champSeen) ? d.champSeen : [];
  d.aug = d.aug && typeof d.aug === 'object' ? d.aug : {};
  d.champs = d.champs && typeof d.champs === 'object' ? d.champs : {};
  return d;
}

function hexParticipantChampionId(p) {
  const raw = p?.championId ?? p?.stats?.championId ?? 0;
  const id = +raw || 0;
  return id >= 60000 ? id - 60000 : id;
}

// 从 SGP 原始战绩 JSON 中采集强化样本 (增量, 按 gameId 去重)
function collectHexAugments(rawGames) {
  try {
    hexDB = normalizeHexDB(hexDB);
    const globalSeen = new Set(hexDB.seen.map(String));
    const championSeen = new Set(hexDB.champSeen.map(String));
    let dirty = false;
    for (const g of (rawGames || [])) {
      if (!g || (+g.queueId !== 2400 && g.gameMode !== 'JADE')) continue;
      const gameKey = String(g.gameId || '');
      if (!gameKey) continue;
      const addGlobal = !globalSeen.has(gameKey);
      const addChampion = !championSeen.has(gameKey);
      if (!addGlobal && !addChampion) continue;
      if (addGlobal) { hexDB.seen.push(g.gameId); globalSeen.add(gameKey); }
      if (addChampion) { hexDB.champSeen.push(g.gameId); championSeen.add(gameKey); }
      const winTeam = (g.teams || []).find(t => t.win === true || t.win === 'Win');
      for (const p of (g.participants || [])) {
        const won = p.win === true || p.win === 'Win' || (winTeam && p.teamId === winTeam.teamId);
        const augs = [...new Set([p.playerAugment1, p.playerAugment2, p.playerAugment3, p.playerAugment4, p.playerAugment5, p.playerAugment6]
          .map(Number).filter(v => v > 0))];
        for (const id of augs) {
          if (addGlobal) {
            if (!hexDB.aug[id]) hexDB.aug[id] = { g: 0, w: 0 };
            hexDB.aug[id].g++;
            if (won) hexDB.aug[id].w++;
          }
        }
        if (addChampion && augs.length) {
          const championId = hexParticipantChampionId(p);
          if (championId > 0) {
            const cs = hexDB.champs[championId] || (hexDB.champs[championId] = { g: 0, w: 0, aug: {} });
            cs.g = (+cs.g || 0) + 1;
            if (won) cs.w = (+cs.w || 0) + 1;
            cs.aug = cs.aug || {};
            for (const id of augs) {
              const as = cs.aug[id] || (cs.aug[id] = { g: 0, w: 0 });
              as.g = (+as.g || 0) + 1;
              if (won) as.w = (+as.w || 0) + 1;
            }
          }
        }
      }
      dirty = true;
    }
    if (dirty) {
      if (hexDB.seen.length > 3000) hexDB.seen = hexDB.seen.slice(-3000);
      if (hexDB.champSeen.length > 3000) hexDB.champSeen = hexDB.champSeen.slice(-3000);
      clearTimeout(_hexCollectorTimer);
      _hexCollectorTimer = setTimeout(saveHexDB, 1500);
      if (document.querySelector('.page.active')?.id === 'page-hex') renderHexList();
    }
  } catch (e) {}
}
function hexDBPath() { return (window._userDataPath || '') + '/hexdata.json'; }
async function saveHexDB() {
  try { await lolAPI.writeFile(hexDBPath(), JSON.stringify(hexDB)); } catch (e) {}
}
async function loadHexDB() {
  try {
    const c = await lolAPI.readFile(hexDBPath());
    if (c) { const d = JSON.parse(c); if (d && d.aug) hexDB = normalizeHexDB(d); }
  } catch (e) {}
}

function hexAdjustedWinRate(winRate, games, baseline, stage) {
  if (!Number.isFinite(winRate)) return null;
  const sample = Math.max(0, Number(games) || 0);
  const prior = stage === 'all' ? 1000 : 400;
  const center = Number.isFinite(baseline) ? baseline : 0.5;
  return (winRate * sample + center * prior) / (sample + prior);
}

function hexAugList(championId = 0, stage = 'all') {
  hexDB = normalizeHexDB(hexDB);
  const champ = championId > 0 ? hexDB.champs[String(championId)] : null;
  const publishedData = hexWinStats.championId === +championId ? hexWinStats.data : null;
  const stageKey = ['1', '2', '3', '4'].includes(String(stage)) ? String(stage) : 'all';
  const stageAugments = publishedData?.augmentStages?.[stageKey] || {};
  const publicAugments = stageKey === 'all' || !Object.keys(stageAugments).length
    ? (publishedData?.augments || {})
    : stageAugments;
  const ids = new Set([...Object.keys(hexAugMeta), ...Object.keys(hexDB.aug), ...Object.keys(champ?.aug || {}), ...Object.keys(publicAugments)]);
  const rows = [...ids].map(id => {
    // The bundled description table may contain newer IDs without a name.
    const meta = hexAugMeta[id] || {};
    const name = typeof meta.name === 'string' && meta.name.trim() ? meta.name : '未知 #' + id;
    const localIcon = /^assets\/aug\/\d+\.png$/.test(meta.local || '') ? meta.local : '';
    const s = hexDB.aug[id] || {};
    const globalGames = +s.g || 0;
    const own = champ?.aug?.[id];
    const heroGames = +own?.g || 0;
    const heroWins = +own?.w || 0;
    const published = publicAugments[id] || null;
    return {
      id: +id, name, icon: localIcon || meta.icon || '', rarity: meta.rarity || '',
      key: meta.key || '', games: globalGames, heroGames, heroWins,
      winRate: published && Number.isFinite(+published.winRate) ? +published.winRate : null,
      publicGames: published ? (+published.games || 0) : 0,
      pickRate: published ? (+published.pickRate || 0) : 0,
      sourceRank: published ? (+published.rank || 0) : 0,
      tier: published ? String(published.tier || '') : '',
      globalWinRate: published && Number.isFinite(+published.globalWinRate) ? +published.globalWinRate : null,
      availableStages: Array.isArray(published?.availableStages) ? published.availableStages : [],
      lift: published && Number.isFinite(+published.lift) ? +published.lift : null,
      adjustedWinRate: published ? hexAdjustedWinRate(+published.winRate, +published.games, publishedData?.baseline, stageKey) : null,
      stage: stageKey
    };
  });

  // CommunityDragon 可能同时提供通用版与 ARAM 版 ID；同名项合并成一张卡片。
  const merged = new Map();
  for (const row of rows) {
    const groupKey = String(row.name || '').trim().toLocaleLowerCase('zh-CN') || String(row.id);
    const previous = merged.get(groupKey);
    if (!previous) {
      merged.set(groupKey, Object.assign({}, row, { sourceIds: [row.id] }));
      continue;
    }
    previous.games += row.games;
    previous.heroGames += row.heroGames;
    previous.heroWins += row.heroWins;
    previous.sourceIds.push(row.id);
    // 海克斯大乱斗优先使用 ARAM 专用元数据与图标。
    const preferRow = String(row.key).startsWith('ARAM_') && !String(previous.key).startsWith('ARAM_');
    if (preferRow) Object.assign(previous, {
      id: row.id, icon: row.icon, rarity: row.rarity, key: row.key
    });
    if (Number.isFinite(row.winRate) && (!Number.isFinite(previous.winRate) || row.publicGames >= previous.publicGames)) {
      previous.winRate = row.winRate;
      previous.publicGames = row.publicGames;
      previous.pickRate = row.pickRate;
      previous.sourceRank = row.sourceRank;
      previous.tier = row.tier;
      previous.globalWinRate = row.globalWinRate;
      previous.availableStages = row.availableStages;
      previous.lift = row.lift;
      previous.adjustedWinRate = row.adjustedWinRate;
    }
  }
  return [...merged.values()].sort((a, b) =>
    Number.isFinite(b.adjustedWinRate) - Number.isFinite(a.adjustedWinRate)
      || (Number.isFinite(b.adjustedWinRate) && Number.isFinite(a.adjustedWinRate) ? b.adjustedWinRate - a.adjustedWinRate : 0)
      || (Number.isFinite(b.winRate) && Number.isFinite(a.winRate) ? b.winRate - a.winRate : 0)
      || b.publicGames - a.publicGames
      || b.heroGames - a.heroGames
      || b.games - a.games
      || a.name.localeCompare(b.name, 'zh-CN'));
}

function hexSelectedChampion(session) {
  if (!session) return 0;
  const mine = (session.myTeam || []).find(p => p && (p.cellId === session.localPlayerCellId || (window._myPuuid && p.puuid === window._myPuuid)));
  let id = +(mine?.championId || mine?.championPickIntent || 0);
  if (!id && Array.isArray(session.actions)) {
    const actions = session.actions.flat().filter(a => a && a.type === 'pick' && a.actorCellId === session.localPlayerCellId && +a.championId > 0);
    if (actions.length) id = +actions[actions.length - 1].championId;
  }
  return id >= 60000 ? id - 60000 : id;
}

function hexFlowChampion(flow) {
  const gameData = flow?.gameData || {};
  const rows = [
    ...(Array.isArray(gameData.playerChampionSelections) ? gameData.playerChampionSelections : []),
    ...(Array.isArray(gameData.teamOne) ? gameData.teamOne : []),
    ...(Array.isArray(gameData.teamTwo) ? gameData.teamTwo : [])
  ];
  const mine = rows.find(p => p && window._myPuuid && String(p.puuid || p.playerPuuid || '') === String(window._myPuuid));
  let id = +(mine?.championId || mine?.championPickIntent || mine?.selectedChampionId || 0);
  // 部分客户端只在 gameflow 根节点保留本地玩家选择。
  if (!id) id = +(flow?.playerChampionId || gameData.playerChampionId || 0);
  return id >= 60000 ? id - 60000 : id;
}

async function updateHexRecommendationContext(session, force = false) {
  // GameStart 后 champ-select session 会被删除，此时不能用空 session 清掉刚选定的英雄。
  const generation = globalThis.window?.poroSession?.snapshot?.()?.generation;
  if (session) globalThis.window?.PoroPractice?.selection(session, generation);
  const sessionChampionId = session ? hexSelectedChampion(session) : 0;
  if (session && sessionChampionId !== hexRecommendContext.champId) {
    hexRecommendContext.champId = sessionChampionId;
    if (document.querySelector('.page.active')?.id === 'page-hex') renderHexList();
  }
  const now = Date.now();
  if (!force && (hexRecommendContext.checking || now - hexRecommendContext.checkedAt < 1800)) return;
  hexRecommendContext.checking = true;
  const token = ++_hexContextToken;
  try {
    const flow = await lolAPI.lcuRequest('GET', '/lol-gameflow/v1/session');
    if (token !== _hexContextToken) return;
    const queue = flow?.gameData?.queue || {};
    const queueId = +(queue.id || flow?.gameData?.queueId || 0);
    const mode = String(queue.gameMode || flow?.gameData?.gameMode || '').toUpperCase();
    const detail = String(queue.detailedDescription || '').toUpperCase();
    const queueText = [mode, detail, queue.name, queue.shortName, flow?.gameData?.gameMode]
      .filter(Boolean).join(' ').toUpperCase();
    hexRecommendContext.queueId = queueId;
    if (queueId && (!flow.phase || flow.phase === 'ChampSelect')) {
      globalThis.window?.PoroPractice?.queue(queueId, generation);
    }
    hexRecommendContext.isHex = queueId === 2400 || /(^|[^A-Z])(KIWI_JADE|JADE|ARAM MAYHEM|MAYHEM)([^A-Z]|$)/.test(queueText)
      || queueText.includes('海克斯') || queueText.includes('海斗');
    const flowChampionId = hexFlowChampion(flow);
    if (flowChampionId && flowChampionId !== hexRecommendContext.champId) hexRecommendContext.champId = flowChampionId;
    const gameRows = [
      ...(Array.isArray(flow?.gameData?.playerChampionSelections) ? flow.gameData.playerChampionSelections : []),
      ...(Array.isArray(flow?.gameData?.teamOne) ? flow.gameData.teamOne : []),
      ...(Array.isArray(flow?.gameData?.teamTwo) ? flow.gameData.teamTwo : [])
    ];
    const localRow = gameRows.find(row => row && window._myPuuid && String(row.puuid || row.playerPuuid || '') === String(window._myPuuid));
    const flowAugments = augmentIdsFromPlayer(localRow);
    if (flowAugments.length) {
      _augmentKnownSelectedIds = flowAugments;
      _augmentCurrentStage = Math.min(4, flowAugments.length + 1);
    }
  } catch (e) {
    // 短暂读取失败时保留本局已确认状态，避免推荐卡片闪烁。
  } finally {
    if (token === _hexContextToken) {
      hexRecommendContext.checkedAt = Date.now();
      hexRecommendContext.checking = false;
      // 选人事件里的备战区按钮可能早于异步 gameflow 模式识别先渲染一帧。
      // 模式确认后主动补刷，才能在首次进入海斗选人时也加载英雄胜率。
      if (typeof benchRenderSwapButtons === 'function' && typeof _benchLastSession !== 'undefined' && _benchLastSession) {
        _benchSwapBtnsKey = '';
        benchRenderSwapButtons();
      }
      if (document.querySelector('.page.active')?.id === 'page-hex') renderHexList();
    }
  }
}

function resetHexRecommendationContext() {
  _hexContextToken++;
  hexRecommendContext = { isHex: false, champId: 0, queueId: 0, checkedAt: 0, checking: false };
  hexWinStats = { championId: 0, scope: hexDataScope, loading: false, data: null, error: '', requestId: hexWinStats.requestId + 1 };
  _augmentCurrentStage = 1;
  _augmentKnownSelectedIds = [];
  _augmentLiveProbe = { checkedAt: 0, pending: null, state: null };
  if (document.querySelector('.page.active')?.id === 'page-hex') renderHexList();
  stopAugmentRecognition();
}

// ========== 对局内三选一强化识别 ==========
let _augmentScanTimer = null;
let _augmentScanBusy = false;
let _augmentScanGeneration = 0;
let _augmentScanFailures = 0;
let _augmentLastOfferKey = '';
let _augmentLayoutMisses = 0;
let _augmentShownAt = 0;
let _augmentManualPending = false;
let _augmentOfferMemory = new Map();
let _augmentOcrMemory = new Map();
let _augmentVisionMemory = new Map();
let _augmentLastPayload = null;
let _augmentOverlayHeartbeatAt = 0;
let _augmentActiveUntil = 0;             // 此刻之前保持高频扫描 (见 augmentNextScanDelay)
let _augmentNonHexStreak = 0;
let _augmentNonHexLastCheckedAt = 0;
let _augmentPausedNonHex = false;
const AUGMENT_SCAN_ACTIVE_MS = 400;
const AUGMENT_SCAN_IDLE_MS = 700;
const AUGMENT_SCAN_ACTIVE_HOLD_MS = 4000;
const AUGMENT_NON_HEX_CHECKS_TO_PAUSE = 5;
const AUGMENT_OFFER_MEMORY_MS = 6500;
const AUGMENT_LAYOUT_MISSES_TO_HIDE = 2;
// 选完卡后浮窗滞留时间下限: 降到 500ms(原 900)。接口确认已选数量增加时会走更快的
// 立即隐藏通道, 这里只兜底"接口没给强化字段"的纯视觉判定场景。
const AUGMENT_MIN_VISIBLE_MS = 500;
let _augmentCurrentStage = 1;
let _augmentKnownSelectedIds = [];
let _augmentShownSelectedCount = null;
let _augmentLiveProbe = { checkedAt: 0, pending: null, state: null };

function augmentIdsFromPlayer(player) {
  if (!player || typeof player !== 'object') return [];
  const values = [];
  for (let i = 1; i <= 6; i++) values.push(player['playerAugment' + i], player['augment' + i]);
  for (const key of ['augments', 'augmentIds', 'playerAugments']) {
    const rows = player[key];
    if (Array.isArray(rows)) for (const row of rows) values.push(typeof row === 'object' ? (row.id ?? row.augmentId) : row);
  }
  return [...new Set(values.map(Number).filter(id => Number.isInteger(id) && id > 0))];
}

function augmentStageFromLevel(level) {
  const value = Number(level) || 0;
  if (!value || value < 7) return 1;
  if (value < 11) return 2;
  if (value < 15) return 3;
  return 4;
}

async function probeLiveAugmentState(force = false) {
  const now = Date.now();
  const generation = _augmentScanGeneration;
  // 选完卡后靠 Live Client Data 的已选数量变化立即隐藏浮窗; 节流从 1200ms 降到 400ms,
  // 让"已选强化 +1"最快 0.4 秒内被发现, 而不是选完还要等 1.2 秒。这是本地 LCU 请求, 开销很小。
  if (!force && now - _augmentLiveProbe.checkedAt < 400) return _augmentLiveProbe.pending || _augmentLiveProbe.state;
  if (_augmentLiveProbe.pending) return _augmentLiveProbe.pending;
  _augmentLiveProbe.pending = (async () => {
    let itemIds = [];
    try {
      const data = await lolAPI.liveGameData();
      if (generation !== _augmentScanGeneration) return null;
      if (data && !data.__error) {
        _augmentCurrentStage = augmentStageFromLevel(data.activePlayer?.level);
        const localName = String(data.activePlayer?.summonerName || data.activePlayer?.riotIdGameName || '');
        const player = (data.allPlayers || []).find(row => row?.isActivePlayer || (localName && String(row?.summonerName || row?.riotIdGameName || '') === localName));
        const ids = augmentIdsFromPlayer(player || data.activePlayer);
        itemIds = (player?.items || data.activePlayer?.items || [])
          .map(item => Number(item?.itemID ?? item?.itemId ?? item?.id ?? item))
          .filter(id => Number.isInteger(id) && id > 0 && id !== 3340);
        if (ids.length) {
          _augmentKnownSelectedIds = ids;
          _augmentCurrentStage = Math.max(_augmentCurrentStage, Math.min(4, ids.length + 1));
        }
      }
    } catch (e) {}
    if (generation !== _augmentScanGeneration) return null;
    _augmentLiveProbe.checkedAt = Date.now();
    _augmentLiveProbe.state = { stage: _augmentCurrentStage, selectedIds: _augmentKnownSelectedIds.slice(), itemIds };
    _augmentLiveProbe.pending = null;
    return _augmentLiveProbe.state;
  })();
  return _augmentLiveProbe.pending;
}

function bestAugmentCombination(candidateId, selectedIds, published) {
  const selected = (selectedIds || []).filter(id => id !== candidateId);
  if (!selected.length) return null;
  return (published?.augmentCombinations || [])
    .filter(combo => combo.augmentIds?.includes(candidateId) && selected.some(id => combo.augmentIds.includes(id)))
    .sort((a, b) => {
      const overlapA = selected.filter(id => a.augmentIds.includes(id)).length;
      const overlapB = selected.filter(id => b.augmentIds.includes(id)).length;
      const aa = hexAdjustedWinRate(+a.winRate, +a.games, published?.baseline, 'combo') || 0;
      const bb = hexAdjustedWinRate(+b.winRate, +b.games, published?.baseline, 'combo') || 0;
      return overlapB - overlapA || bb - aa || (+b.games || 0) - (+a.games || 0);
    })[0] || null;
}

function augmentSampleConfidence(games, comboGames = 0) {
  const sample = Math.max(Number(games) || 0, Number(comboGames) || 0);
  if (sample >= 20000) return { level: 'high', label: '高可信' };
  if (sample >= 3000) return { level: 'medium', label: '中可信' };
  return { level: 'low', label: '低样本' };
}

function normalizedHexText(value) {
  return String(value || '').toLocaleLowerCase('zh-CN').replace(/[\s·:：\-—_（）()【】\[\]]+/g, '');
}

// 只有强化明确点名当前装备时才增加装备协同，避免主观职业标签覆盖真实胜率。
function augmentOwnedItemSynergy(augment, itemIds) {
  const augmentText = normalizedHexText((augment?.name || '') + (augment?.key || ''));
  if (!augmentText || !Array.isArray(itemIds) || !itemIds.length) return null;
  for (const id of itemIds) {
    const item = allItems?.[String(id)] || allItems?.[id];
    const itemName = normalizedHexText(item?.name);
    if (itemName.length >= 3 && augmentText.includes(itemName)) return { id, name: item.name };
  }
  return null;
}

function scoreAugmentRecommendation(stat, combo, context, baseline) {
  const base = Number.isFinite(stat?.adjustedWinRate)
    ? stat.adjustedWinRate
    : (Number.isFinite(stat?.winRate) ? stat.winRate : (Number.isFinite(baseline) ? baseline : 0.5));
  const comboAdjusted = combo ? hexAdjustedWinRate(+combo.winRate, +combo.games, baseline, 'combo') : null;
  // 组合样本越多权重越高，但最多只占一半，避免小样本组合推翻稳定的英雄/轮次数据。
  const comboWeight = Number.isFinite(comboAdjusted)
    ? Math.min(0.5, Math.max(0.12, (Number(combo.games) || 0) / ((Number(combo.games) || 0) + 5000) * 0.5))
    : 0;
  let score = Number.isFinite(comboAdjusted) ? base * (1 - comboWeight) + comboAdjusted * comboWeight : base;
  // 本机历史样本只做轻量校准：样本来自本机已采集战绩，先向英雄基准强收缩，且最多
  // 占推荐分 12%，绝不能让几场偶然胜负推翻数万场公开数据。
  const localGames = Math.max(0, Number(stat?.heroGames) || 0);
  const localWins = Math.max(0, Math.min(localGames, Number(stat?.heroWins) || 0));
  const localPrior = 12;
  const localAdjusted = localGames ? (localWins + (Number.isFinite(baseline) ? baseline : 0.5) * localPrior) / (localGames + localPrior) : null;
  const localWeight = Number.isFinite(localAdjusted) ? Math.min(0.12, localGames / (localGames + 20) * 0.12) : 0;
  if (localWeight) score = score * (1 - localWeight) + localAdjusted * localWeight;
  const itemSynergy = augmentOwnedItemSynergy(stat, context?.itemIds);
  if (itemSynergy) score += 0.008;
  const confidence = augmentSampleConfidence(stat?.publicGames, combo?.games);
  const reasons = [];
  if (combo && Number.isFinite(+combo.winRate)) {
    reasons.push(`与已选强化联动 ${(Number(combo.winRate) * 100).toFixed(1)}% / ${hexCompactNumber(combo.games)}场`);
  } else if (Number.isFinite(stat?.winRate)) {
    reasons.push(`第${context?.stage || stat?.stage || 1}轮英雄数据`);
  } else {
    reasons.push('暂无可靠胜率样本');
  }
  if (itemSynergy) reasons.push(`适配已装备${itemSynergy.name}`);
  if (localGames >= 3) reasons.push(`结合本机${localGames}场同英雄样本`);
  if (confidence.level === 'low' && Number.isFinite(stat?.winRate)) reasons.push('已做低样本保守修正');
  return { score, comboAdjusted, comboWeight, localAdjusted, localWeight, itemSynergy, confidence, reason: reasons.join(' · ') };
}

function augmentCandidateRows(championId) {
  const rows = hexAugList(championId);
  // 所有当前 CommunityDragon 强化都交给 OCR 做名称确认。公开胜率只影响图标冲突时的优先级，
  // 不能充当白名单，否则刚上线或样本不足的强化会永远无法被识别。
  return rows.filter(row => row.icon).map(row => ({
    id: row.id,
    name: row.name,
    icon: row.icon,
    priority: row.publicGames || 0
  }));
}
async function loadAugmentOverlayLayout() {
  try {
    const layout = await lolAPI.getAugmentOverlayLayout();
    const anchor = document.getElementById('augmentOverlayAnchor');
    const scale = document.getElementById('augmentOverlayScale');
    if (anchor) anchor.value = layout?.anchor || 'above-cards';
    if (scale) scale.value = String(layout?.scale || 1);
  } catch (e) {}
}
async function saveAugmentOverlayLayout() {
  const anchor = document.getElementById('augmentOverlayAnchor')?.value || 'above-cards';
  const scale = Number(document.getElementById('augmentOverlayScale')?.value) || 1;
  const result = await lolAPI.setAugmentOverlayLayout({ anchor, scale });
  if (result?.__error) showToast('浮窗布局保存失败: ' + result.__error, 'negative');
  else showToast('强化浮窗布局已更新', 'positive');
}

// Local decision log: visual disappearance is not evidence of a selected augment.
// 按账号作用域隔离: 国服走原键, 外服各账号独立, 不与国服强化日志串号。
function augmentJournalKey() { return (typeof accountStoreKey === 'function') ? accountStoreKey('augmentJournal') : 'augmentJournal'; }
let _augmentJournalPending = null;
function readAugmentJournal() {
  try {
    const rows = JSON.parse(typeof storeGet === 'function' ? storeGet(augmentJournalKey()) || '[]' : '[]');
    return Array.isArray(rows) ? rows.slice(0, 120) : [];
  } catch (_) { return []; }
}
function recordAugmentJournal(championId, stage, rows, selectedIds) {
  if (typeof storeSet !== 'function') return;
  const entry = {
    at: Date.now(), championId, stage, selectedBefore: selectedIds.slice(),
    choices: rows.map(r => ({ name: r.name, slot: r.slot, winRate: r.winRate, games: r.games, reason: r.reason })),
    selected: null
  };
  const journal = readAugmentJournal();
  journal.unshift(entry);
  storeSet(augmentJournalKey(), JSON.stringify(journal.slice(0, 120)));
  _augmentJournalPending = entry.at;
  renderAugmentJournal();
}
function confirmAugmentJournal(selectedIds) {
  if (!_augmentJournalPending || typeof storeSet !== 'function') return;
  const journal = readAugmentJournal();
  const entry = journal.find(r => r.at === _augmentJournalPending);
  if (!entry) return;
  const added = selectedIds.filter(id => !entry.selectedBefore.includes(id));
  if (added.length !== 1) return;
  const name = hexAugMeta[added[0]]?.name;
  if (!name || !entry.choices.some(r => r.name === name)) return;
  entry.selected = name;
  storeSet(augmentJournalKey(), JSON.stringify(journal));
  _augmentJournalPending = null;
  renderAugmentJournal();
}
function renderAugmentJournal() {
  const el = document.getElementById('augmentJournal');
  if (!el) return;
  el.innerHTML = readAugmentJournal().map(entry => '<div class="hex-context"><b>' +
    escapeHtml(champNumMap?.[String(entry.championId)]?.name || ('英雄 #' + entry.championId)) +
    ' · 第' + escapeHtml(entry.stage) + '轮</b><div>' + escapeHtml(new Date(entry.at).toLocaleString()) +
    ' · ' + escapeHtml(entry.selected ? '已确认选择：' + entry.selected : '选择未确认（可能换牌或接口未提供）') +
    '</div>' + entry.choices.slice().sort((a,b) => a.slot-b.slot).map(r => '<div>' +
      escapeHtml(['左', '中', '右'][r.slot] || '') + '：' + escapeHtml(r.name) + ' · ' +
      escapeHtml(r.reason) + ' · 样本 ' + escapeHtml(r.games) + '</div>').join('') + '</div>').join('') ||
    '<p>尚无记录。成功识别三张卡后自动保存，仅存本机，最多保留 120 次；不推测未确认的选择。</p>';
}

function hideAugmentRecommendation() {
  _augmentLastOfferKey = '';
  _augmentLayoutMisses = 0;
  _augmentShownAt = 0;
  _augmentOfferMemory.clear();
  _augmentOcrMemory.clear();
  _augmentVisionMemory.clear();
  _augmentLastPayload = null;
  window.PoroPlay?.setOffer(null);
  _augmentShownSelectedCount = null;
  if (window.lolAPI?.augmentOverlayUpdate) {
    lolAPI.augmentOverlayUpdate({ visible: false, items: [] }).catch(() => {});
  }
}

async function restoreAugmentOverlayIfNeeded() {
  if (!_augmentLastPayload || Date.now() - _augmentOverlayHeartbeatAt < 1500) return;
  const payload = _augmentLastPayload;
  const generation = _augmentScanGeneration;
  _augmentOverlayHeartbeatAt = Date.now();
  try {
    const status = window.lolAPI?.augmentOverlayStatus ? await lolAPI.augmentOverlayStatus() : null;
    if (!status?.visible && generation === _augmentScanGeneration && payload === _augmentLastPayload) await lolAPI.augmentOverlayUpdate(payload);
  } catch (e) {}
}

// 把多帧投票定下来的候选映射成浮窗要展示的 rows。
//
// 2026-09-27 从 scanCurrentAugmentOffers 抽出：这一段是「读数据 → 出展示行」的纯计算，
// 原先内联在 179 行的主流程里，是整段最难读的部分（每个字段都要过一遍样本门槛、
// 组合加成、置信度，还要按四层规则排序）。抽出来后主流程只管「取状态 → 判新 → 推浮窗」。
//
// 纯函数约定：只吃算好的数据、返回排好序的数组；不碰 DOM、不改模块状态。
// 注意 selectedIds / itemIds / winStats 都允许是 undefined —— 原实现里就是
// liveState?.xxx 和 hexWinStats.data 这种可空取值，别在调用点提前兜底。
function buildAugmentOverlayRows(detected, ctx) {
  const { all, selectedIds, itemIds, winStats, stage } = ctx;

  return detected.map(offer => {
    const stat = all.find(row => row.id === offer.id || row.name === offer.name) || {};
    const combo = bestAugmentCombination(stat.id || offer.id, selectedIds, winStats);
    const scored = scoreAugmentRecommendation(stat, combo, {
      stage,
      itemIds: itemIds || []
    }, winStats?.baseline);
    const baseline = winStats?.baseline == null ? NaN : Number(winStats.baseline);
    const hasStat = Number.isFinite(stat.winRate) || Number.isFinite(scored.comboAdjusted);
    // 属性锻造器随机碎片不在数据源里（主进程以 id=0 回传），给一句明确的说明，
    // 而不是让通用兜底文案看起来像"识别出错"。
    const isShard = !stat.id && /碎片$/.test(String(offer.name || ''));
    // “收益”统一相对当前英雄在该模式下的基准胜率计算。极小样本不展示一个看似
    // 很精确的正负数字，避免把噪声包装成结论；排序仍使用收缩后的推荐分。
    const gainReliable = hasStat && ((Number(stat.publicGames) || 0) >= 500 || (Number(combo?.games) || 0) >= 300);
    return {
      slot: offer.slot,
      name: offer.name,
      icon: offer.icon || stat.icon || '',
      winRate: Number.isFinite(stat.winRate) ? stat.winRate : null,
      adjustedWinRate: Number.isFinite(stat.adjustedWinRate) ? stat.adjustedWinRate : null,
      games: stat.publicGames || 0,
      tier: stat.tier || '',
      lift: Number.isFinite(stat.lift) ? stat.lift : null,
      comboWinRate: combo?.winRate ?? null,
      comboGames: combo?.games || 0,
      recommendationScore: scored.score,
      baselineWinRate: Number.isFinite(baseline) ? baseline : null,
      gain: gainReliable && Number.isFinite(stat.winRate) && Number.isFinite(baseline) ? stat.winRate - baseline : null,
      gainReliable,
      confidenceLevel: scored.confidence.level,
      confidenceLabel: scored.confidence.label,
      reason: isShard ? '属性碎片：无胜率数据，按出装方向选择' : scored.reason,
      itemSynergy: scored.itemSynergy?.name || '',
      confidence: offer.score || 0
    };
  }).sort((a, b) =>
    Number.isFinite(b.recommendationScore) - Number.isFinite(a.recommendationScore)
      || (Number.isFinite(a.recommendationScore) && Number.isFinite(b.recommendationScore) ? b.recommendationScore - a.recommendationScore : 0)
      || (Number.isFinite(a.winRate) && Number.isFinite(b.winRate) ? b.winRate - a.winRate : 0)
      || b.games - a.games
      || a.slot - b.slot);
}

async function scanCurrentAugmentOffers(manual = false, chain = 0) {
  if (!window.lolAPI?.recognizeAugments) return false;
  if (_augmentScanBusy) {
    if (manual) _augmentManualPending = true;
    return false;
  }
  _augmentScanBusy = true;
  const generation = _augmentScanGeneration;
  const canceled = () => generation !== _augmentScanGeneration;
  try {
    // 列表为空时先补拉再识别 —— 重连/断网窗口期启动的应用靠这里自愈
    // (loadHexAugments 内部有 20s 冷却, 不会打爆 CDN)。拉满之前本轮直接跳过:
    // 空候选进主进程只会得到"强化图标资料尚未加载", 白白计一次失败。
    if (!Object.keys(hexAugMeta).length) {
      await loadHexAugments(!!manual);
      if (Object.keys(hexAugMeta).length && document.querySelector('.page.active')?.id === 'page-hex') renderHexList();
      if (canceled()) return false;
      if (!Object.keys(hexAugMeta).length) return false;
    }
    await updateHexRecommendationContext(null, false);
    if (canceled()) return false;
    const championId = +hexRecommendContext.champId || 0;
    if (!hexRecommendContext.isHex || !championId) {
      if (manual) lolAPI.notify?.('Poro 海斗强化', '尚未识别到海克斯大乱斗或当前英雄');
      // Gameflow 在加载/重连时可能短暂返回旧队列；保持监听，下一轮自动恢复，不能永久停扫。
      return false;
    }
    if (hexWinStats.championId !== championId || (!hexWinStats.data && !hexWinStats.loading)) {
      // Statistics must not block card detection (network may take seconds).
      loadHexWinStats(championId).catch(() => {});
    }
    const liveState = await probeLiveAugmentState(manual);
    if (canceled()) return false;
    confirmAugmentJournal(liveState?.selectedIds || []);
    const stage = liveState?.stage || _augmentCurrentStage || 1;
    // Live Client Data 一旦确认已选强化数量增加，说明点击已经落地，不需要再等
    // 画面识别超时；连续视觉判定只作为没有强化字段时的兜底。
    const selectedCount = Array.isArray(liveState?.selectedIds) ? liveState.selectedIds.length : 0;
    if (_augmentLastPayload && _augmentShownSelectedCount !== null && selectedCount > _augmentShownSelectedCount) {
      hideAugmentRecommendation();
      lolAPI.debugLog?.(`[AUGMENT OVERLAY] hidden after selection count ${_augmentShownSelectedCount}->${selectedCount}`);
      return true;
    }
    const all = hexAugList(championId, String(stage));
    const result = await lolAPI.recognizeAugments(augmentCandidateRows(championId));
    if (canceled()) return false;
    if (!result || result.__error) {
      _augmentScanFailures++;
      if (manual) lolAPI.notify?.('Poro 海斗强化', result?.__error || '未能识别当前强化选项');
      return false;
    }
    // 只有卡片布局连续消失，才能判断玩家已经选完。OCR 临时失败、卡片动画和光效
    // 都不能清掉上一轮正确推荐，否则会出现“还没选完提示就消失”。
    // 旧版主进程的成功结果没有携带 layoutDetected 字段；只有明确返回 false
    // 才能判定卡片布局已经消失，不能把“字段缺失”误当成未检测到。
    if (result.layoutDetected === false) {
      _augmentLayoutMisses++;
      if (_augmentLastOfferKey && _augmentLayoutMisses >= AUGMENT_LAYOUT_MISSES_TO_HIDE && Date.now() - _augmentShownAt >= AUGMENT_MIN_VISIBLE_MS) {
        hideAugmentRecommendation();
      }
      if (manual) lolAPI.notify?.('Poro 海斗强化', '画面中未检测到三张强化卡');
      return false;
    }
    _augmentLayoutMisses = 0;
    const now = Date.now();
    _augmentActiveUntil = now + AUGMENT_SCAN_ACTIVE_HOLD_MS;   // 见到卡片版面: 接下来保持高频, 完成两帧确认
    // 后期棱彩光效会让单帧 OCR 把相似短标题串成另一个强化。OCR 与图标都要求
    // 同一槽位跨两帧同名后才入选；槽位记忆允许三张卡分帧补齐，兼顾准确率和后两轮成功率。
    for (const offer of (result.offers || [])) {
      const slot = Number(offer?.slot);
      if (!offer?.accepted || !offer?.name || slot < 0 || slot > 2) continue;
      // 单帧 vs 两帧确认分级:
      //   · 精确 OCR(完整名称/唯一说明短语命中, matchKind=exact) 与碎片卡 —— 证据充分, 单帧即确认,
      //     省掉连续两帧的抓屏+OCR(实测每轮约 1 秒, 这是"识别慢"的主因)。
      //   · 高置信视觉(vision-safe, 已过 score≥门槛 且 margin≥门槛) —— 同样单帧确认。
      //   · 模糊 OCR(形近字/缺字猜测, matchKind=fuzzy) 与其它弱视觉 —— 保持两帧, 防棱彩光效误判。
      const kind = String(offer.confirmedBy || '');
      const isExactOcr = (kind === 'ocr' || kind === 'ocr-shard' || !kind) && offer.matchKind === 'exact';
      const isShard = kind === 'ocr-shard';
      const isSafeVision = kind === 'vision-safe';
      if (kind === 'ocr' || kind === 'ocr-shard' || !kind) {
        const previous = _augmentOcrMemory.get(slot);
        const hits = previous && previous.name === offer.name && now - previous.seenAt <= AUGMENT_OFFER_MEMORY_MS ? previous.hits + 1 : 1;
        _augmentOcrMemory.set(slot, { name: offer.name, hits, seenAt: now });
        if (hits >= 2 || isExactOcr || isShard) {
          _augmentOfferMemory.set(slot, Object.assign({}, offer, { seenAt: now, confirmedBy: isExactOcr ? 'ocr-exact' : 'ocr-repeat' }));
          _augmentVisionMemory.delete(slot);
        }
      } else if (kind.startsWith('vision')) {
        const previous = _augmentVisionMemory.get(slot);
        const hits = previous && previous.name === offer.name && now - previous.seenAt <= AUGMENT_OFFER_MEMORY_MS ? previous.hits + 1 : 1;
        _augmentVisionMemory.set(slot, { name: offer.name, hits, seenAt: now });
        if (hits >= 2 || isSafeVision) _augmentOfferMemory.set(slot, Object.assign({}, offer, { seenAt: now, confirmedBy: isSafeVision ? 'vision-safe-1' : 'vision-repeat' }));
      }
    }
    for (const [slot, offer] of _augmentOfferMemory) {
      if (now - offer.seenAt > AUGMENT_OFFER_MEMORY_MS) _augmentOfferMemory.delete(slot);
    }
    for (const [slot, vote] of _augmentOcrMemory) if (now - vote.seenAt > AUGMENT_OFFER_MEMORY_MS) _augmentOcrMemory.delete(slot);
    for (const [slot, vote] of _augmentVisionMemory) if (now - vote.seenAt > AUGMENT_OFFER_MEMORY_MS) _augmentVisionMemory.delete(slot);
    const detected = [0, 1, 2].map(slot => _augmentOfferMemory.get(slot)).filter(Boolean);
    const seenTimes = detected.map(x => x.seenAt);
    const sameRound = seenTimes.length === 3 && Math.max(...seenTimes) - Math.min(...seenTimes) <= AUGMENT_OFFER_MEMORY_MS;
    // 只要求三个 slot 都有确认结果且同轮。旧版还要求 uniqueNames.size===3, 但 slot 本就
    // 一一对应三张卡; 当 OCR 把不同卡识别成同名(如三张属性碎片都叫"获得属性锻造器")或
    // 视觉把两张卡认成同一英雄时, 该门禁会误判为"没识别到"而整轮隐藏浮窗 —— 这正是
    // "刷新时偶尔消失"的根因。展示层按 slot 逐条构造, 不依赖名字互异, 故取消该限制。
    if (detected.length !== 3 || !sameRound) {
      _augmentScanFailures++;
      await restoreAugmentOverlayIfNeeded();
      // "同一槽位跨两帧同名才入选"是准确率门槛, 但两帧之间白等扫描循环的间隔
      // 纯属浪费 —— 尤其卡片刚出现的首帧, 玩家正等着结果。
      // 只要本轮已识别到至少一张卡(detected.length>0)就立刻补采一帧把确认补齐
      // (只补一次, 用 chain 防自旋): 首帧读到卡片但 hits 还不够时, 补帧能在
      // 下一帧直接满足两帧确认, 识别延迟从 ~2 轮降到 1 轮。
      // 完全没识别到卡(detected=0)时不补, 避免对布局误判的画面高频空转。
      if (detected.length > 0 && chain < 1 && generation === _augmentScanGeneration) {
        setTimeout(() => {
          if (generation !== _augmentScanGeneration) return;
          scanCurrentAugmentOffers(false, chain + 1).catch(() => {});
        }, 0);
      }
      if (manual) {
        const found = detected.map(x => x.name).filter(Boolean).join('、');
        lolAPI.notify?.('Poro 海斗强化', found ? '只识别到：' + found + '，请保持强化选择画面后重试' : '画面中未检测到三张强化卡');
      }
      return false;
    }
    _augmentScanFailures = 0;
    // 展示行的构造见前面的 buildAugmentOverlayRows() —— 这里只负责"取状态 → 判新 → 推浮窗"
    const rows = buildAugmentOverlayRows(detected, {
      all,
      selectedIds: liveState?.selectedIds,
      itemIds: liveState?.itemIds,
      winStats: hexWinStats.data,
      stage
    });
    const key = championId + ':' + rows.map(row => row.slot + '-' + row.name).join('|');
    const isNewOffer = key !== _augmentLastOfferKey;
    if (isNewOffer) recordAugmentJournal(championId, stage, rows, liveState?.selectedIds || []);
    _augmentLastOfferKey = key;
    if (isNewOffer || !_augmentShownAt) {
      _augmentShownAt = Date.now();
      _augmentShownSelectedCount = selectedCount;
    }
    ensureChampMap();
    const champion = champNumMap?.[String(championId)];
    const overlayPayload = {
      visible: true,
      champion: champion?.name || ('英雄 #' + championId),
      state: rows.some(row => !Number.isFinite(row.winRate))
        ? `第${stage}轮 · 部分选项暂无样本 · F6 重扫`
        : `第${stage}轮 · 阶段胜率${liveState?.selectedIds?.length ? ' + 已选组合' : ''} · F6 重扫`,
      items: rows
    };
    _augmentLastPayload = overlayPayload;
    window.PoroPlay?.setOffer({champ: championId, stage, gear: liveState?.itemIds || [],
      selectedBefore: liveState?.selectedIds || [], choices: rows.map(r=>({slot:r.slot,name:r.name}))});
    _augmentOverlayHeartbeatAt = Date.now();
    const overlayResult = await lolAPI.augmentOverlayUpdate(overlayPayload);
    // 卡片显示期间每 0.5 秒都会推一次同样的浮窗。原先每轮还额外查一次状态 (主进程要枚举全部顶层窗口
    // 找游戏窗口) 并写一行日志 (主进程同步写盘)。现在只在出现新推荐、手动重扫、或浮窗没显示出来时才查。
    const overlayShown = !!(overlayResult && overlayResult.visible === true);
    if (isNewOffer || manual || !overlayShown) {
      try {
        const status = window.lolAPI?.augmentOverlayStatus ? await lolAPI.augmentOverlayStatus() : overlayResult;
        lolAPI.debugLog?.('[AUGMENT OVERLAY] update result=' + JSON.stringify(overlayResult) + ' status=' + JSON.stringify(status));
      } catch (e) {
        lolAPI.debugLog?.('[AUGMENT OVERLAY] status failed: ' + e.message);
      }
    }
    if (manual || isNewOffer) {
      lolAPI.notify?.('Poro 海斗强化', '推荐：' + rows.map((row, i) => (i + 1) + '.' + row.name).join('  '));
    }
    return true;
  } catch (error) {
    _augmentScanFailures++;
    lolAPI.debugLog?.('[AUGMENT SCAN] failed: ' + (error?.stack || error?.message || String(error)));
    if (manual) lolAPI.notify?.('Poro 海斗强化', error.message || '识别失败');
    return false;
  } finally {
    if (canceled()) return;
    _augmentScanBusy = false;
    if (_augmentManualPending) {
      _augmentManualPending = false;
      setTimeout(() => scanCurrentAugmentOffers(true), 0);
    }
  }
}

// 下一轮扫描的间隔。每轮扫描都要抓一次全屏 (desktopCapturer) 并做边缘检测, 这是整局
// 最贵的持续开销, 而三选一卡片只在少数时刻出现:
//   · 活跃 (浮窗正在显示, 或最近 4 秒内见过卡片版面): 500ms, 保证两帧确认和消失判定够快
//   · 空闲 (没有卡片): 1200ms, 抓屏次数减半以上; 卡片出现后最多多等 1.2 秒就切回活跃
function augmentNextScanDelay(now = Date.now()) {
  return (_augmentLastPayload || now < _augmentActiveUntil) ? AUGMENT_SCAN_ACTIVE_MS : AUGMENT_SCAN_IDLE_MS;
}

// 当前不是海克斯大乱斗时, 识别循环没有任何意义 (每 ~2 秒白白请求一次 gameflow)。
// 连续多次(且 gameflow 数据确实更新过)确认队列不是海斗才暂停, 避免加载期读到旧队列就误停。
// 同一局内保持暂停; 离开对局阶段 (stopAugmentRecognition) 后下一局重新评估。
function augmentTrackNonHex() {
  const ctx = hexRecommendContext || {};
  if (ctx.isHex) { _augmentNonHexStreak = 0; return false; }
  if (!ctx.checkedAt || ctx.checkedAt === _augmentNonHexLastCheckedAt) return false;   // 同一份数据不重复计数
  _augmentNonHexLastCheckedAt = ctx.checkedAt;
  if (!(ctx.queueId > 0)) { _augmentNonHexStreak = 0; return false; }              // 队列未知: 不下结论
  _augmentNonHexStreak++;
  return _augmentNonHexStreak >= AUGMENT_NON_HEX_CHECKS_TO_PAUSE;
}

function pauseAugmentRecognitionForNonHex() {
  _augmentScanGeneration++;          // 作废仍在途中的扫描
  if (_augmentScanTimer) clearTimeout(_augmentScanTimer);
  _augmentScanTimer = null;
  _augmentScanBusy = false;
  _augmentPausedNonHex = true;
  lolAPI.debugLog?.('[AUGMENT SCAN] paused: queue ' + hexRecommendContext.queueId + ' is not hex');
}

function scheduleAugmentScan(delay, generation) {
  _augmentScanTimer = setTimeout(async () => {
    if (generation !== _augmentScanGeneration) return;
    try { await scanCurrentAugmentOffers(false); } catch (e) { /* 单轮失败不应中断循环 */ }
    // 扫描期间可能已被 stop / pause / 重新 start: 世代不一致说明这条链已作废。
    if (generation !== _augmentScanGeneration) return;
    if (augmentTrackNonHex()) { pauseAugmentRecognitionForNonHex(); return; }
    scheduleAugmentScan(augmentNextScanDelay(), generation);
  }, delay);
}

function startAugmentRecognition() {
  if (_augmentScanTimer || _augmentPausedNonHex) return;
  _augmentScanFailures = 0;
  _augmentNonHexStreak = 0;
  _augmentNonHexLastCheckedAt = 0;
  scheduleAugmentScan(100, _augmentScanGeneration);
}

function stopAugmentRecognition() {
  _augmentScanGeneration++;
  _augmentPausedNonHex = false;
  _augmentNonHexStreak = 0;
  _augmentNonHexLastCheckedAt = 0;
  _augmentActiveUntil = 0;
  _augmentJournalPending = null;
  _augmentKnownSelectedIds = [];
  _augmentCurrentStage = 1;
  _augmentLiveProbe = { checkedAt: 0, pending: null, state: null };
  if (_augmentScanTimer) clearTimeout(_augmentScanTimer);
  _augmentScanTimer = null;
  _augmentScanBusy = false;
  _augmentScanFailures = 0;
  _augmentManualPending = false;
  _augmentOfferMemory.clear();
  _augmentOcrMemory.clear();
  _augmentVisionMemory.clear();
  hideAugmentRecommendation();
}

function syncAugmentRecognitionForPhase(phase) {
  // 已确认本局不是海斗而暂停时, 轮询每 12 秒重复上报同一阶段, 不能借机把循环拉起来。
  if (phase === 'GameStart' || phase === 'InProgress') { if (!_augmentPausedNonHex) startAugmentRecognition(); }
  else stopAugmentRecognition();
}

if (window.lolAPI?.onAugmentShortcut) lolAPI.onAugmentShortcut(() => scanCurrentAugmentOffers(true));
setTimeout(loadAugmentOverlayLayout, 0);

function hexCompactNumber(value) {
  const n = Number(value) || 0;
  if (n >= 10000) return (n / 10000).toFixed(n >= 100000 ? 1 : 2).replace(/\.0$/, '') + '万';
  return n.toLocaleString('zh-CN');
}

function hexPercent(value, digits = 1) {
  return Number.isFinite(Number(value)) ? (Number(value) * 100).toFixed(digits) + '%' : '--';
}

function hexSpellMeta(id) {
  return Object.values(allSpells || {}).find(spell => Number(spell?.key) === Number(id)) || null;
}

function hexGuideIcon(url, title) {
  return url ? `<img src="${escapeHtml(url)}" title="${escapeHtml(title || '')}" onerror="this.style.display='none'">` : '';
}

function renderHexGuides(published) {
  const el = document.getElementById('hexGuides');
  if (!el) return;
  if (!published) {
    el.innerHTML = hexWinStats.loading ? '<div class="hex-guide-loading">正在加载出装、召唤师技能和加点数据…</div>' : '';
    return;
  }
  const champion = published.champion || {};
  const scopeLabel = published.scope === 'high' ? '高分段' : '全分段';
  const spells = (published.summoners || []).slice(0, 3).map(row => {
    const icons = row.spellIds.map(id => {
      const spell = hexSpellMeta(id);
      const url = spell ? `https://ddragon.leagueoflegends.com/cdn/${version}/img/spell/${spell.image?.full || ''}` : '';
      return hexGuideIcon(url, spell?.name || ('技能 ' + id));
    }).join('');
    return `<div class="hex-guide-row"><span class="hex-guide-icons">${icons}</span><b>${hexPercent(row.winRate)}</b><small>${hexCompactNumber(row.games)}场</small></div>`;
  }).join('') || '<span class="hex-guide-muted">暂无召唤师技能样本</span>';
  const skills = (published.skills || []).slice(0, 3).map(row =>
    `<div class="hex-guide-row"><strong>${escapeHtml(row.order.replaceAll('>', ' → '))}</strong><b>${hexPercent(row.winRate)}</b><small>${hexCompactNumber(row.games)}场</small></div>`
  ).join('') || '<span class="hex-guide-muted">暂无加点样本</span>';
  const archetypeNames = { crit: '暴击', lethality: '穿甲', ap: '法强', tank: '坦克', bruiser: '战士', onhit: '攻击特效', support: '辅助', marksman: '射手', assassin: '刺客', fighter: '战士', mage: '法师' };
  const builds = (published.builds?.filtered || []).slice(0, 4).map(row => {
    const buildIcons = (row.itemIds || []).map(id => hexGuideIcon(`https://ddragon.leagueoflegends.com/cdn/${version}/img/item/${id}.png`, allItems?.[String(id)]?.name || '')).join('');
    return `<div class="hex-build-row"><span><strong>${escapeHtml(archetypeNames[row.key] || row.key)}</strong><i>${buildIcons}</i></span><b>${hexPercent(row.winRate)}</b><small>${hexCompactNumber(row.games)}场</small></div>`;
  }).join('') || '<span class="hex-guide-muted">暂无流派样本</span>';
  const items = (published.items?.filtered?.all || []).slice(0, 8).map(row => {
    const item = allItems?.[String(row.id)] || allItems?.[row.id];
    const url = `https://ddragon.leagueoflegends.com/cdn/${version}/img/item/${row.id}.png`;
    return `<div class="hex-item" title="${escapeHtml(item?.name || ('装备 ' + row.id))} · 胜率 ${hexPercent(row.winRate)} · ${hexCompactNumber(row.games)}场">${hexGuideIcon(url, item?.name || '')}<span>${hexPercent(row.winRate)}</span></div>`;
  }).join('') || '<span class="hex-guide-muted">暂无装备样本</span>';
  const library = globalThis.PoroGlacierHeroes;
  const combos = (published.augmentCombinations || []).filter(row =>
    !library?.active() || library.reliableCombo(row, published)
  ).sort((a, b) => {
    const aa = hexAdjustedWinRate(+a.winRate, +a.games, published.baseline, 'combo') || 0;
    const bb = hexAdjustedWinRate(+b.winRate, +b.games, published.baseline, 'combo') || 0;
    return bb - aa || b.games - a.games;
  }).slice(0, 3).map(row => {
    const names = row.augmentIds.map(id => hexAugMeta[id]?.name || ('#' + id)).join(' + ');
    return `<div class="hex-combo"><span>${escapeHtml(names)}</span><b>${hexPercent(row.winRate)}</b><small>${hexCompactNumber(row.games)}场</small></div>`;
  }).join('') || '<span class="hex-guide-muted">暂无可用组合样本</span>';
  el.innerHTML = `<div class="hex-guide-card hex-guide-summary"><h4>${scopeLabel}英雄表现</h4><div class="hex-summary-value">${hexPercent(champion.winRate)} <small>胜率</small></div><p>${escapeHtml(champion.tier || '--')}级 · 排名 ${champion.rank || '--'} · KDA ${Number.isFinite(champion.kda) ? champion.kda.toFixed(2) : '--'} · ${hexCompactNumber(published.championGames)}场</p></div>
    <div class="hex-guide-card"><h4>推荐召唤师技能</h4>${spells}</div>
    <div class="hex-guide-card"><h4>技能加点顺序</h4>${skills}</div>
    <div class="hex-guide-card"><h4>海斗出装流派</h4>${builds}</div>
    <div class="hex-guide-card hex-guide-wide"><h4>高胜率装备</h4><div class="hex-items">${items}</div></div>
    <div class="hex-guide-card hex-guide-wide"><h4>高胜率强化组合</h4>${combos}</div>`;
}

function hexBrowseChampion() {
  return (hexRecommendContext.isHex && +hexRecommendContext.champId) || hexManualChampId;
}
function renderHexList(filter) {
  if (filter == null) filter = document.getElementById('hexSearch')?.value || '';
  const el = document.getElementById('hexList');
  if (!el) return;
  const context = document.getElementById('hexContext');
  const isHex = !!hexRecommendContext.isHex;
  // 手动选英雄优先: 不在游戏中也能查适配海克斯。游戏中自动识别时, 自动结果优先。
  const championId = hexBrowseChampion();
  const manualMode = !isHex && hexManualChampId > 0;
  // 没有英雄就没有数据：把统计条、数据筛选、搜索行收起来，别让一页控件
  // 围着一个空列表转。浮窗设置保留（不进游戏时正是调它的时机）。
  const hexPage = document.getElementById('page-hex');
  if (hexPage) hexPage.classList.toggle('is-idle', !championId);
  ensureChampMap();
  const champion = championId ? champNumMap?.[String(championId)] : null;
  const champStats = championId ? hexDB.champs?.[String(championId)] : null;
  if (championId && hexWinStats.championId !== championId) loadHexWinStats(championId);
  const published = hexWinStats.championId === championId ? hexWinStats.data : null;
  if (context) {
    if (!isHex && !championId) {
      context.className = 'hex-context waiting';
      context.innerHTML = '<div class="hex-context-mark">' + poroIcon('hourglass') + '</div><div><b>选择英雄查看适配强化</b><span>在下方输入英雄名，即可离线查看该英雄的强化胜率排序；进入海克斯大乱斗后会自动识别。</span></div>';
    } else if (!championId) {
      context.className = 'hex-context active';
      context.innerHTML = '<div class="hex-context-mark">' + poroIcon('sparkle') + '</div><div><b>已识别海克斯大乱斗</b><span>选择或悬停英雄后，这里会立即切换为英雄专属推荐。</span></div>';
    } else {
      const name = champion?.name || ('英雄 #' + championId);
      const image = champion ? '<img src="' + escapeHtml(champImg(champion.id)) + '" onerror="this.style.display=\'none\'">' : '<div class="hex-context-mark">' + poroIcon('sparkle') + '</div>';
      const sampleText = champStats?.g ? `你的个人历史 ${champStats.g} 场` : '尚无该英雄的个人强化记录';
      context.className = 'hex-context active';
      let sourceText = '真实对局胜率加载中…';
      if (published) sourceText = `英雄样本 ${hexCompactNumber(published.championGames)}${published.stale ? ' · 离线缓存' : ''}`;
      else if (hexWinStats.championId === championId && hexWinStats.error) sourceText = '胜率数据暂时不可用，已回退个人记录';
      const modeTag = manualMode ? '<em class="hex-manual-tag">手动查看</em>' : '';
      context.innerHTML = image + '<div><b>' + escapeHtml(name) + ' · 强化胜率排序' + modeTag + '</b><span>' + escapeHtml(sourceText) + '；' + escapeHtml(sampleText) + '。</span></div>';
    }
  }
  const all = hexAugList(championId, hexBrowseStage);
  renderHexGuides(championId ? published : null);
  window.PoroPlay?.refreshHex();
  const stats = document.getElementById('hexStats');
  if (stats) {
    const tg = all.reduce((s, a) => s + a.games, 0);
    const publicCount = all.filter(row => Number.isFinite(row.winRate)).length;
    const stageLabel = hexBrowseStage === 'all' ? '综合' : `第 ${hexBrowseStage} 轮`;
    const scopeLabel = hexDataScope === 'high' ? '高分段' : '全分段';
    stats.textContent = published
      ? `${scopeLabel} · ${stageLabel}真实胜率 ${publicCount} 个 · 版本 ${published.version || '--'} · 数据日期 ${published.dataDate || '--'}`
      : (hexWinStats.loading ? '正在加载真实对局胜率…' : `个人总使用 ${tg} 次`);
  }
  // The reader only consumes the existing metadata and published sample.
  // It never changes live recommendations, selections or overlay settings.
  const library = globalThis.PoroGlacierHeroes;
  if (library?.active() && library.renderAugments(el, all, championId, published, hexBrowseStage, filter)) return;
  if (!isHex && !championId) {
    el._poroMarkup = undefined;
    el.innerHTML = '<div class="poro-empty"><div class="poro-empty-icon" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M7 3h10M7 21h10M8 3v3.6a4 4 0 0 0 1.2 2.8L12 12l2.8-2.6A4 4 0 0 0 16 6.6V3M8 21v-3.6a4 4 0 0 1 1.2-2.8L12 12l2.8 2.6A4 4 0 0 1 16 17.4V21"></path>' +
      '</svg></div><b>选择英雄查看适配强化</b><span>在上方输入英雄名，即可离线查看该英雄的强化胜率排序。</span></div>';
    return;
  }
  if (!championId) {
    el._poroMarkup = undefined;
    el.innerHTML = '<div class="poro-empty"><div class="poro-empty-icon" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M12 3v4M12 17v4M3 12h4M17 12h4"></path><circle cx="12" cy="12" r="3.2"></circle>' +
      '</svg></div><b>请选择英雄</b><span>锁定或悬停英雄后，推荐列表会自动出现。</span></div>';
    return;
  }
  const f = filter.trim().toLowerCase();
  let list = all;
  if (f) list = list.filter(a => a.name.toLowerCase().includes(f));
  if (!list.length) {
    if (el._poroMarkup !== null || !el.childElementCount) {
      el.innerHTML = '<div class="meta-loading">没有匹配的强化</div>';
      el._poroMarkup = null;
    }
    return;
  }
  const hexMarkup = list.map((a, index) => {
    const heroLabel = a.heroGames ? `该英雄用过 ${a.heroGames} 次` : '该英雄未记录';
    const hasWinRate = Number.isFinite(a.winRate);
    const winLabel = hasWinRate ? (a.winRate * 100).toFixed(2) + '%' : '--';
    const adjustedLabel = Number.isFinite(a.adjustedWinRate) ? `可信度修正 ${(a.adjustedWinRate * 100).toFixed(2)}%` : heroLabel;
    const sampleLabel = a.publicGames ? `${hexCompactNumber(a.publicGames)}场 · 选取 ${(a.pickRate * 100).toFixed(2)}%` : heroLabel;
    return `<div class="hex-row" title="${escapeHtml(a.name)} · ${escapeHtml(heroLabel)}">
      <div class="hex-rank">${index + 1}</div>
      ${a.icon ? `<img class="hex-icon" src="${escapeHtml(a.icon)}" alt="" onerror="retryImg(this)">` : '<span class="hex-icon" aria-hidden="true"></span>'}
      <div class="hex-name">${escapeHtml(a.name)}<span class="hex-rarity">${escapeHtml(a.rarity)}</span><span class="hex-fit">${escapeHtml(adjustedLabel)}</span></div>
      <div class="hex-tier t-${escapeHtml(a.tier || '')}">${escapeHtml(a.tier || '--')}</div>
      <div class="hex-wr${hasWinRate ? '' : ' unavailable'}">${escapeHtml(winLabel)}<small>胜率</small></div>
      <div class="hex-sample">${escapeHtml(sampleLabel)}</div>
    </div>`;
  }).join('');
  if (el._poroMarkup !== hexMarkup || !el.querySelector?.('.hex-row')) {
    const pos = el.scrollTop;
    el.innerHTML = hexMarkup;
    el._poroMarkup = hexMarkup;
    el.scrollTop = pos;
  }
}
function filterHexList() { renderHexList(document.getElementById('hexSearch')?.value || ''); }

// ============ 1.6.25: 详情页多标签 (对齐 同类参考实现 的 match-card) ============
// 原来一页到底: 组队关系 + 双方队伍表 + 复盘 (异步追加), 越往下越难找东西。
// 现在拆成 概览 / 数据 / 符文 / 事件 / 曲线, 后两个由 review.js 填 (只有国服 SGP 有时间线)。
const OGD_POS_ORDER = { TOP: 0, JUNGLE: 1, MIDDLE: 2, BOTTOM: 3, UTILITY: 4 };
const ogdPosSort = (a, b) => (OGD_POS_ORDER[a.position] ?? 9) - (OGD_POS_ORDER[b.position] ?? 9);
const ogdFmtInt = v => Math.round(Number(v) || 0).toLocaleString('en-US');
const ogdFmtDec = (v, d) => (Number(v) || 0).toFixed(d == null ? 1 : d);

// 数据页: "指标 × 玩家" 矩阵。行按 基础/输出/生存/经济/视野 分组, 列是 10 名玩家。
// 每行取最优值高亮 (死亡是越低越好), 只比非 0 值 —— 全 0 的一行不该有"最佳"。
// 1.6.27: 整片黑字分不出重点, 给每组一个语义色 (沿用 --data-* 令牌, 亮/暗主题各有定义),
// 死亡行单独标红 —— 它是"越低越好"的负面指标, 跟着基础组用蓝色会误导。
const OGD_MX_GROUP_CLASS = {
  '基础': 'mx-basic',
  '输出': 'mx-out',
  '生存': 'mx-survive',
  '经济': 'mx-gold',
  '视野': 'mx-vision'
};
function ogdMatrixHtml(norm, ctx) {
  const { teams, tids, rating } = ctx;
  const teamOf = p => teams[p.teamId] || [];
  const teamSum = (p, f) => teamOf(p).reduce((s, x) => s + (Number(x[f]) || 0), 0);
  const teamKills = p => teamOf(p).reduce((s, x) => s + (Number(x.k) || 0), 0);
  const mins = p => Math.max(1, (Number(norm.dur) || 0) / 60);
  const share = (p, f) => { const t = teamSum(p, f); return t > 0 ? (Number(p[f]) || 0) / t * 100 : 0; };
  const perMin = (p, f) => (Number(p[f]) || 0) / mins(p);
  const rows = [
    ['基础', '评分', p => rating(p), v => ogdFmtDec(v, 1), 'high'],
    ['基础', 'KDA', p => (p.k + p.a) / Math.max(1, p.d), v => ogdFmtDec(v, 2), 'high'],
    ['基础', '击杀', p => p.k, ogdFmtInt, 'high'],
    ['基础', '死亡', p => p.d, ogdFmtInt, 'low'],
    ['基础', '助攻', p => p.a, ogdFmtInt, 'high'],
    ['基础', '参团率', p => { const t = teamKills(p); return t ? (p.k + p.a) / t * 100 : 0; }, v => ogdFmtInt(v) + '%', 'high'],
    ['基础', '等级', p => p.level, ogdFmtInt, 'none'],
    ['输出', '总伤害', p => p.dmg, ogdFmtInt, 'high'],
    ['输出', '分均伤害', p => perMin(p, 'dmg'), ogdFmtInt, 'high'],
    ['输出', '物理伤害', p => p.physDmg, ogdFmtInt, 'high'],
    ['输出', '魔法伤害', p => p.magicDmg, ogdFmtInt, 'high'],
    ['输出', '真实伤害', p => p.trueDmg, ogdFmtInt, 'high'],
    ['输出', '队内伤害占比', p => share(p, 'dmg'), v => ogdFmtInt(v) + '%', 'high'],
    ['生存', '承受伤害', p => p.dmgTaken, ogdFmtInt, 'none'],
    ['生存', '分均承伤', p => perMin(p, 'dmgTaken'), ogdFmtInt, 'none'],
    ['生存', '自我减免', p => p.mitigated, ogdFmtInt, 'high'],
    ['生存', '自身回复', p => p.healing, ogdFmtInt, 'none'],
    ['生存', '队友治疗', p => p.allyHeal, ogdFmtInt, 'high'],
    ['生存', '队友护盾', p => p.shielding, ogdFmtInt, 'high'],
    ['经济', '总经济', p => p.gold, ogdFmtInt, 'high'],
    ['经济', '分均经济', p => perMin(p, 'gold'), ogdFmtInt, 'high'],
    ['经济', '补刀', p => p.cs, ogdFmtInt, 'high'],
    ['经济', '分均补刀', p => perMin(p, 'cs'), v => ogdFmtDec(v, 1), 'high'],
    ['视野', '视野得分', p => p.visionScore, ogdFmtInt, 'high'],
    ['视野', '插眼', p => p.wardsPlaced, ogdFmtInt, 'high'],
    ['视野', '排眼', p => p.wardsKilled, ogdFmtInt, 'high']
  ];
  // 列序: 蓝队 → 红队, 队内按 上/野/中/下/辅
  const cols = [];
  const teamSpan = []; // 每队几列, 用来画"蓝队/红队"抬头与队分隔线
  for (const tid of tids) {
    const list = (teams[tid] || []).slice().sort(ogdPosSort);
    teamSpan.push({ tid, n: list.length });
    for (const p of list) cols.push(p);
  }
  // 第二队第一列的序号: 这一列左边加一条分隔线, 否则 10 列糊成一片分不清阵营
  const teamStarts = new Set();
  let acc = 0;
  for (const t of teamSpan) { if (acc > 0) teamStarts.add(acc); acc += t.n; }
  const myPuuid = cachedSummoner && cachedSummoner.puuid;
  const head = cols.map((p, i) => {
    const c = champNumMap[String(p.championId)];
    const cn = (c && c.name) || p.championName || String(p.championId || '');
    const cls = 'ogd-mx-col'
      + (p.puuid && p.puuid === myPuuid ? ' is-me' : '')
      + (teamStarts.has(i) ? ' is-team-start' : '');
    return `<th class="${cls}" title="${escapeHtml(getName(p))} · ${escapeHtml(cn)}">`
      + `<img class="ogd-mx-champ" src="${c ? champImg(c.id) : placeholder('?')}" onerror="this.src='${placeholder('?')}'">`
      + `<i class="ogd-mx-dot t-${p.teamId === 200 ? 'red' : 'blue'}"></i></th>`;
  }).join('');
  // 阵营抬头: 每队一条横跨其全部列的子表头, 让 5v5 的左右分组有明确边界
  // tids 可能是字符串 ("100"/"200"), 不能直接 === 200
  const teamHead = teamSpan.length
    ? `<tr class="ogd-mx-team"><th class="ogd-mx-label"></th>`
      + teamSpan.map((t, i) => {
        const isRed = Number(t.tid) === 200;
        return `<th colspan="${t.n}" class="ogd-mx-team-head t-${isRed ? 'red' : 'blue'}${i > 0 ? ' is-team-start' : ''}">`
          + `${isRed ? '红队' : '蓝队'}</th>`;
      }).join('')
      + `</tr>`
    : '';
  let lastGroup = '';
  const body = rows.map(([group, label, get, fmt, better]) => {
    const vals = cols.map(p => { try { return Number(get(p)) || 0; } catch (e) { return 0; } });
    let best = null;
    if (better !== 'none') {
      const pool = vals.filter(v => v > 0);
      if (pool.length > 1) best = better === 'low' ? Math.min(...pool) : Math.max(...pool);
      if (best != null && vals.filter(v => v === best).length === cols.length) best = null;
    }
    const groupRow = group !== lastGroup
      ? `<tr class="ogd-mx-group ${OGD_MX_GROUP_CLASS[group] || 'mx-basic'}"><td colspan="${cols.length + 1}">${group}</td></tr>` : '';
    lastGroup = group;
    const cells = cols.map((p, i) => `<td class="ogd-mx-cell${best != null && vals[i] === best ? ' is-top' : ''}${teamStarts.has(i) ? ' is-team-start' : ''}">${fmt(vals[i])}</td>`).join('');
    const rowCls = 'ogd-mx-row ' + (OGD_MX_GROUP_CLASS[group] || 'mx-basic') + (label === '死亡' ? ' mx-death' : '');
    return groupRow + `<tr class="${rowCls}"><td class="ogd-mx-label">${label}</td>${cells}</tr>`;
  }).join('');
  return `<div class="ogd-mx-wrap"><table class="ogd-matrix">
    <thead>${teamHead}<tr><th class="ogd-mx-label">指标</th>${head}</tr></thead>
    <tbody>${body}</tbody></table></div>`;
}

// 符文页: 每个玩家一张完整的符文卡 (主系 4 + 副系 2 + 属性 3), 复用悬停卡的同一份 DOM。
// 不再靠 hover 才能看到 —— 这一页就是要一次看全 10 个人的选择。
function ogdRunesHtml(norm, ctx) {
  const { teams, tids } = ctx;
  const myPuuid = cachedSummoner && cachedSummoner.puuid;
  const block = tid => {
    const list = (teams[tid] || []).slice().sort(ogdPosSort);
    if (!list.length) return '';
    const won = list.some(p => p.win);
    const cells = list.map(p => {
      const c = champNumMap[String(p.championId)];
      const cn = (c && c.name) || p.championName || '';
      let card = '';
      try { card = typeof runePageCardHtml === 'function' ? runePageCardHtml(p) : ''; } catch (e) { card = ''; }
      const empty = card ? '' : '<div class="ogd-rune-empty">该局没有符文数据</div>';
      return `<div class="ogd-rune-cell${p.puuid && p.puuid === myPuuid ? ' is-me' : ''}">
        <div class="ogd-rune-who">
          <img class="ogd-rune-champ" src="${c ? champImg(c.id) : placeholder('?')}" onerror="this.src='${placeholder('?')}'">
          <div class="ogd-rune-who-txt">
            <b>${escapeHtml(getName(p))}</b>
            <em>${escapeHtml(cn)}${p.position ? ' · ' + escapeHtml(POS_MAP[p.position] || '') : ''}</em>
          </div>
        </div>${card}${empty}
      </div>`;
    }).join('');
    return `<div class="ogd-rune-team ${won ? 'is-win' : 'is-loss'}">
      <div class="ogd-rune-teamhead"><b>${won ? '胜利' : '失败'}</b><span>${tid === '100' ? '蓝队' : '红队'}</span><em>${list.length} 人</em></div>
      <div class="ogd-rune-grid">${cells}</div>
    </div>`;
  };
  return tids.map(block).join('') || '<div class="ogd-empty">没有符文数据</div>';
}

function renderOpggGameDetail(norm, container, options) {
  // 1.6.23: 位置归一化评分, 与战绩卡/小代标签共用 utils.js 的同一套实现
  const rating = p => championRatingOf(p, norm.participants.filter(x => x && x.teamId === p.teamId));
  const teams = {};
  for (const p of norm.participants) (teams[p.teamId] = teams[p.teamId] || []).push(p);
  const tids = Object.keys(teams);
  const fmtNum = n => Number(n).toLocaleString('en-US');
  const teamKills = tid => (teams[tid] || []).reduce((s, p) => s + p.k, 0);
  const itemIcon = id => id ? `https://ddragon.leagueoflegends.com/cdn/${version}/img/item/${id}.png` : '';
  // 全场操作分数排名 + MVP(胜方最佳)/ACE(败方最佳)
  const allSorted = norm.participants.slice().sort((a, b) => rating(b) - rating(a));
  const rankMap = {}, mvpSet = {}, aceSet = {};
  const pkey = p => `${p.puuid || ''}_${p.name || ''}`;
  allSorted.forEach((p, i) => { rankMap[pkey(p)] = i + 1; });
  for (const tid of tids) {
    const list = teams[tid];
    const won = list.some(p => p.win);
    const best = list.slice().sort((a, b) => rating(b) - rating(a))[0];
    if (won) mvpSet[pkey(best)] = true; else aceSet[pkey(best)] = true;
  }
  const ordinal = n => n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n] || 'th');
  // 按位置排序 (op.gg: 上单→打野→中单→下路→辅助)
  const POS_ORDER = { TOP: 0, JUNGLE: 1, MIDDLE: 2, BOTTOM: 3, UTILITY: 4 };
  const posSort = (a, b) => (POS_ORDER[a.position] ?? 9) - (POS_ORDER[b.position] ?? 9);
  // 全场最大伤害/承伤 baseline (同类参考实现: teams.allTeamStats)
  const maxDmg = Math.max(...norm.participants.map(p => p.dmg), 1);
  const maxTaken = Math.max(...norm.participants.map(p => p.dmgTaken), 1);
  const myPuuid = cachedSummoner && cachedSummoner.puuid;
  // 档案主人 (查看他人档案时遭遇次数以其为基准)
  const ownerPuuid = (profileOverride && profileOverride.puuid) || myPuuid || null;

  // ---- 1.6.91: 概览页按参考图重排 ----
  // 占比按「占本队」算(只累加同队 5 人), 条长按「全场最高」算。
  // 旧实现把 10 人全部累加当分母, 导致每人稳定 ~10% —— 那是全场占比, 不是全队占比。
  const teamSumOf = (teamId, key) => norm.participants
    .filter(p => p && p.teamId === teamId)
    .reduce((s, p) => s + (Number(p[key]) || 0), 0);
  const teamMax = key => Math.max(...norm.participants.map(p => Number(p[key]) || 0), 1);
  const maxHeal = Math.max(...norm.participants.map(p => p.healing || 0), 1);
  // 1.6.96: 六项数据条 (伤害/承伤/治疗/视野/补刀/经济) 统一走同一列, 后三项也各有自己的
  //         「全场最高」与「本队总和」, 才能像参考图那样每条都有条长 + 占队比。
  const maxVision = teamMax('visionScore'), maxCs = teamMax('cs'), maxGold = teamMax('gold');
  // 强化词条: 只在该局真有强化时才出现整列 (大乱斗/海斗), 常规匹配不占位。
  const hasAugs = norm.participants.some(p => Array.isArray(p.augmentIds) && p.augmentIds.filter(Number).length);
  // 面板属性列: 数据只在 SGP DETAILS 时间轴里, LCU 战绩 / 实时对局浮窗不渲染该列, 避免空占位。
  const panelGid = (options && options.gameId) || norm.gid || '';
  const panelOn = !!(options && options.withTimeline && panelGid);
  // 首屏只出占位, DETAILS 拉到后整格替换 (与强化/技能图标同一套不重绘手法)
  const panelCell = idx => panelOn
    ? `<div class="ak-panel" data-panel-cell="${idx}" data-pid="${idx + 1}"><span class="ak-panel-empty">—</span></div>`
    : '';
  const augInner = p => {
    const ids = Array.isArray(p.augmentIds) ? p.augmentIds.filter(Number) : [];
    if (!ids.length) return '<span class="ak-aug-empty">—</span>';
    const meta = (typeof hexAugMeta === 'object' && hexAugMeta) || {};
    return ids.slice(0, 4).map(id => {
      const m = meta[id];
      const name = (m && m.name) || '强化加载中…';
      const icon = (m && m.icon) ? `<img src="${m.icon}" alt="" onerror="this.style.visibility='hidden'">` : '';
      const rar = (m && m.rarity) || '';
      const desc = (m && m.desc) || (BUNDLED_AUG_DESC && BUNDLED_AUG_DESC[id]) || '';
      const tip = desc ? `${name}：${desc}` : name;
      return `<div class="ak-aug${desc ? ' has-aug-desc' : ''}"${rar ? ` data-r="${escapeHtml(String(rar))}"` : ''}`
        + ` data-aug-name="${escapeHtml(name)}" data-aug-desc="${escapeHtml(desc)}" title="${escapeHtml(tip)}">`
        + `${icon}<span>${escapeHtml(name)}</span></div>`;
    }).join('');
  };
  // 参考图式数据条: 一行 = 标签 | 数值 | 占全队比, 下面一条整宽细条。六项纵向排成一列。
  // 1.6.96: 1.6.94 把「视野/补刀/经济」塞进前三行右侧, 数值被挤成「21,000 6% 视野 31」两段、
  //         条长只剩半格。用户要求照参考图改成六行竖排 —— 每项独占一行, 各有条长和占队比。
  const statBar = (label, total, max, teamTotal, kind, fmt, note) => {
    const v = Number(total) || 0;
    const w = Math.max(0, Math.min(100, v / (max || 1) * 100));
    const pctv = teamTotal ? Math.round(v / teamTotal * 100) : 0;
    const text = fmt ? fmt(v) : fmtNum(v);
    const tip = `${label} ${text} · 占全队 ${pctv}%${note ? ' · ' + note : ''}`;
    return `<div class="ak-sbar ak-sbar-${kind}" title="${tip}">`
      + `<div class="ak-sbar-top"><span class="ak-sbar-l">${label}</span>`
      + `<b class="ak-sbar-v">${text}</b><i class="ak-sbar-p">${pctv}%</i></div>`
      + `<div class="ak-sbar-t"><em style="width:${w.toFixed(1)}%"></em></div></div>`;
  };
  const kFmt = v => (v / 1000).toFixed(1) + 'k';
  // 参考图里上万的数据统一用「万」(4.2万 / 1.9万), 比 42,000 更一眼读懂; 不足一万保留原样。
  const wFmt = v => (v >= 10000 ? (v / 10000).toFixed(1) + '万' : fmtNum(v));
  // ---- 1.6.97: 能力图按参考图改成「五边形 + 五项真实数值」 ----
  // 旧版是六边形 (伤害/承伤/治疗/经济/补刀/视野) 按「本场最高」归一: 治疗/视野对非辅助
  // 常年接近 0, 六边形被压成一条线, 而且只有相对形状、没有绝对值 —— 用户反馈"数据奇怪"。
  // 参考图口径是 5 项, 每项把真实数值写在角上:
  //   参团 / 分均输出 / 分均承伤 / 输出转化 / 承伤转化
  // 「转化」= 该项占全队比 ÷ 经济占全队比 (参考图 承伤 42% ÷ 经济 19% ≈ 219%, 可复算)。
  // 形状仍按「本场最高」归一 (手里没有分位基准数据, 不编), 但设 0.12 下限, 顶点不会塌进圆心。
  const gMin = Math.max(1, (Number(norm.dur) || 0) / 60);
  const shareOf = (v, sum) => (sum ? (Number(v) || 0) / sum : 0);
  const radarVals = p => {
    const myGold = teamSumOf(p.teamId, 'gold');
    const gs = shareOf(p.gold, myGold);
    const tk = teamKills(p.teamId);
    const conv = (v, key) => (gs ? shareOf(v, teamSumOf(p.teamId, key)) / gs * 100 : 0);
    return {
      kp: tk ? (p.k + p.a) / tk * 100 : 0,
      dmgMin: (Number(p.dmg) || 0) / gMin,
      takenMin: (Number(p.dmgTaken) || 0) / gMin,
      dmgConv: conv(p.dmg, 'dmg'),
      takenConv: conv(p.dmgTaken, 'dmgTaken')
    };
  };
  const RADAR_AXES = [
    ['kp', '参团', v => Math.round(v) + '%'],
    ['dmgMin', '分均输出', v => fmtNum(Math.round(v))],
    ['takenMin', '分均承伤', v => fmtNum(Math.round(v))],
    ['dmgConv', '输出转化', v => Math.round(v) + '%'],
    ['takenConv', '承伤转化', v => Math.round(v) + '%']
  ];
  const radarMax = {};
  for (const [k] of RADAR_AXES) radarMax[k] = Math.max(...norm.participants.map(x => radarVals(x)[k] || 0), 1);
  const radarSvg = p => {
    const V = radarVals(p);
    // 1.7.0: 列宽 220→280 + 五边形 R 37→54。VBH 152/CY 74: svg 底部收进行高内,
    // 否则下角标注被 140px 行高裁掉半截 (08:59 版实测)
    // 1.7.34: 修角标被裁 —— 原 CY=74/LBL=70/R=54 使顶"参团"标签算到 y≈-4(文字上沿-15)、
    // 底"分均承伤/输出转化"数值到 y≈152.6(下沿155.6), 均超出 viewBox 0 0 280 152 被裁。
    // 改为 CY=78/LBL=58/R=50: 图形略缩, 但 5 个角标(含双行文字)全部落进 viewBox, 比例不变、CSS 190x103 不改。
    const VBW = 280, VBH = 152, CX = 140, CY = 78, R = 50, LBL = 58, N = 5;
    const pt = (i, ratio) => {
      const ang = -Math.PI / 2 + i * Math.PI * 2 / N;
      return `${(CX + Math.cos(ang) * R * ratio).toFixed(1)},${(CY + Math.sin(ang) * R * ratio).toFixed(1)}`;
    };
    const ringPts = r => RADAR_AXES.map((_, i) => pt(i, r)).join(' ');
    const poly = RADAR_AXES.map(([k], i) => pt(i, 0.12 + 0.88 * Math.min(1, (V[k] || 0) / radarMax[k]))).join(' ');
    const spokes = RADAR_AXES.map((_, i) => {
      const xy = pt(i, 1).split(',');
      return `<line class="ak-radar-spoke" x1="${CX}" y1="${CY}" x2="${xy[0]}" y2="${xy[1]}"/>`;
    }).join('');
    // 5 个角各两行: 能力名 (灰) + 数值 (亮)。上/下角居中对齐, 左右角贴边对齐。
    const labels = RADAR_AXES.map(([k, name, fmt], i) => {
      const ang = -Math.PI / 2 + i * Math.PI * 2 / N;
      const cos = Math.cos(ang), sin = Math.sin(ang);
      const x = CX + cos * LBL, y = CY + sin * LBL;
      const anchor = cos > 0.35 ? 'start' : cos < -0.35 ? 'end' : 'middle';
      const ny = sin > 0.5 ? y + 9 : sin < -0.5 ? y - 8 : y + 1;
      return `<text class="ak-radar-lbl" x="${x.toFixed(1)}" y="${ny.toFixed(1)}" text-anchor="${anchor}">${name}</text>`
        + `<text class="ak-radar-val" x="${x.toFixed(1)}" y="${(ny + 13).toFixed(1)}" text-anchor="${anchor}">${fmt(V[k] || 0)}</text>`;
    }).join('');
    return `<svg class="ak-radar" viewBox="0 0 ${VBW} ${VBH}" width="${VBW}" height="${VBH}" aria-hidden="true">`
      + `<polygon class="ak-radar-grid" points="${ringPts(1)}"/><polygon class="ak-radar-grid" points="${ringPts(0.5)}"/>${spokes}`
      + `<polygon class="ak-radar-fill" points="${poly}"/>${labels}</svg>`;
  };
  // (b) 行底成就小标签: 只用 normalizeGame 真映射了的字段, 拿不到就不显示。
  //     1.6.94: 按类型分色 —— 之前除了首杀/多杀外全是同一份灰, 一行看下去毫无区分。
  //     多杀=金 / 视野=青 / 控制=紫 / 减伤=蓝 / 治疗护盾=绿, 与数据条的语义色一致。
  const featTags = p => {
    const tags = [];
    if (p.fb) tags.push(['首杀', 'is-first']);
    const ms = p.multis || {};
    if (p.multi) tags.push([p.multi, 'is-multi']);
    else if ((ms.d || 0) > 0) tags.push([`双杀 ${ms.d}`, 'is-multi']);
    if ((p.penta || 0) > 1) tags.push([`五杀 ×${p.penta}`, 'is-penta']);
    if ((p.wardsPlaced || 0) >= 10) tags.push([`插眼 ${p.wardsPlaced}`, 'is-vision']);
    if ((p.wardsKilled || 0) >= 3) tags.push([`排眼 ${p.wardsKilled}`, 'is-vision']);
    if ((p.ccTime || 0) >= 15) tags.push([`控制 ${Math.round(p.ccTime)}s`, 'is-cc']);
    if ((p.mitigated || 0) >= 8000) tags.push([`减伤 ${fmtNum(p.mitigated)}`, 'is-mit']);
    if ((p.allyHeal || 0) >= 2000) tags.push([`治疗队友 ${fmtNum(p.allyHeal)}`, 'is-heal']);
    if ((p.shielding || 0) >= 2000) tags.push([`护盾 ${fmtNum(p.shielding)}`, 'is-heal']);
    if (!tags.length) return '';
    // 1.6.101: 标签不再自成一条横幅挂在行下方 —— 那样和 ID 区之间隔着一大块空白,
    // 看着像整行的页脚而不是这个人的信息。直接返回 span, 由 ID 区第三行收拢。
    return tags.slice(0, 5).map(([t, cls]) => `<span class="ak-feat${cls ? ' ' + cls : ''}">${escapeHtml(t)}</span>`).join('');
  };
  // (d) 1.6.93: 技能释放列 —— 参考图是「英雄 Q/W/E/R 技能图标 + 2 个召唤师技能图标」各配次数,
  //     1.6.92 只给了字母+数字, 用户明确要求改成有图标。
  //     施法次数仍来自实测的 spell1~4Casts / summoner1~2Casts。
  //     英雄技能图标要按 champion key 异步拉 champion detail, 首屏先用字母占位不阻塞。
  const hasCasts = norm.participants.some(p => {
    const c = p.casts || {};
    return (c.q || 0) + (c.w || 0) + (c.e || 0) + (c.r || 0) + (c.s1 || 0) + (c.s2 || 0) > 0;
  });
  // 召唤师技能图标 URL: 与概览里技能/装备列同源 (spellMap 由 summoner spell 数据填充)
  const ssUrlById = id => {
    const key = (typeof spellMap !== 'undefined' && spellMap[String(id)]) || id;
    return key ? `https://ddragon.leagueoflegends.com/cdn/${version}/img/spell/${String(key).replace(/\.png$/, '')}.png` : '';
  };
  const castCell = (label, n, iconHtml, cls) =>
    `<span class="ak-cast-cell ${cls}" title="${label} ${n} 次">${iconHtml}<b>${n}</b></span>`;
  const castsHtml = (p, idx) => {
    const c = p.casts || {};
    // 英雄技能: 首屏字母占位, data-cast-cell 上带 champion key, 拉到详情后整格替换成真图标
    const ck = champNumMap[String(p.championId)];
    const champKey = ck && ck.id ? String(ck.id) : '';
    const hero = ['q', 'w', 'e', 'r'].map((k, i) =>
      castCell(['Q', 'W', 'E', 'R'][i] + ' 技能', c[k] || 0,
        `<i class="ak-cast-ph" data-slot="${i}">${['Q', 'W', 'E', 'R'][i]}</i>`, `ak-cast-${k}`)).join('');
    // 召唤师技能: spellMap 已有图标, 直接出图
    const ss = (p.spells || []).slice(0, 2).map((id, i) => {
      const url = ssUrlById(id);
      const ico = url ? `<img class="ak-cast-img" src="${url}" alt="" onerror="retryImg(this)">` : `<i class="ak-cast-ph">D</i>`;
      return castCell('召唤师技能', c['s' + (i + 1)] || 0, ico, 'ak-cast-ss');
    }).join('');
    return `<div class="ak-casts" data-cast-cell="${idx}" data-champ="${escapeHtml(champKey)}">${hero}${ss}</div>`;
  };
  // (e) 1.6.93: 信号列 —— 参考图是 6 个彩色符号图标各配次数, 1.6.92 只有文字。
  //     实测 14 种 ping 归到 6 类图标; 图标用内联 SVG (不依赖 CDN), 固定语义色 + 深色底衬,
  //     浅色/深色主题都能看清。未被 6 类覆盖的计数仍计入总数, 明细放 title。
  // 1.7.0: 照参考图改成 6 个鲜艳实心信号图标 + 数字角标 (绿旗/黄问号/青下箭头/绿循环/红三角/粉眼)。
  const PING_GROUPS = [
    { key: 'onway', label: '正在路上 / 进攻', color: '#2fd15f', keys: ['onMyWay', 'push', 'allIn', 'command', 'basic'] },
    { key: 'miss', label: '敌人消失', color: '#ffc422', keys: ['enemyMissing'] },
    { key: 'back', label: '撤退 / 后撤', color: '#22b8f0', keys: ['getBack', 'retreat'] },
    { key: 'assist', label: '支援 / 守住', color: '#26c98a', keys: ['assistMe', 'hold'] },
    { key: 'danger', label: '危险', color: '#f5372f', keys: ['danger'] },
    { key: 'vision', label: '视野信号', color: '#f5407e', keys: ['needVision', 'enemyVision', 'visionCleared'] }
  ];
  const PING_SVG = {
    onway: '<path d="M2.2 3.2 L10.4 6.0 L2.2 8.8 Z" fill="currentColor"/><rect x="1.6" y="3.0" width="1.6" height="11.4" rx="0.8" fill="currentColor"/>',
    miss: '<path d="M5.2 5.4a2.9 2.9 0 1 1 4.3 2.7c-1 .6-1.5 1.2-1.5 2.3" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/><circle cx="8" cy="13.2" r="1.5" fill="currentColor"/>',
    back: '<path d="M8 2.4 L8 10.6 M4.0 7.2 L8 11.4 L12 7.2" fill="none" stroke="currentColor" stroke-width="2.0" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.4 13.4h9.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    assist: '<path d="M12.8 6.2A5.2 5.2 0 1 0 13 10.2" fill="none" stroke="currentColor" stroke-width="2.0" stroke-linecap="round"/><path d="M9.2 4.6 H13.2 V0.8 Z" fill="currentColor"/>',
    danger: '<path d="M8 1.6 L15.2 14.2 H0.8 Z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M8 6.0 V10.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="8" cy="12.2" r="1" fill="currentColor"/>',
    vision: '<path d="M0.8 8 C3.2 4.2 12.8 4.2 15.2 8 C12.8 11.8 3.2 11.8 0.8 8 Z" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="8" cy="8" r="2.6" fill="currentColor"/>'
  };
  const pingIcon = (g, n) => `<span class="ak-ping-cell${n ? '' : ' is-zero'}" title="${escapeHtml(g.label)} ${n} 次" style="--ping-c:${g.color}">`
    + `<span class="ak-ping-ico"><svg viewBox="0 0 16 16" aria-hidden="true">${PING_SVG[g.key]}</svg></span><b>${n}</b></span>`;
  // 1.6.100: 只要报文里带信号字段就出这一列, 哪怕 10 个人全是 0 —— 整列消失比一排 0 更像坏了。
  // LCU 兜底的老对局没有这些字段 (known 为假), 那时仍然不出列, 不硬编一排 0。
  const hasPings = norm.participants.some(p => p.pings && (p.pings.total > 0 || p.pings.known));
  const pingsHtml = p => {
    const pg = p.pings || { total: 0, types: [] };
    const byKey = {};
    for (const t of pg.types) byKey[t.key] = t.n;
    // 1.6.99: 原来 total 为 0 时整格只画一个「—」, 看着像"这格没数据/坏了"。
    // 实测国服 SGP 的 14 个 ping 字段里 basicPings(普通信号) 从来不上报, 一局里
    // 三五个人是 0 次属于常态 (抽查 3 局: 3/10、3/10、8/10 为 0), 那不是缺数据。
    // 所以一律画满 6 格, 0 的格子淡出 —— 每行结构一致, 读作"0 次"而不是"空着"。
    const cells = PING_GROUPS.map(g => pingIcon(g, g.keys.reduce((s, k) => s + (byKey[k] || 0), 0))).join('');
    const tip = pg.total
      ? pg.types.map(t => `${t.label} ${t.n}`).join(' / ')
      : '本局没有任何信号记录（国服 SGP 不计「普通信号」）';
    return `<div class="ak-pings" title="${escapeHtml(tip)}"><span class="ak-ping-total"><b>${pg.total}</b><i>次</i></span>${cells}</div>`;
  };

  // (c) 顶部标题条: 模式名 + 大比分 + 元信息。
  const durText = (() => {
    const s = Number(norm.dur) || 0;
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  })();
  const timeText = norm.time ? new Date(norm.time).toLocaleString('zh-CN', { hour12: false }) : '';
  const scoreOf = tid => (teams[tid] || []).reduce((s, p) => s + (p.k || 0), 0);
  const headHtml = (() => {
    const a = tids[0], b = tids[1];
    const sa = scoreOf(a), sb = b ? scoreOf(b) : 0;
    const aWon = (teams[a] || []).some(p => p.win);
    const totalGold = norm.participants.reduce((s, p) => s + (p.gold || 0), 0);
    return `<div class="ak-mhead">
      <div class="ak-mhead-title"><b>${escapeHtml(norm.mode || '对局详情')}</b>${norm.gameType ? `<span>${escapeHtml(norm.gameType)}</span>` : ''}</div>
      <div class="ak-mhead-meta">
        ${timeText ? `<span><i>时间</i>${escapeHtml(timeText)}</span>` : ''}
        <span><i>时长</i>${durText}</span>
        ${norm.gid ? `<span><i>对局</i>${escapeHtml(String(norm.gid))}</span>` : ''}
        <span><i>总经济</i>${(totalGold / 1000).toFixed(1)}k</span>
      </div>
      <div class="ak-mhead-score"><b class="is-blue">${sa}</b><i>:</i><b class="is-red">${sb}</b>
        <em>${aWon ? '蓝方胜利' : (b ? '红方胜利' : '')}</em></div>
    </div>`;
  })();

  const playerRow = (p, tid, idx) => {
    const c = champNumMap[String(p.championId)];
    const teamK = teamKills(tid);
    const kp = teamK ? Math.round((p.k + p.a) / teamK * 100) : 0;
    const kdaRatio = ((p.k + p.a) / Math.max(p.d, 1)).toFixed(2);
    const mins = norm.dur > 0 ? norm.dur / 60 : 1;
    const csMin = ((p.cs || 0) / mins).toFixed(1);
    const goldMin = ((p.gold || 0) / mins).toFixed(1);
    // 1.6.93: 概览页不再显示符文列 —— 独立「符文」页已完整列出 10 人符文页,
    //     这里再放一竖排 12px 图标既占宽度又看不清。符文数据本身仍完整保留供符文页使用。
    const itemHtml = (p.items || []).slice(0, 7).map((id, i) => `<img class="ak-item${i === (p.items || []).length - 1 ? ' ak-trinket' : ''}" src="${itemIcon(id)}" onerror="retryImg(this)">`).join('');
    const posText = hasRealPositions(norm) ? (POS_MAP[p.position] || '') : '';
    const score = rating(p).toFixed(1);
    const rankN = rankMap[pkey(p)] || 10;
    // 1.6.101: 普通名次不再是一块 16px 高的灰色实心徽章 —— 它比评分数字还抢眼,
    // 又悬在 KDA 行右端, 读起来像不属于任何人。改成跟在评分后面的「第N」小字。
    const badge = mvpSet[pkey(p)] ? '<span class="ak-badge ak-mvp">MVP</span>'
      : aceSet[pkey(p)] ? '<span class="ak-badge ak-ace">ACE</span>'
      : `<em class="ak-ord" title="本局评分全队第 ${rankN}">第${rankN}</em>`;
    // 1.6.98: 名字行不再挂小头像 —— 参考图里 ID 区只有「大英雄头像 + 名字」,
    // 16px 的小头像既认不出人, 又把本就不宽的名字挤到只剩一半。
    // 1.6.92: 段位徽章位 (参考图名字右侧的荣誉徽章) —— 只在真读到段位时出图标。
    const rankHtml = rankLineOf(p) || '';
    const feats = featTags(p);
    return `<div class="ak-row${p.puuid === myPuuid ? ' ak-me' : ''}">
      <div class="ak-rowmain">
      <div class="ak-champwrap">
        <img class="ak-champ" src="${c ? champImg(c.id) : placeholder('?')}" onerror="this.src='${placeholder('?')}'">
        <span class="ak-level">${p.level}</span>
      </div>
      <div class="ak-namecol">
        <div class="ak-name" title="${escapeHtml(getName(p))}" onclick="event.stopPropagation();searchPlayerByPuuid(${inlineArg(p.puuid)}, ${inlineArg(getName(p))})">${escapeHtml(getName(p))}</div>
        <span class="ak-kda"><b class="ak-k">${p.k}</b><i>/</i><b class="ak-d">${p.d}</b><i>/</i><b class="ak-a">${p.a}</b></span>
        <span class="ak-kd">KDA ${kdaRatio}</span>
        <span class="ak-kp">参团 ${kp}%</span>
        <span class="ak-opsc" title="本局操作评分 ${score}（全队第 ${rankN}）"><i>评分</i><b>${score}</b>${badge}</span>
      </div>
      <div class="ak-infolist">
        ${rankHtml || '<span class="ak-info-dim">段位同步中</span>'}
        <div class="ak-infotags is-col">${posText ? `<span class="ak-pos">${posText}</span>` : ''}${feats}</div>
        <div class="ak-infotags">
          <span class="ak-party-slot" data-puuid="${escapeHtml(p.puuid || '')}"></span>
          ${(() => { const n = sampleEncounterCount(p.puuid, ownerPuuid); return n >= 2 ? `<span class="ak-enc" title="战绩样本(${homeGamesData ? homeGamesData.length : 0}场)中同场${n}次">同场${n}次</span>` : ''; })()}
          ${p.puuid !== myPuuid ? (() => {
            const bl = isBlacklisted(getName(p));
            return bl
              ? `<span class="ak-bl-btn ak-bl-active" title="已在黑名单中" onclick="event.stopPropagation();removeBlacklistByName(${inlineArg(getName(p))})">${poroIcon('ban')}</span>`
              : `<span class="ak-bl-btn" title="加入黑名单" onclick="event.stopPropagation();addToBlacklist(${inlineArg(p.puuid)},${inlineArg(getName(p))})">${poroIcon('ban')}</span>`;
          })() : ''}
        </div>
      </div>
      ${hasAugs ? `<div class="ak-augs" data-aug-cell="${idx}">${augInner(p)}</div>` : ''}
      ${panelCell(idx)}
      <div class="ak-mid">
        <div class="ak-items">${itemHtml}</div>
      </div>
      <div class="ak-bars">
        ${statBar('输出', p.dmg, maxDmg, teamSumOf(p.teamId, 'dmg'), 'dmg', wFmt)}
        ${statBar('承伤', p.dmgTaken || 0, maxTaken, teamSumOf(p.teamId, 'dmgTaken'), 'taken', wFmt)}
        ${statBar('治疗', p.healing || 0, maxHeal, teamSumOf(p.teamId, 'healing'), 'heal', wFmt)}
        ${statBar('视野', p.visionScore || 0, maxVision, teamSumOf(p.teamId, 'visionScore'), 'vision')}
        ${statBar('补刀', p.cs || 0, maxCs, teamSumOf(p.teamId, 'cs'), 'cs', null, csMin + '/分')}
        ${statBar('经济', p.gold || 0, maxGold, teamSumOf(p.teamId, 'gold'), 'gold', wFmt, goldMin + '/分')}
      </div>
      ${hasCasts ? `<div class="ak-castslot">${castsHtml(p, idx)}</div>` : ''}
      ${hasPings ? `<div class="ak-pingslot">${pingsHtml(p)}</div>` : ''}
      <div class="ak-radarwrap">${radarSvg(p)}</div>
      </div>
    </div>`;
  };

  const teamBlock = (tid) => {
    const list = (teams[tid] || []).slice().sort(posSort);
    const won = list.some(p => p.win);
    const tk = list.reduce((s, p) => s + p.k, 0), td = list.reduce((s, p) => s + p.d, 0), ta = list.reduce((s, p) => s + p.a, 0);
    const tg = list.reduce((s, p) => s + p.gold, 0);
    const obj = (norm.teamsObj || {})[tid] || {};
    const objIcons = [[poroIcon('tower'), obj.tower], [poroIcon('gem'), obj.inhibitor], [poroIcon('dragon'), obj.dragon], [poroIcon('eagle'), obj.baron], [poroIcon('bug'), obj.horde], [poroIcon('wave'), obj.herald]]
      .map(([ic, n]) => `<span>${ic} ${n || 0}</span>`).join('');
    return `<div class="ak-team ${won ? 'ak-win' : 'ak-loss'}">
      <div class="ak-thead">
        <span class="ak-side">${tid == '100' ? '蓝方' : '红方'}</span>
        <span class="ak-result">${won ? '胜利' : '失败'}</span>
        <span class="ak-tnum"><b>${tk}</b><i>击杀</i></span>
        <span class="ak-tnum"><b>${td}</b><i>死亡</i></span>
        <span class="ak-tnum"><b>${ta}</b><i>助攻</i></span>
        <span class="ak-tnum"><b>${(tg / 1000).toFixed(1)}k</b><i>经济</i></span>
        <span class="ak-tobj">${objIcons}</span>
        <span class="ak-ttotal">总经济 <b>${(tg / 1000).toFixed(1)}k</b></span>
      </div>
      <div class="ak-colhead">
        <span class="ak-c-player">玩家</span>
        <span class="ak-c-info">段位 / 标签</span>
        ${hasAugs ? '<span class="ak-c-augs">强化</span>' : ''}
        ${panelOn ? '<span class="ak-c-panel">属性面板</span>' : ''}
        <span class="ak-c-mid">技能 / 装备</span>
        <span class="ak-c-bars" title="伤害 / 承伤 / 治疗 / 视野 / 补刀 / 经济，右侧百分比为占全队比">六项数据<i>占比</i></span>
        ${hasCasts ? '<span class="ak-c-casts">技能释放</span>' : ''}
        ${hasPings ? '<span class="ak-c-pings">信号</span>' : ''}
        <span class="ak-c-radar">能力 / 数值</span>
      </div>
      ${list.map(p => playerRow(p, tid, norm.participants.indexOf(p))).join('')}
    </div>`;
  };

  // 时间线两页只有国服 SGP 才有; 实时对局浮窗/兜底路径不传 options, 也就不会出现空标签。
  const withTimeline = !!(options && options.withTimeline);
  const tabs = [['summary', '概览'], ['data', '数据'], ['runes', '符文']];
  if (withTimeline) tabs.push(['events', '事件'], ['curve', '曲线']);
  // 1.6.90: 战绩长图 —— 用图的视觉语言重排 10 人数据, 可生成 PNG 分享。
  const hasPoster = (typeof PoroMatchPoster !== 'undefined' && PoroMatchPoster && typeof PoroMatchPoster.build === 'function');
  if (hasPoster) tabs.push(['poster', '战绩长图']);
  const ctx = { teams, tids, rating };
  // 长图 HTML: 用 transform 缩放到弹窗宽度内预览 (原图 720px), 不改动 build 的原始输出。
  const posterHtml = hasPoster
    ? (() => {
      const raw = PoroMatchPoster.build(norm, { myPuuid: cachedSummoner && cachedSummoner.puuid, mode: norm.mode });
      if (!raw) return '<div class="ogd-empty">这局没有可渲染的玩家数据</div>';
      return `<div class="mp-preview"><div class="mp-genbar"><span>按参考图样式排版的 10 人详情，可直接生成 PNG 分享</span><button class="btn-secondary" type="button" data-gen-poster>生成战绩长图</button></div><div class="mp-preview-stage">${raw}</div></div>`;
    })()
    : '';
  container.innerHTML = `
    <div class="ogd-wrap">
      <div class="ogd-top">
        <div class="ogd-tabs" data-ogd-tabs>
          ${tabs.map(([k, label], i) => `<button class="tab-btn ogd-tab${i === 0 ? ' active' : ''}" type="button" data-tab="${k}">${label}</button>`).join('')}
        </div>
        <div class="ogd-actions"><button class="btn-secondary" type="button" data-battle-card>保存战报卡</button></div>
      </div>
      <div class="ogd-pane is-on" data-pane="summary">
        ${headHtml}
        <div class="ak-party-summary" data-party-summary>组队关系识别中…</div>
        ${teamBlock(tids[0])}
        ${tids[1] ? teamBlock(tids[1]) : ''}
      </div>
      <div class="ogd-pane" data-pane="data">${ogdMatrixHtml(norm, ctx)}</div>
      <div class="ogd-pane" data-pane="runes">${ogdRunesHtml(norm, ctx)}</div>
      ${withTimeline ? `<div class="ogd-pane" data-pane="events"><div class="ogd-empty">时间线加载中…</div></div>
      <div class="ogd-pane" data-pane="curve"><div class="ogd-empty">复盘加载中…</div></div>` : ''}
      ${hasPoster ? `<div class="ogd-pane" data-pane="poster">${posterHtml}</div>` : ''}
    </div>`;
  // 标签切换: 就地显示/隐藏, 不重渲染 —— 详情里的图片与状态都不该被重建。
  // 必须 stopPropagation, 详情整体挂在卡片 onclick 上。
  const tabbar = container.querySelector('[data-ogd-tabs]');
  if (tabbar) {
    tabbar.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-tab]');
      if (!btn) return;
      ev.stopPropagation();
      const key = btn.dataset.tab;
      for (const b of tabbar.querySelectorAll('[data-tab]')) b.classList.toggle('active', b === btn);
      for (const pane of container.querySelectorAll('.ogd-pane')) pane.classList.toggle('is-on', pane.dataset.pane === key);
      // 曲线页在 display:none 时 canvas.clientWidth 是 0, 画不出正确尺寸的位图;
      // 切过来之后补画一次 (位图宽度=容器宽度, 否则会被 width:100% 横拉变形)。
      const cv = container.querySelector(`.ogd-pane[data-pane="${key}"] canvas.rv-canvas`);
      if (cv && typeof cv.__poroTlPaint === 'function') cv.__poroTlPaint();
    });
  }
  // 1.6.24: 符文悬停卡片的事件委托 (幂等, 只绑一次)
  if (typeof runeHoverBind === 'function') runeHoverBind();
  // 战报卡: 交给 battle-card.js 拼 HTML + 主进程离屏截图。
  // 必须 stopPropagation —— 详情整体挂在卡片 onclick 上, 冒泡会让详情直接折叠。
  const bcBtn = container.querySelector('[data-battle-card]');
  if (bcBtn && window.PoroBattleCard) {
    bcBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      // 卡片右上角要写"是谁的战报" —— 优先用当前查看的档案主人, 其次本机召唤师。
      // 拿不到就传空串 (build 里会整块不渲染), 绝不编一个名字上去。
      const ownerName = String(
        (profileOverride && profileOverride.name)
        || (cachedSummoner && (cachedSummoner.displayName || cachedSummoner.gameName))
        || ''
      ).trim();
      window.PoroBattleCard.save(norm, ownerPuuid, { name: ownerName });
    });
  } else if (bcBtn) {
    bcBtn.remove();
  }
  // 1.6.90: 生成战绩长图。必须 stopPropagation —— 详情挂在卡片 onclick 上, 冒泡会折叠详情。
  const genBtn = container.querySelector('[data-gen-poster]');
  if (genBtn && hasPoster) {
    genBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      PoroMatchPoster.save(norm, {
        myPuuid: cachedSummoner && cachedSummoner.puuid,
        mode: norm.mode
      });
    });
  }
  // 1.6.93: 英雄 Q/W/E/R 技能图标异步补渲染 —— 首屏用字母占位不阻塞,
  //     拉到 champion detail 后只替换 [data-cast-cell] 里的占位, 不重绘整个详情。
  //     按英雄 key 去重 + 结果缓存, 10 人同英雄只需一次请求。
  if (hasCasts && typeof lolAPI !== 'undefined' && typeof lolAPI.getChampionDetail === 'function') {
    const cells = [...container.querySelectorAll('[data-cast-cell]')];
    const keys = [...new Set(cells.map(el => el.dataset.champ).filter(Boolean))];
    const cache = (window.__akChampSpells || (window.__akChampSpells = {}));
    const tasks = keys.map(async key => {
      if (cache[key]) return [key, cache[key]];
      try {
        const d = await lolAPI.getChampionDetail(version, key);
        const spells = (d && Array.isArray(d.spells) ? d.spells : [])
          .slice(0, 4).map(s => (s && s.image && s.image.full) ? s.image.full : '');
        cache[key] = spells.length ? spells : null;
        return [key, cache[key]];
      } catch (e) { cache[key] = null; return [key, null]; }
    });
    Promise.all(tasks).then(entries => {
      const map = Object.fromEntries(entries);
      for (const el of cells) {
        const spells = map[el.dataset.champ];
        if (!spells) continue;
        for (const ph of el.querySelectorAll('.ak-cast-ph[data-slot]')) {
          const full = spells[Number(ph.dataset.slot)];
          if (!full) continue;
          const img = document.createElement('img');
          img.className = 'ak-cast-img';
          img.alt = '';
          img.src = `${CDN}/${version}/img/spell/${full}`;
          img.onerror = () => { img.style.visibility = 'hidden'; };
          ph.replaceWith(img);
        }
      }
    }).catch(() => {});
  }
  // 1.6.91: 强化元数据异步补渲染 —— 首屏不阻塞 CDN, 拉到后只替换强化列 (不重绘整个详情)。
  if (hasAugs && typeof loadHexAugments === 'function') {
    const meta0 = (typeof hexAugMeta === 'object' && hexAugMeta) || {};
    const unknown = norm.participants.some(p =>
      (Array.isArray(p.augmentIds) ? p.augmentIds : []).some(id => Number(id) && !meta0[id]));
    if (unknown) {
      Promise.resolve(loadHexAugments(true)).then(() => {
        for (const cell of container.querySelectorAll('[data-aug-cell]')) {
          const p = norm.participants[Number(cell.dataset.augCell)];
          if (p) cell.innerHTML = augInner(p);
        }
      }).catch(() => {});
    }
  }
  // 1.6.95: 面板属性异步补渲染 —— DETAILS 时间轴最后一帧的 championStats。
  //     一次请求覆盖 10 人, 拿到后只填 [data-panel-cell], 不重绘详情。
  //     条长按 10 人 min-max 归一 (护甲/移速这类绝对值区间很窄, 除以最大值会全是满条)。
  if (panelOn) {
    (async () => {
      let plat = (options && options.platformId) || '';
      if (!plat && typeof getPlatformId === 'function') {
        try { plat = await getPlatformId(); } catch (e) {}
      }
      const detail = await sgpDetailsCached(plat, panelGid);
      const frames = detail && (detail.frames || (detail.gameDetail && detail.gameDetail.frames));
      const last = Array.isArray(frames) && frames.length ? frames[frames.length - 1] : null;
      const pf = (last && last.participantFrames) || null;
      const cells = [...container.querySelectorAll('[data-panel-cell]')];
      if (!pf) {
        for (const el of cells) {
          el.innerHTML = '<span class="ak-panel-empty" title="该局没有时间轴面板数据 (仅国服 SGP 对局支持)">—</span>';
        }
        return;
      }
      const statOf = id => (pf[id] && pf[id].championStats) || null;
      // 1.6.98: 血量/蓝量横条 —— 取最后一帧的当前值 / 上限。
      // 1.7.0: 照参考图改成实心亮绿/亮蓝胶囊, 深色数值内嵌居中 (不再是暗底+渐变条)。
      // 死掉的人这一帧 health 是 0, 仍显示 0 / 上限: 这是真实状态, 不拿 healthMax 顶上。
      const vbar = (label, cur, max, cls) => {
        const c = Math.max(0, Number(cur) || 0);
        const m = Math.max(0, Number(max) || 0);
        return `<span class="ak-vbar ${cls}" title="${label} ${fmtNum(c)} / ${fmtNum(m)}"><b>${fmtNum(c)} / ${fmtNum(m)}</b></span>`;
      };
      for (const el of cells) {
        const s = statOf(el.dataset.pid);
        if (!s) continue;
        const grid = HEX_PANEL_FIELDS.map(([k, label, icon, colorCls, fmt]) => {
          const v = Number(s[k]) || 0;
          return `<span class="ak-pst ${colorCls}" title="${label} ${fmt(v)}"><i class="ak-pst-ico">${HEX_STAT_ICON[icon] || ''}</i><b>${fmt(v)}</b></span>`;
        }).join('');
        el.innerHTML = vbar('生命', s.health, s.healthMax, 'is-hp')
          + vbar('法力', s.power, s.powerMax, 'is-mp')
          + `<div class="ak-pgrid">${grid}</div>`;
        el.title = `技能急速 ${s.abilityHaste || 0} · 吸血 ${s.lifesteal || 0}% · 全能吸血 ${s.omnivamp || 0}%`;
      }
    })().catch(() => {});
  }
}

function applyMatchPremadeBadges(container, info, loading = false) {
  if (!container) return;
  const result = info || { groups: {}, sources: {}, officialCount: 0, inferredCount: 0, threshold: 3 };
  for (const slot of container.querySelectorAll('.ak-party-slot')) {
    const puuid = slot.dataset.puuid || '';
    const groupId = result.groups?.[puuid];
    const source = result.sources?.[puuid];
    if (!groupId) { slot.innerHTML = ''; continue; }
    const inferred = source === 'inferred';
    slot.innerHTML = `<span class="ak-party ${inferred ? 'ak-party-inferred' : 'ak-party-official'}" title="${inferred
      ? `推测组队：近 30 场至少 ${result.threshold || 3} 次同队，不代表官方确认`
      : '本局数据提供的组队关系'}">${poroIcon('users')}${inferred ? '推测' : '组队'}${groupId}</span>`;
  }
  const summary = container.querySelector('[data-party-summary]');
  if (!summary) return;
  const officialGroups = new Set(Object.entries(result.groups || {}).filter(([puuid]) => result.sources?.[puuid] === 'official').map(([, id]) => id)).size;
  const inferredGroups = new Set(Object.entries(result.groups || {}).filter(([puuid]) => result.sources?.[puuid] === 'inferred').map(([, id]) => id)).size;
  const parts = [];
  if (officialGroups) parts.push(`接口确认 ${officialGroups} 组`);
  if (inferredGroups) parts.push(`近期同队推测 ${inferredGroups} 组`);
  if (loading) parts.push('其余玩家识别中…');
  summary.textContent = parts.length ? `组队关系：${parts.join(' · ')}` : '组队关系：未发现近 30 场至少 3 次同队的组合';
  summary.classList.toggle('is-loading', !!loading);
}
async function homeSearch() {
  const input = document.getElementById("homeSearchInput");
  const v = (input || {}).value || '';
  const raw = v.trim();
  homeSearchDraft = raw;
  // 手动查询/回车了, 就别再让"停手自动查"补一刀
  if (typeof homeSearchCancelAutoGo === 'function') homeSearchCancelAutoGo();
  const msg = document.getElementById("homeSearchMsg");
  if (!raw) { if (msg) msg.textContent = '请输入名字 (如 雨未散，或 雨未散#1234)'; return; }
  if (msg) msg.textContent = '';
  // PUUID 直查 (同类参考实现 同款): 粘贴一串 puuid 回车, 不当名字处理
  if (typeof looksLikePuuid === 'function' && looksLikePuuid(raw)) {
    await searchPlayerByPuuidRaw(raw);
    return;
  }
  // 搜索框左侧选的是别的大区: 只把这个区的同名 ID 列出来。点候选会跨区查
  // (SGP 各合区网关都通), 但这里不做自动补全 —— 名字再像, 也不该替用户决定查谁。
  const pickRegion = (typeof homeRegionPickRegion === 'function') ? homeRegionPickRegion() : '';
  const currentRegion = (typeof cachedPlatformId === 'string' && cachedPlatformId) ? cachedPlatformId : '';
  if (pickRegion && currentRegion && pickRegion !== currentRegion) {
    if (msg) msg.textContent = '查询中...';
    if (typeof homeSearchFetchAlias === 'function') await homeSearchFetchAlias(raw, { render: false, awaitRegion: true });
    if (typeof renderHomeSearchCards === 'function') renderHomeSearchCards();
    if (msg) {
      const regionName = (typeof homeRegionName === 'function' && homeRegionName(pickRegion)) || pickRegion;
      msg.textContent = `已列出「${regionName}」的账号，点候选即可查看该区战绩`;
    }
    return;
  }
  // 模糊路径: 没输 #Tag 时先用本地玩家索引补全 (国服没有前缀联想接口, 见 player-index.js)。
  // 补到唯一一个人才跳过去; 有多个候选时让用户点选 —— 名字相近的另一个人查错的代价
  // 比多点一下大得多。
  if (typeof playerIndexDecide === 'function') {
    let d = playerIndexDecide(raw);
    // 本地索引只涵盖见过的人。陌生玩家先用 Riot Client 的别名服务按"完整名字"补一次:
    // 它返回该名字下全部 Riot ID (实测 16 条), 合并进索引后重新决策 —— 这就是
    // 不用输完整 Tag 也能查到的原因。服务端不可用/名字不完整时 added=0, 行为不变。
    //
    // 只输名字时**无条件**补一次: 本地索引里可能只躺着同名 16 个账号中的 1 个,
    // 直接跳过去就会查错人; 让服务端把全部 Tag 摆出来更安全。已经输了完整 #Tag
    // 说明用户自己指定了账号, 只有本地确定不了时才补。
    const typedTag = /[#＃]/.test(raw);
    // 完整「名字#数字」已经精确指定了账号: 直接交给 LCU 查, 不必先花几秒把
    // 500 条同名全拉一遍 —— 服务端对同名有 500 条上限, tagLine 靠后的账号
    // 压根不在那批结果里, 白等一场还会让人误以为"查不到"。
    const fullTag = typeof playerIndexFullTag === 'function' && playerIndexFullTag(raw);
    if (!fullTag && (!typedTag || d.action !== 'exact') && typeof homeSearchFetchAlias === 'function') {
      if (msg) msg.textContent = '查询中...';
      // 回车路径等归属解析完: 只有确认在本区的账号才能自动补全, 否则会跳到别的区
      await homeSearchFetchAlias(raw, { render: false, awaitRegion: true });
      if (msg) msg.textContent = '';
      d = playerIndexDecide(raw);
    }
    if (d.action === 'exact') {
      if (input) input.value = d.label;
      homeSearchDraft = d.label;
      searchPlayerByName(d.label);
      return;
    }
    if (d.action === 'choose') {
      if (msg) msg.textContent = `匹配到 ${d.candidates.length} 个玩家，请从下拉选择`;
      if (typeof renderHomeSearchCards === 'function') renderHomeSearchCards();
      return;
    }
    // passthrough: 交给下面的精确查询 (带完整 #Tag 或索引里还没这个人)
  }
  // 索引里标了"其它大区"的: LCU 按名字查不到, 但索引里有 puuid, 可以拿它去
  // 目标大区的 SGP 网关查 (国服 8 个合区都开了 SGP)。以前这里直接放弃,
  // 用户点开只能看到一句"查不到战绩"。
  // 用户输的是完整 #Tag 时不能只信这个标记 —— 归属可能过期 (转区了, 或者当初
  // 只查了本区网关就下结论), 直接查一次更可靠。
  const fullTagQuery = typeof playerIndexFullTag === 'function' && playerIndexFullTag(raw);
  const found = (!fullTagQuery && typeof playerIndexFind === 'function') ? playerIndexFind(raw) : null;
  if (found && found.foreign && found.puuid && typeof homeOpenIndexedPlayer === 'function') {
    if (msg) msg.textContent = '';
    if (homeOpenIndexedPlayer(raw)) return;
  }
  searchPlayerByName(raw);
}
// 国服 LCU 召唤师查询: name 参数要求完整 Riot ID (名字#Tag), 只传名字会 422
const summonerLookupCache = new Map();
const SUMMONER_LOOKUP_TTL = 10 * 60 * 1000;
const summonerPuuidLookupCache = new Map();
const SUMMONER_LOOKUP_CACHE_MAX = 500;    // 两个查询缓存从不删除, 长时间运行后加上限 (超出删最早写入的)
function hasSummonerLevel(summoner) {
  return validSummonerLevel(summoner?.summonerLevel);
}
function mergeSummonerProfile(base, incoming) {
  return mergePlayerProfile(base, incoming, { source: 'LCU' });
}
async function resolveSummonerByPuuid(puuid, seed) {
  if (!puuid) return seed || null;
  const hit = summonerPuuidLookupCache.get(puuid);
  if (hit && Date.now() - hit.ts < SUMMONER_LOOKUP_TTL && hasSummonerLevel(hit.data)) {
    return mergeSummonerProfile(seed, hit.data);
  }
  // v2 会主动解析任意 PUUID；v1 cached 只保证返回客户端已经见过的玩家，因此作为回退。
  const directProfile = await lolAPI.lcuRequest(
    'GET',
    '/lol-summoner/v2/summoners/puuid/' + encodeURIComponent(puuid)
  ).catch(() => null);
  let profile = directProfile && !directProfile.__error ? directProfile : null;
  if (!profile || profile.__error || !hasSummonerLevel(profile)) {
    const cachedProfile = await lolAPI.lcuRequest(
      'GET',
      '/lol-summoner/v1/summoners-by-puuid-cached/' + encodeURIComponent(puuid)
    ).catch(() => null);
    if (cachedProfile && !cachedProfile.__error) profile = mergeSummonerProfile(profile, cachedProfile);
  }
  const resolved = mergeSummonerProfile(seed, profile);
  resolved.puuid = puuid;
  // 完整档案才进入长缓存，防止一次瞬时空响应导致等级持续缺失。
  if (hasSummonerLevel(resolved)) {
    summonerPuuidLookupCache.delete(puuid);
    summonerPuuidLookupCache.set(puuid, { ts: Date.now(), data: resolved });
    limitMapSize(summonerPuuidLookupCache, SUMMONER_LOOKUP_CACHE_MAX);
  }
  return resolved;
}
async function resolveSummonerByName(input) {
  const raw = (input || '').trim().replace(/＃/g, '#');
  if (!raw) return { __error: '请输入召唤师名称 (需完整 名字#Tag)' };
  const lookupKey = raw.toLocaleLowerCase();
  const lookupHit = summonerLookupCache.get(lookupKey);
  if (lookupHit && Date.now() - lookupHit.ts < SUMMONER_LOOKUP_TTL) return lookupHit.data;

  // 新版国服客户端中，旧 summoners?name 接口可能对有效 Riot ID 返回 404。
  // 名字#Tag 优先走 alias/lookup，它直接返回可靠的 PUUID；档案其余字段由战绩样本补齐。
  const splitAt = raw.lastIndexOf('#');
  if (splitAt > 0 && splitAt < raw.length - 1) {
    const gameName = raw.slice(0, splitAt).trim();
    const tagLine = raw.slice(splitAt + 1).trim();
    if (gameName && tagLine) {
      const aliasResult = await lolAPI.lcuRequest(
        'GET',
        '/lol-summoner/v1/alias/lookup?gameName=' + encodeURIComponent(gameName) + '&tagLine=' + encodeURIComponent(tagLine)
      );
      if (aliasResult && !aliasResult.__error && aliasResult.puuid) {
        const alias = aliasResult.alias || {};
        // alias/lookup 只返回 PUUID 与 Riot ID；统一走 PUUID 档案解析以获得真实等级和头像。
        const resolved = await resolveSummonerByPuuid(aliasResult.puuid, {
          puuid: aliasResult.puuid,
          profileIconId: -1,
          summonerLevel: ''
        });
        resolved.gameName = resolved.gameName || alias.gameName || gameName;
        resolved.tagLine = resolved.tagLine || alias.tagLine || tagLine;
        // 等级缺失时只缓存基础 Riot ID 15 秒，下一次查询仍会重新尝试完整档案。
        summonerLookupCache.delete(lookupKey);
        summonerLookupCache.set(lookupKey, { ts: hasSummonerLevel(resolved) ? Date.now() : Date.now() - SUMMONER_LOOKUP_TTL + 15000, data: resolved });
        limitMapSize(summonerLookupCache, SUMMONER_LOOKUP_CACHE_MAX);
        return resolved;
      }
    }
  }

  // 兼容旧客户端及不带 Tag 的历史名称查询。
  const r = await lolAPI.lcuRequest('GET', '/lol-summoner/v1/summoners?name=' + encodeURIComponent(raw));
  if (r && !r.__error && r.puuid) {
    summonerLookupCache.delete(lookupKey);
    summonerLookupCache.set(lookupKey, { ts: Date.now(), data: r });
    limitMapSize(summonerLookupCache, SUMMONER_LOOKUP_CACHE_MAX);
    return r;
  }
  if (!raw.includes('#')) return { __error: '未找到: ' + raw + ' (国服需完整 名字#Tag, 如 召唤师#0000)' };
  return { __error: '未找到该召唤师，请检查名字与 Tag 是否完全一致' };
}
// PUUID 形状判断 (同类参考实现 search-area.ts isPuuid 同款正则)。36 位标准 UUID。
function looksLikePuuid(s) {
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(String(s || '').trim());
}
// PUUID 直查 (同类参考实现 搜索框支持粘贴 puuid, 我们以前不支持)。顺序对齐它的
// handleSearchByPuuid: 本区 LCU 直查; 查不到 (跨区账号) → Riot Client 的 nameset
// 接口拿名字 (任意大区都有效, 这是我们 1.5.103 新接的接口) → 8 区网关定位 →
// 目标区 SGP 开档案。以前就算拿到 puuid 也没有名字可显示。
async function searchPlayerByPuuidRaw(puuid) {
  const id = String(puuid || '').trim();
  const msg = document.getElementById('homeSearchMsg');
  if (!looksLikePuuid(id)) {
    if (msg) msg.textContent = '这不是有效的 PUUID';
    return false;
  }
  if (msg) msg.textContent = '查询中...';
  const local = await lolAPI.lcuRequest(
    'GET', '/lol-summoner/v2/summoners/puuid/' + encodeURIComponent(id)
  ).catch(() => null);
  if (local && !local.__error && local.puuid) {
    if (msg) msg.textContent = '';
    searchPlayerByPuuid(id, '', local, {});
    return true;
  }
  // 本区没有: nameset 补名 + 网关定位大区, 两步并行发
  let label = '';
  let platform = '';
  const [ns, rg] = await Promise.all([
    typeof lolAPI.playerNamesets === 'function'
      ? lolAPI.playerNamesets([id]).catch(() => null) : Promise.resolve(null),
    typeof lolAPI.playerResolveRegions === 'function'
      ? lolAPI.playerResolveRegions([id], null).catch(() => null) : Promise.resolve(null)
  ]);
  const hit = ns && ns.ok && ns.map && ns.map[id];
  if (hit && hit.gameName) label = hit.gameName + (hit.tagLine ? '#' + hit.tagLine : '');
  if (rg && rg.ok && rg.map && rg.map[id]) platform = rg.map[id].platformId || '';
  if (!platform && !label) {
    if (msg) msg.textContent = '客户端查不到这个 PUUID（不在本区，网关也没定位到大区）';
    return false;
  }
  if (msg) msg.textContent = '';
  if (platform && typeof rememberPlayerPlatform === 'function') {
    try { rememberPlayerPlatform(id, platform); } catch (e) { /* 缓存失败无碍 */ }
  }
  if (label && typeof rememberHomeSearch === 'function') rememberHomeSearch(label);
  searchPlayerByPuuid(id, label, null, platform ? { platformId: platform } : {});
  return true;
}
// 精确名字查询的第二段 (LCU 找不到时走这里)。
// LCU 只认本区, 其它大区的人只能:
//   1) Riot 别名接口 (全局, 完整同名精确匹配) → puuid
//   2) 8 个合区网关并行 summoner-ledge → 命中的那个就是所属大区 (顺带回等级/头像)
// 这就是 同类参考实现 的做法 (useSummonerFetch.searchSummonerByAlias + 逐区 FIXED_TENCENT_SGP_SERVERS),
// 关键好处是**完全不依赖本地索引**: 索引只是缓存, 没收录过的人也能一次查到。
// 以前这条路径依赖「索引里已经有这个人」, 索引一旦没写进去/被淘汰就报"未找到",
// 于是出现"明明有这个人却查不到"。
async function searchPlayerByAliasCrossRegion(name, msg) {
  const raw = String(name || '').trim().replace(/[＃﹟]/g, '#');
  const at = raw.lastIndexOf('#');
  const gameName = (at > 0 ? raw.slice(0, at) : raw).trim();
  const tagLine = at > 0 ? raw.slice(at + 1).trim() : '';
  if (!gameName) return false;
  if (!lolAPI || typeof lolAPI.playerAliasLookup !== 'function') return false;
  const res = await lolAPI.playerAliasLookup(gameName).catch(() => null);
  // ok=false 是通道没通 (Riot Client 未起/端口没解析), 不等于没有这个人
  if (!res || !res.ok) return false;
  let list = Array.isArray(res.list) ? res.list : [];
  if (tagLine) {
    list = list.filter(x => String(x.tagLine || '').toUpperCase() === tagLine.toUpperCase());
  }
  if (!list.length) return false;
  if (typeof lolAPI.playerResolveRegions !== 'function') return false;
  const ids = list.slice(0, 16).map(x => x.puuid).filter(Boolean);
  if (!ids.length) return false;
  const r = await lolAPI.playerResolveRegions(ids, null).catch(() => null);
  if (!r || !r.ok) return false;
  const map = r.map || {};
  const mine = (typeof cachedPlatformId === 'string') ? cachedPlatformId : '';
  // 同名多账号时优先本区 (那多半就是他要找的人), 否则取第一个定位到的大区
  const resolved = list.filter(x => map[x.puuid]);
  const target = resolved.find(x => map[x.puuid].platformId === mine) || resolved[0] || null;
  if (!target) return false;
  const meta = map[target.puuid] || {};
  const platform = meta.platformId || '';
  const label = target.gameName + (target.tagLine ? '#' + target.tagLine : '');
  if (platform && typeof rememberPlayerPlatform === 'function') {
    try { rememberPlayerPlatform(target.puuid, platform); } catch (e) { /* 缓存失败无碍 */ }
  }
  // 顺手写回索引 (带大区): 下次前缀候选里就能直接点开
  if (typeof playerIndexFromAliases === 'function') {
    try {
      const metas = {};
      metas[target.puuid] = { inRegion: false, level: meta.level, icon: meta.icon, platform };
      playerIndexFromAliases([target], metas, {});
    } catch (e) { /* 索引写失败不影响查询 */ }
  }
  if (msg) msg.textContent = '';
  rememberHomeSearch(label);
  homeSearchDraft = '';
  const input = document.getElementById('homeSearchInput');
  if (input) input.value = '';
  searchPlayerByPuuid(target.puuid, label, {
    puuid: target.puuid,
    gameName: target.gameName,
    tagLine: target.tagLine,
    displayName: label,
    profileIconId: meta.icon || -1,
    summonerLevel: meta.level || ''
  }, { platformId: platform });
  return true;
}
async function searchPlayerByName(name) {
  if (!name) return;
  // 通过LCU按名字查puuid, 然后在首页档案页显示
  const msg = document.getElementById("homeSearchMsg");
  if (msg) msg.textContent = '查询中...';
  try {
    const sum = await resolveSummonerByName(name);
    if (sum && !sum.__error && sum.puuid) {
      if (msg) msg.textContent = '';
      // 携带 名字#Tag (输入含#时 LCU 可能不回 tagLine, 需补全用于档案头显示)
      // LCU 在 Riot ID 化之后 gameName 恒为空，displayName 才是真名；两者都没有时
      // 直接沿用用户输入的完整 ID —— 不能拼出一个只有「#77843」的标签。
      const typed = String(name || '').trim().replace(/[＃﹟]/g, '#');
      const shown = (typeof summonerDisplayName === 'function') ? summonerDisplayName(sum) : '';
      const displayName = /^未知玩家/.test(shown) ? '' : (shown || sum.gameName || sum.displayName || sum.name || '');
      const fullTag = displayName
        ? (displayName.includes('#') ? displayName : displayName + '#' + (sum.tagLine || (typed.includes('#') ? typed.split('#')[1] : '')))
        : typed;
      rememberHomeSearch(fullTag);
      // 这次查询拿到了 LCU 的权威档案 (真实等级/头像), 顺手写回本地索引:
      // 候选里原本可能是空的, 或者是以前写错的英雄等级, 查过一次就该显示对的。
      if (typeof playerIndexUpsert === 'function') {
        try {
          const parts = fullTag.lastIndexOf('#');
          playerIndexUpsert([{
            name: parts > 0 ? fullTag.slice(0, parts) : fullTag,
            tag: parts > 0 ? fullTag.slice(parts + 1) : '',
            puuid: sum.puuid,
            level: sum.summonerLevel || 0,
            icon: sum.profileIconId || 0
          }], 'search');
        } catch (e) { /* 索引写失败不影响查询结果 */ }
      }
      // 查询成功后清空输入框；失败时保留原值，便于用户修正后重试。
      homeSearchDraft = '';
      const input = document.getElementById('homeSearchInput');
      if (input) input.value = '';
      // 关键一步: LCU 的 alias/lookup 对**别区**玩家同样会返回 puuid（它查的是账号
      // 全局别名），但 LCU 档案/段位只认本区 —— 直接 searchPlayerByPuuid 会让后续
      // 战绩按本区去查，结果 0 场、段位永远"同步中"。
      // 实测 岛村之刃#24310 属于联盟三区(CQ100)，本区(HN1)网关查无此人。
      // 所以这里先定位大区，把 platformId 一路带进档案页。
      let hintPlatform = sum.platformId || '';
      if (!hintPlatform && typeof getRememberedPlayerPlatform === 'function') {
        hintPlatform = getRememberedPlayerPlatform(sum.puuid) || '';
      }
      if (!hintPlatform && typeof lolAPI.playerResolveRegions === 'function') {
        const rg = await lolAPI.playerResolveRegions([sum.puuid], null).catch(() => null);
        const meta = rg && rg.ok && rg.map ? rg.map[sum.puuid] : null;
        if (meta && meta.platformId) {
          hintPlatform = meta.platformId;
          if (typeof rememberPlayerPlatform === 'function') rememberPlayerPlatform(sum.puuid, hintPlatform);
        }
      }
      searchPlayerByPuuid(sum.puuid, fullTag, sum, hintPlatform ? { platformId: hintPlatform } : {});
    } else {
      // LCU 按名字查不到: 最常见的原因是这个人根本不在本区 (LCU 只认本区)。
      // 先按 同类参考实现 的方式跨区定位 (别名 → puuid → 逐区探针, 不依赖索引),
      // 定位不到才退回"索引里已知 puuid"的老办法。
      if (await searchPlayerByAliasCrossRegion(name, msg)) return;
      if (typeof homeOpenIndexedPlayer === 'function' && homeOpenIndexedPlayer(name)) {
        if (msg) msg.textContent = '';
        return;
      }
      if (msg) msg.textContent = sum?.__error || `未找到召唤师: ${name}`;
    }
  } catch (e) { if (msg) msg.textContent = '查询失败, 请确认客户端正在运行'; }
}
// 点击玩家 → 首页档案页显示该玩家 (右上角"回到我的"返回)
async function searchPlayerByPuuid(puuid, name, summoner, opts) {
  if (!puuid) return;
  // 名字必须在进入查询前就补齐。LCU 对外区账号 404、SGP 档案对部分账号只回
  // name:""，能用的只有调用方传进来的 Riot ID；漏掉这一步档案页就会显示
  // 「未知玩家#77843」（Tag 有名字没有）。
  if (typeof fillSummonerName === 'function') summoner = fillSummonerName(summoner, name);
  const hintPlatform = (opts && opts.platformId) || '';
  // 必须在替换旧档案为“查询中”之前保存滚动位置，否则页面高度收缩会先把
  // 外层滚动条夹回顶部，等新档案渲染完成时已经无法恢复。
  preserveHomeScroll(puuid);
  // 先同步设置目标: 消除 await 期间的竞态窗口 (轮询此时插入读到的也是正确目标, 不会闪回自己)
  profileOverride = { puuid, name: name || '', summoner: summoner || null, platformId: hintPlatform };
  // 目标一旦切换，立即废弃上一轮首页请求。不能等 PUUID 档案解析完成后再由
  // loadHomeStats 增加代次，否则旧请求可能在这段窗口内把本人/上一位玩家整页写回来。
  homeStatsToken++;
  const selfPuuid = window._myPuuid || cachedSummoner?.puuid || null;
  if (selfPuuid && puuid === selfPuuid) { backToMe(); return; }
  switchPage("home");
  const panel = document.getElementById("playerPanel");
  if (panel) panel.innerHTML = '<div class="meta-loading">正在查询该召唤师战绩...</div>';
  if (!hasSummonerLevel(summoner) || !summoner?.profileIconId) {
    let resolved = null;
    const selfPlatform = (typeof cachedPlatformId === 'string' && cachedPlatformId) ? cachedPlatformId : '';
    // 跨区: LCU 两条按 puuid 查询都只认本区 (404 No summoner name for puuid),
    // 直接把请求打到目标大区的召唤师网关, 一次就拿到等级与头像。
    if (hintPlatform && hintPlatform !== selfPlatform && typeof lolAPI.sgpSummonerByPuuid === 'function') {
      const remote = await lolAPI.sgpSummonerByPuuid(hintPlatform, puuid).catch(() => null);
      if (remote && !remote.__error) {
        // SGP 档案行的名字字段是 name(完整 Riot ID)，且部分账号是 name:"" + unnamed:true
        // (彩虹海#77843 就是)。有值就补进来，没有就靠上层传下来的 label 兜底。
        const remoteName = typeof splitRiotId === 'function' ? splitRiotId(remote.name || '') : { gameName: '', tagLine: '' };
        resolved = {
          ...(summoner || {}),
          puuid,
          gameName: remoteName.gameName || summoner?.gameName || '',
          tagLine: remoteName.tagLine || summoner?.tagLine || '',
          summonerLevel: remote.level || '',
          profileIconId: remote.profileIconId == null ? -1 : remote.profileIconId
        };
      }
    }
    if (!resolved) resolved = await resolveSummonerByPuuid(puuid, summoner).catch(() => summoner || null);
    // 用户可能在请求期间又点了另一名玩家；迟到结果不能覆盖新目标。
    if (!profileOverride || profileOverride.puuid !== puuid) return;
    // 最后一道: LCU/SGP 都没给名字时，用调用方传入的 Riot ID 补齐，
    // 否则下面的 branch 只会补 tagLine，名字永远是「未知玩家」。
    profileOverride.summoner = typeof fillSummonerName === 'function' ? fillSummonerName(resolved, name) : resolved;
  }
  homeStatsLoaded = false;
  loadHomeStats(true);
}

