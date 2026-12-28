'use strict';
// OP.GG 数据: 大乱斗平衡性调整 + 单英雄推荐配置 (符文 / 召唤师技能 / 出装)。
//
// 接口与字段来自 同类参考实现 (MIT) 的 OP.GG 类型定义 (src/shared/types/opgg), 只借用接口事实, 未复制实现:
//   GET /api/contents/aram-balance                                → { data: [{ champion_id, damage_dealt, ... }] }
//   GET /api/{region}/champions/{mode}/{championId}/{position}    → { data: { runes, summoner_spells, starter_items, ... }, meta: { version } }
//       aram / aram_mayhem / urf 用 position=none
// 返回数据一律在这里校验、裁剪成渲染层需要的形状, 渲染层不直接接触 OP.GG 的原始结构。

const HOST = 'lol-api-champion.op.gg';
const BALANCE_TTL_MS = 30 * 60 * 1000;
const TIERS_TTL_MS = 60 * 60 * 1000;
const BUILD_TTL_MS = 30 * 60 * 1000;
const BUILD_CACHE_MAX = 60;
const MODES = ['ranked', 'aram', 'aram_mayhem', 'urf'];
const POSITIONS = ['top', 'jungle', 'mid', 'adc', 'support', 'none'];

// 平衡字段: percentage 类以 100 为基准 (105 = +5%), literal 类以 0 为基准 (技能急速 +10)。
// effect: 数值变大是增强 (buff) 还是削弱 (nerf) —— 承受伤害变大是削弱。
const BALANCE_FIELDS = [
  { field: 'damage_dealt', key: 'dmgDealt', label: '造成伤害', unit: 'pct', up: 'buff' },
  { field: 'damage_taken', key: 'dmgTaken', label: '承受伤害', unit: 'pct', up: 'nerf' },
  { field: 'healing', key: 'healing', label: '治疗', unit: 'pct', up: 'buff' },
  { field: 'shield_amount', key: 'shielding', label: '护盾', unit: 'pct', up: 'buff' },
  { field: 'attack_speed', key: 'attackSpeed', label: '攻速', unit: 'pct', up: 'buff' },
  { field: 'energy_regen', key: 'energyRegen', label: '能量回复', unit: 'pct', up: 'buff' },
  { field: 'area_of_effect_damage', key: 'aoeDamage', label: '范围伤害', unit: 'pct', up: 'buff' },
  { field: 'cooldown_reduction', key: 'abilityHaste', label: '技能急速', unit: 'flat', up: 'buff' },
  { field: 'tenacity', key: 'tenacity', label: '韧性', unit: 'flat', up: 'buff' }
];

const isPosInt = v => Number.isInteger(v) && v > 0;

// 单个英雄的平衡数据 → 只保留有变化的条目
function normalizeBalanceRow(row) {
  const championId = Number(row && row.champion_id);
  if (!isPosInt(championId) || championId > 10000) return null;
  const changes = [];
  for (const def of BALANCE_FIELDS) {
    const raw = Number(row[def.field]);
    if (!Number.isFinite(raw)) continue;
    const delta = def.unit === 'pct' ? raw - 100 : raw;
    if (Math.abs(delta) < 0.01 || Math.abs(delta) > 1000) continue;
    const increased = delta > 0;
    changes.push({
      key: def.key, label: def.label, unit: def.unit,
      delta: Math.round(delta * 100) / 100,
      effect: (def.up === 'buff') === increased ? 'buff' : 'nerf'
    });
  }
  return { championId, changes };
}

function normalizeBalance(raw) {
  const rows = Array.isArray(raw && raw.data) ? raw.data : [];
  const champions = {};
  for (const row of rows) {
    const n = normalizeBalanceRow(row);
    if (n && n.changes.length) champions[n.championId] = n.changes;
  }
  return { champions, count: Object.keys(champions).length };
}

// 各模式的英雄强度榜 → { 英雄ID: { tier, rank } }。tier 数值越小越强 (0 = OP, 1..5), 与英雄库页的口径一致。
// 范围外的值 (负数、>5、非整数) 不收, 宁可没有角标也不显示一个解读不了的数。
const MAX_TIER = 5;
// 0 是合法的等级 (OP), 所以绝不能用 Number() 的宽松转换: Number(null) / Number('') / Number([]) / Number(false) 都是 0,
// 会把「没有等级数据」的英雄显示成最强的 OP。只接受数字, 或者能完整解析成数字的非空字符串。
function strictNumber(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v);
  return NaN;
}
function normalizeTierRow(championId, tier, rank) {
  const id = Number(championId), t = strictNumber(tier);
  if (!isPosInt(id) || id > 10000 || !Number.isInteger(t) || t < 0 || t > MAX_TIER) return null;
  const r = Number(rank);
  return { championId: id, tier: t, rank: Number.isInteger(r) && r > 0 ? r : 0 };
}
// 海斗: /api/contents/tiers?type=aram_mayhem → { data: [{ champion_id, tier, rank }] }
function normalizeMayhemTiers(raw) {
  const out = {};
  for (const row of Array.isArray(raw && raw.data) ? raw.data : []) {
    const n = normalizeTierRow(row && row.champion_id, row && row.tier, row && row.rank);
    if (n) out[n.championId] = { tier: n.tier, rank: n.rank };
  }
  return out;
}
// 大乱斗等: /api/global/champions/{mode} → { data: [{ id, average_stats: { tier_data: { tier, rank } } }] }
function normalizeModeTiers(raw) {
  const out = {};
  for (const row of Array.isArray(raw && raw.data) ? raw.data : []) {
    const td = row && row.average_stats && row.average_stats.tier_data;
    const n = normalizeTierRow(row && row.id, td && td.tier, td && td.rank);
    if (n) out[n.championId] = { tier: n.tier, rank: n.rank };
  }
  return out;
}

// ---------- 同段位基准线 ----------
// GET /api/{region}/champions/ranked?tier={tier}
//   → { data: [{ id, average_stats, positions: [{ name, stats: { play, win_rate, pick_rate, ban_rate, kda, tier_data:{rank} } }] }], meta:{ version } }
// 每个 (英雄, 分路) 只有 胜率/登场率/禁用率/KDA/名次 —— OP.GG 不提供补刀、伤害、视野，
// 所以基准线只覆盖 KDA 一项，其余指标仍用本地的经验参考带（页面上会分开标注来源）。
// tier 取值实测: all / iron / bronze / silver / gold(+_plus) / platinum(+_plus) / emerald(+_plus) /
//               diamond(+_plus) / master(+_plus) / grandmaster / challenger
// region: 实测 cn 不被接受（"Region was invalid"），国服只能用 global 或 kr 当参考。
const BENCH_TTL_MS = 60 * 60 * 1000;
const BENCH_TIERS = ['all', 'iron', 'bronze', 'silver', 'gold', 'gold_plus', 'platinum', 'platinum_plus',
  'emerald', 'emerald_plus', 'diamond', 'diamond_plus', 'master', 'master_plus', 'grandmaster', 'challenger'];
const BENCH_REGIONS = ['global', 'kr', 'na', 'euw', 'eune', 'br', 'jp', 'lan', 'las', 'oce', 'ru', 'tr', 'vn', 'tw', 'sg'];
const BENCH_POSITIONS = ['TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT'];

// 0~1 的比例 → 百分数一位小数; 越界或非数字一律 null, 不猜
function ratePct(v) {
  const n = strictNumber(v);
  if (!Number.isFinite(n) || n < 0 || n > 1) return null;
  return Math.round(n * 1000) / 10;
}
function round2(v) {
  return Math.round(v * 100) / 100;
}

function normalizeBench(raw, ctx) {
  const meta = (raw && raw.meta) || {};
  const champions = {};
  for (const row of Array.isArray(raw && raw.data) ? raw.data : []) {
    const id = Number(row && row.id);
    if (!isPosInt(id) || id > 10000) continue;
    const positions = {};
    for (const p of Array.isArray(row.positions) ? row.positions : []) {
      const key = String((p && p.name) || '').toUpperCase();
      if (!BENCH_POSITIONS.includes(key)) continue;
      const st = (p && p.stats) || {};
      const play = Number(st.play);
      const kda = strictNumber(st.kda);
      // play 为 0 / KDA 缺失的行没有参考价值, 直接丢
      if (!Number.isFinite(play) || play <= 0 || !Number.isFinite(kda) || kda <= 0) continue;
      const rank = Number(st.tier_data && st.tier_data.rank);
      positions[key] = {
        play,
        kda: round2(kda),
        winRate: ratePct(st.win_rate),
        pickRate: ratePct(st.pick_rate),
        banRate: ratePct(st.ban_rate),
        rank: Number.isInteger(rank) && rank > 0 ? rank : 0
      };
    }
    if (Object.keys(positions).length) champions[id] = positions;
  }
  return {
    tier: String((ctx && ctx.tier) || 'all'),
    region: String((ctx && ctx.region) || 'global'),
    version: String(meta.version || '').slice(0, 20),
    cachedAt: String(meta.cached_at || '').slice(0, 32),
    matchCount: Number(meta.match_count) || 0,
    champions,
    count: Object.keys(champions).length
  };
}

function intList(list, max) {
  return (Array.isArray(list) ? list : []).map(Number).filter(isPosInt).slice(0, max);
}

// 取第一条 (OP.GG 按热度排序) 合法的符文配置; perkIds 必须是 4 主 + 2 副 + 3 属性 = 9 个
function pickRunes(data) {
  const candidates = [];
  if (Array.isArray(data.runes)) candidates.push(...data.runes);
  if (Array.isArray(data.rune_pages)) for (const page of data.rune_pages) if (Array.isArray(page && page.builds)) candidates.push(...page.builds);
  for (const r of candidates) {
    if (!r) continue;
    const primaryStyleId = Number(r.primary_page_id), subStyleId = Number(r.secondary_page_id);
    const primary = intList(r.primary_rune_ids, 4), secondary = intList(r.secondary_rune_ids, 2), stats = intList(r.stat_mod_ids, 3);
    if (!isPosInt(primaryStyleId) || !isPosInt(subStyleId) || primaryStyleId === subStyleId) continue;
    if (primary.length !== 4 || secondary.length !== 2 || stats.length !== 3) continue;
    return { primaryStyleId, subStyleId, perkIds: primary.concat(secondary, stats), pickRate: Number(r.pick_rate) || 0, games: Number(r.play) || 0 };
  }
  return null;
}

function pickSpells(data) {
  for (const s of Array.isArray(data.summoner_spells) ? data.summoner_spells : []) {
    const ids = intList(s && s.ids, 2);
    if (ids.length === 2 && ids[0] !== ids[1]) return { ids, pickRate: Number(s.pick_rate) || 0 };
  }
  return null;
}

// 技能加点：OP.GG 同时给两种结构
//   skills[]          → { order: ['W','Q','E',...] (逐级, 实测 15 条), play, win, pick_rate }
//   skill_masteries[] → { ids: ['W','Q','E'] (主升顺序), play, win, pick_rate, builds[] }
// 只认 Q/W/E/R 四个键；顺序长度不足 9 级的行当作脏数据丢掉，不猜。
const SKILL_KEYS = ['Q', 'W', 'E', 'R'];
function skillKey(v) {
  const k = String(v || '').toUpperCase();
  return SKILL_KEYS.includes(k) ? k : '';
}
function pickSkills(data) {
  const masters = Array.isArray(data.skill_masteries) ? data.skill_masteries : [];
  const master = masters.find(m => {
    const ids = Array.isArray(m && m.ids) ? m.ids.map(skillKey) : [];
    return ids.length === 3 && ids.every(Boolean) && ids.indexOf('R') < 0;
  });
  const list = Array.isArray(data.skills) ? data.skills : [];
  const row = list.find(r => {
    const order = Array.isArray(r && r.order) ? r.order.map(skillKey) : [];
    return order.length >= 9 && order.every(Boolean);
  });
  if (!master && !row) return null;
  let primary = master ? master.ids.map(skillKey).join('>') : '';
  const order = row ? row.order.map(skillKey).slice(0, 18) : [];
  if (!primary && order.length) {
    // 没有 masteries 时按逐级顺序反推：非 R 技能出现次数多的先升，同次数按首次出现早的优先
    const count = new Map(), first = new Map();
    order.forEach((k, i) => {
      if (k === 'R') return;
      count.set(k, (count.get(k) || 0) + 1);
      if (!first.has(k)) first.set(k, i);
    });
    primary = [...count.keys()].sort((a, b) => count.get(b) - count.get(a) || first.get(a) - first.get(b)).join('>');
  }
  const src = master || row;
  return {
    primary,
    order,
    pickRate: Number(src && src.pick_rate) || 0,
    games: Number(src && src.play) || 0
  };
}

function uniqueIds(rows, maxRows, maxIds) {
  const out = [];
  for (const row of (Array.isArray(rows) ? rows : []).slice(0, maxRows)) {
    for (const id of intList(row && row.ids, 6)) if (!out.includes(id)) out.push(id);
  }
  return out.slice(0, maxIds);
}

// 出装分组 → 客户端装备方案的 blocks
function pickItemBlocks(data) {
  const blocks = [];
  const add = (title, items) => { if (items.length) blocks.push({ title, items }); };
  add('出门装', uniqueIds(data.starter_items, 2, 6));
  add('鞋子', uniqueIds(data.boots, 3, 3));
  (Array.isArray(data.core_items) ? data.core_items : []).slice(0, 3).forEach((row, i) => {
    const pr = Number(row && row.pick_rate);
    add(`核心出装 ${i + 1}` + (Number.isFinite(pr) && pr > 0 ? ` (${(pr * 100).toFixed(1)}%)` : ''), intList(row && row.ids, 6));
  });
  add('棱彩装备', uniqueIds(data.prism_items, 6, 8));
  add('后期可选', uniqueIds(data.last_items, 10, 10));
  return blocks;
}

function normalizeBuild(raw) {
  const data = raw && raw.data;
  if (!data || typeof data !== 'object') return null;
  const championId = Number(data.summary && data.summary.id) || 0;
  return {
    championId,
    version: String((raw.meta && raw.meta.version) || '').slice(0, 20),
    runes: pickRunes(data),
    spells: pickSpells(data),
    skills: pickSkills(data),
    itemBlocks: pickItemBlocks(data)
  };
}

function createOpggClient(options) {
  const opts = options || {};
  const httpGet = opts.httpGet;
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  let balance = null;            // { t, value }
  let balancePending = null;
  const builds = new Map();      // key → { t, value }
  const tiers = new Map();       // mode → { t, value }
  const tiersPending = new Map();
  const benches = new Map();     // "region|tier" → { t, value }
  const benchesPending = new Map();

  async function getAramBalance() {
    if (balance && now() - balance.t < BALANCE_TTL_MS) return balance.value;
    if (balancePending) return balancePending;
    balancePending = (async () => {
      try {
        const raw = await httpGet(HOST, '/api/contents/aram-balance');
        const value = Object.assign(normalizeBalance(raw), { fetchedAt: now(), source: 'OP.GG' });
        if (!value.count) throw new Error('OP.GG 平衡数据为空');
        balance = { t: now(), value };
        return value;
      } catch (error) {
        if (balance) return Object.assign({}, balance.value, { stale: true });   // 网络失败时继续用上一份
        throw error;
      } finally { balancePending = null; }
    })();
    return balancePending;
  }

  async function getBuild(mode, championId, position) {
    const m = MODES.includes(mode) ? mode : null;
    const id = Number(championId);
    if (!m) throw new Error('不支持的模式: ' + mode);
    if (!isPosInt(id) || id > 10000) throw new Error('英雄 ID 无效');
    const pos = m === 'ranked' ? (POSITIONS.includes(position) && position !== 'none' ? position : null) : 'none';
    if (!pos) throw new Error('排位/匹配需要分路');
    const key = `${m}|${id}|${pos}`;
    const hit = builds.get(key);
    if (hit && now() - hit.t < BUILD_TTL_MS) return hit.value;
    // OP.GG 的配装接口不接受 aram_mayhem (实测 HTTP 422 "Mode was invalid"),
    // 海斗的符文/技能/出装口径与大乱斗一致, 海斗专属的强化数据走 getTiers / 强化模块。
    const apiMode = m === 'aram_mayhem' ? 'aram' : m;
    const raw = await httpGet(HOST, `/api/global/champions/${apiMode}/${id}/${pos}`);
    const value = normalizeBuild(raw);
    if (!value || (!value.runes && !value.spells && !value.itemBlocks.length && !value.skills)) throw new Error('OP.GG 暂无该英雄数据');
    value.championId = value.championId || id;
    value.mode = m;
    value.buildMode = apiMode;
    value.position = pos;
    builds.delete(key);
    builds.set(key, { t: now(), value });
    while (builds.size > BUILD_CACHE_MAX) builds.delete(builds.keys().next().value);
    return value;
  }

  // mode: aram / aram_mayhem / urf。排位的强度榜渲染层已有 (opgg:champions), 这里不重复提供
  async function getTiers(mode) {
    if (!['aram', 'aram_mayhem', 'urf'].includes(mode)) throw new Error('不支持的模式: ' + mode);
    const hit = tiers.get(mode);
    if (hit && now() - hit.t < TIERS_TTL_MS) return hit.value;
    if (tiersPending.has(mode)) return tiersPending.get(mode);
    const job = (async () => {
      try {
        const value = mode === 'aram_mayhem'
          ? normalizeMayhemTiers(await httpGet(HOST, '/api/contents/tiers?type=aram_mayhem'))
          : normalizeModeTiers(await httpGet(HOST, `/api/global/champions/${mode}`));
        if (!Object.keys(value).length) throw new Error('OP.GG 强度榜为空');
        const result = { mode, champions: value, fetchedAt: now(), source: 'OP.GG' };
        tiers.set(mode, { t: now(), value: result });
        return result;
      } catch (error) {
        if (hit) return Object.assign({}, hit.value, { stale: true });
        throw error;
      } finally { tiersPending.delete(mode); }
    })();
    tiersPending.set(mode, job);
    return job;
  }

  // 同段位基准线: 一次拿到该段位全部英雄的分路数据, 渲染层自己算分位数
  async function getBench(tier, region) {
    const t = BENCH_TIERS.includes(String(tier)) ? String(tier) : 'all';
    const r = BENCH_REGIONS.includes(String(region)) ? String(region) : 'global';
    const key = r + '|' + t;
    const hit = benches.get(key);
    if (hit && now() - hit.t < BENCH_TTL_MS) return hit.value;
    if (benchesPending.has(key)) return benchesPending.get(key);
    const job = (async () => {
      try {
        const raw = await httpGet(HOST, `/api/${r}/champions/ranked?tier=${encodeURIComponent(t)}`);
        const value = Object.assign(normalizeBench(raw, { tier: t, region: r }), { fetchedAt: now(), source: 'OP.GG' });
        if (!value.count) throw new Error('OP.GG 同段位数据为空');
        benches.set(key, { t: now(), value });
        return value;
      } catch (error) {
        if (hit) return Object.assign({}, hit.value, { stale: true });   // 网络失败继续用上一份
        throw error;
      } finally { benchesPending.delete(key); }
    })();
    benchesPending.set(key, job);
    return job;
  }

  return { getAramBalance, getBuild, getTiers, getBench };
}

module.exports = {
  createOpggClient, normalizeBalance, normalizeBuild, normalizeMayhemTiers, normalizeModeTiers, normalizeBench,
  BALANCE_FIELDS, MODES, POSITIONS, BENCH_TIERS, BENCH_REGIONS, BENCH_POSITIONS
};
