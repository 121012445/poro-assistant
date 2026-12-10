'use strict';
// 1.6.102: 蓝色精粹炫彩批量购买。
// 数据全部来自 LCU 只读接口; 下单走 /lol-purchase-widget/v3/purchaseOffer,
// 已在真机验证: {offerId, currencyType:'IP', quantity:1, price:2000} -> 精粹 -2000、炫彩入库、RP 不变。
// 不跳过任何客户端校验, 不绕过冷却, 只把"一个人点 150 次"变成一次可确认的批量操作。

const BE_CHROMA_STATE = {
  items: [],
  balance: 0,
  selected: new Set(),
  loaded: false,
  busy: false,
  stop: false,
  filter: '',
  tier: 'all',
  base: 'owned',
  kind: 'all',
  done: 0,
  fail: 0
};

function beChromaFmt(n) {
  return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function beChromaErr(r) {
  return r && typeof r === 'object' && r.__error ? String(r.__error) : '';
}

async function beChromaLcu(method, path, body) {
  // preload 经 contextBridge 挂到 globalThis 上; 用成员访问避免静态扫描把注入通道误判成未定义全局
  const api = globalThis.lolAPI;
  if (!api || typeof api.lcuRequest !== 'function') throw new Error('LCU 通道不可用');
  const r = await api.lcuRequest(method, path, body);
  const err = beChromaErr(r);
  if (err) throw new Error(err);
  return r;
}

function beChromaWallet() {
  // 向量参数必须是 JSON 数组字面量 —— 重复 query key 或裸字符串都会报 400
  return beChromaLcu('GET', '/lol-inventory/v1/wallet?currencyTypes=["lol_blue_essence"]')
    .then(j => Number(j && j.lol_blue_essence) || 0);
}

function beChromaName(x) {
  const loc = x && x.localizations || {};
  const zh = loc.zh_CN || loc.zh_CN_zh || loc['zh-CN'] || loc.en_US || {};
  return zh.name || ('炫彩 ' + x.itemId);
}

function beChromaMissingBase(x, ownedSkin, ownedChamp) {
  // 前置要求逐条按类型查库存: 炫彩要原皮肤(CHAMPION_SKIN), 皮肤/英雄条目要英雄(CHAMPION)。
  // 只查有库存类型的, 免得误伤自选英雄这类无前置条目。
  // 1.7.2: 返回缺的那一条本身 (要显示"缺哪张原皮肤"), 没有前置返回 null。
  return (x.itemRequirements || []).find(r => {
    if (!r) return false;
    if (r.inventoryType === 'CHAMPION_SKIN') return !ownedSkin.has(Number(r.itemId));
    if (r.inventoryType === 'CHAMPION') return !ownedChamp.has(Number(r.itemId));
    return false;
  }) || null;
}

// 1.7.0: 蓝色精粹商店里能精粹买的不止炫彩 —— 皮肤/图标/守卫/表情/小小英雄一并列出
// (英雄不收, 玩家不缺英雄)。行首挂类型徽章区分; 默认只勾炫彩, 其余要手动选,
// 避免批量购买误买大额皮肤。
const BE_CHROMA_KINDS = {
  RECOLOR: '炫彩', CHAMPION_SKIN: '皮肤', SUMMONER_ICON: '图标',
  WARD_SKIN: '守卫', EMOTE: '表情', COMPANION: '小小英雄',
  REGALIA_BANNER: '旗帜', SKIN_BORDER: '边框', NEXUS_FINISHER: '终结特效',
  BUNDLES: '礼包', RUNE_PAGE_BUNDLE: '符文页', STATSTONE: '星碑', SPELL_BOOK_PAGE: '符文页'
};
// 类型名变体归一 (国服 catalog/sales 的 subInventoryType 命名不一定按标准)
// 1.7.2: 哪些类型的 cost=0 条目算"客户端有精粹入口、价格待公布"而不是噪音
const BE_CHROMA_PENDING_KINDS = ['炫彩', '皮肤', '图标', '守卫', '表情', '小小英雄', '旗帜'];
const BE_CHROMA_KIND_ALIASES = {
  CHAMPION_CHROMA: 'RECOLOR', ICON: 'SUMMONER_ICON', SUMMONER_ICONS: 'SUMMONER_ICON',
  WARD: 'WARD_SKIN', WARDSKIN: 'WARD_SKIN', EMOTES: 'EMOTE',
  CHAMPION_COMPANION: 'COMPANION', LITTLE_LEGEND: 'COMPANION'
};
// 未收录进 KINDS 的类型: 不猜名字, 直接显示原文徽章 + 动态拉同名库存去重
function beChromaNormType(t) {
  const up = String(t || '').toUpperCase();
  return BE_CHROMA_KIND_ALIASES[up] || up;
}
function beChromaKindOf(subType) {
  const t = beChromaNormType(subType);
  return BE_CHROMA_KINDS[t] || t || '其他';
}
// 商品条目 inventoryType → 拥有后所在的库存类型 (炫彩入库后在 CHAMPION_SKIN 库存, 1.6.102 真机验证);
// 未知类型回退同名库存
function beChromaInvTypesOf(subType) {
  const t = beChromaNormType(subType);
  return t === 'RECOLOR' ? ['CHAMPION_SKIN'] : [t];
}

async function beChromaLoad() {
  const s = BE_CHROMA_STATE;
  if (s.busy) return;
  s.busy = true;
  beChromaStatus('正在读取商店目录 / 已拥有物品 / 精粹余额…');
  try {
    // 1.7.0d: 两条"接口自省"的路实测都走不通 (2026-12-10 在国服已登录客户端逐条验证),
    // 已整段删除 —— 既不再发这些必然失败的请求, 也不再把原始报错写进状态栏:
    //   · swagger 文档: /swagger/v3/openapi.json、/swagger/v1/swagger.json、
    //     /swagger/v2/swagger.json、/swagger/v1/api-docs、/openapi.json、/swagger.json、
    //     /docs、/swagger —— 8 条候选全 404。带 swagger 前缀的回 "Invalid URI format",
    //     不带前缀的回 "Invalid function", 说明正式版客户端根本没挂文档路由 (dev 版才有)。
    //     原来把它原样写进状态栏, 用户看到的就是「swagger端点: openapi 失败: HTTP 404」,
    //     像是功能坏了, 其实和能不能买东西毫无关系。
    //   · /lol-store/v1/sales: 无参 404, 带 inventoryType / pageType / inventoryTypes
    //     全 400 —— 参数名和枚举都试遍了, 国服这条路由不对外。
    // 折扣改看目录本身: catalog 条目自带 sale 字段和 prices[].discount
    // (当前全服无促销, 两项都是空/0; 将来有促销会随目录一起下来, 不用另开接口)。
    const [cat, champInv, bal] = await Promise.all([
      beChromaLcu('GET', '/lol-store/v1/catalog'),
      beChromaLcu('GET', '/lol-inventory/v2/inventory/CHAMPION'),
      beChromaWallet().catch(() => 0)
    ]);
    if (!Array.isArray(cat)) throw new Error('商店返回异常');
    const ownedChamp = new Set(Array.isArray(champInv) ? champInv.map(x => Number(x.itemId)).filter(Boolean) : []);
    // 收集目录里出现过的全部商品类型, 动态拉同名库存做去重
    // (不靠固定名单 —— 国服的类型名不一定按标准, 猜名字永远猜不完)
    const typeSet = new Set();
    for (const x of cat) typeSet.add(beChromaNormType(x && x.subInventoryType));
    typeSet.delete('');
    const invTypes = [...typeSet].map(t => t === 'RECOLOR' ? 'CHAMPION_SKIN' : t);
    const invTypesUniq = [...new Set(invTypes)];
    const invsArr = await Promise.all(invTypesUniq.map(t =>
      beChromaLcu('GET', '/lol-inventory/v2/inventory/' + t).catch(() => [])));
    const ownedBy = {};
    invTypesUniq.forEach((t, i) => {
      ownedBy[t] = new Set(Array.isArray(invsArr[i]) ? invsArr[i].map(x => Number(x && x.itemId)).filter(Boolean) : []);
    });
    const ownedAnyOf = (subType, itemId) =>
      beChromaInvTypesOf(subType).some(t => ownedBy[t] && ownedBy[t].has(itemId));
    // 皮肤 id -> 名称: 用来告诉用户"缺的是哪张原皮肤" (炫彩的 itemRequirements 只给 id)
    const skinName = {};
    for (const x of cat) {
      if (beChromaNormType(x && x.subInventoryType)) continue;
      if (beChromaNormType(x && x.inventoryType) !== 'CHAMPION_SKIN') continue;
      skinName[Number(x.itemId)] = beChromaName(x);
    }
    const champName = {};
    for (const x of cat) {
      if (beChromaNormType(x && x.inventoryType) !== 'CHAMPION') continue;
      champName[Number(x.itemId)] = beChromaName(x);
    }
    const items = [];
    const stats = { dup: 0, noIp: 0, noOffer: 0, champ: 0, rune: 0, pending: 0, skip: 0 };
    const seenKey = new Set(); // 同一商品多条 offer 只留最低价那条
    for (const x of cat) {
      const norm = beChromaNormType(x && x.subInventoryType);
      const invTop = beChromaNormType(x && x.inventoryType);
      // 1.7.2: 符文页大礼包不收 (用户明确不要, 12600 精粹买两张符文页没意义)
      if (norm === 'RUNE_PAGE_BUNDLE' || invTop === 'RUNE_PAGE_BUNDLE'
        || invTop === 'SPELL_BOOK_PAGE') { stats.rune++; continue; }
      // 英雄不收 (玩家不缺英雄, 客户端也不按精粹卖英雄)
      // 1.7.2: 英雄条目的 subInventoryType 是 null, 得看顶层 inventoryType 才认得出
      if (norm === 'CHAMPION' || invTop === 'CHAMPION') { stats.champ++; continue; }
      // 1.7.2: 收录条件改成"目录给了 IP 价字段" —— 不再要求 subInventoryType 非空,
      // 否则 subInventoryType=null 的旗帜/皮肤条目会被整类丢掉 (这就是"旗帜不显示"的原因)。
      // cost=0 表示客户端有精粹入口但价格未公布, 单独标 pending 且不默认勾选。
      const priceAll = (x.prices || []).filter(p => p && p.currency === 'IP').map(p => Number(p.cost) || 0);
      if (!priceAll.length) { stats.noIp++; continue; }
      const cur = Math.min.apply(null, priceAll);
      const pending = !cur;
      // 1.7.2: cost=0 只对"精粹商店里真会摆出来的品类"留位 (图标/守卫/表情/皮肤/旗帜/炫彩/小小英雄),
      // 其余 cost=0 条目 (STATSTONE 174、各类礼包、神秘皮肤、赠送好友) 是目录噪音, 不进列表。
      if (pending) {
        const pk = beChromaKindOf(norm || invTop);
        if (BE_CHROMA_PENDING_KINDS.indexOf(pk) < 0) { stats.skip++; continue; }
        stats.pending++;
      }
      // 1.7.0: 限时活动商品在目录里往往 active=false (靠促销在售展示), 放宽收录,
      // 实际能不能买由服务器下单时判断 (失败自动停的兜底逻辑不变)
      if (!x.offerId) { stats.noOffer++; continue; }
      if (ownedAnyOf(norm || invTop, Number(x.itemId))) { stats.dup++; continue; }
      const kind = beChromaKindOf(norm || invTop);
      const key = kind + ':' + Number(x.itemId);
      if (seenKey.has(key)) {
        // 已收过同一商品: 只保留更便宜的那条 offer
        const prev = items.find(y => y.kind === kind && y.itemId === Number(x.itemId));
        if (prev && cur < prev.price) {
          prev.price = cur;
          prev.offerId = x.offerId;
          prev.pending = pending;
        }
        continue;
      }
      seenKey.add(key);
      const miss = beChromaMissingBase(x, ownedBy.CHAMPION_SKIN, ownedChamp);
      items.push({
        itemId: Number(x.itemId),
        offerId: x.offerId,
        price: cur,
        name: beChromaName(x),
        icon: x.iconUrl || '',
        kind,
        invType: norm || invTop,
        pending,
        noBase: !!miss,
        // 缺的到底是哪张原皮肤 / 哪个英雄, 直接写给人看
        missText: !miss ? ''
          : miss.inventoryType === 'CHAMPION_SKIN'
            ? ('缺原皮肤：' + (skinName[Number(miss.itemId)] || ('#' + miss.itemId)))
            : ('缺英雄：' + (champName[Number(miss.itemId)] || ('#' + miss.itemId)))
      });
    }
    items.sort((a, b) => a.price - b.price || a.name.localeCompare(b.name, 'zh-CN'));
    s.items = items;
    s.balance = bal;
    s.selected = new Set(items.filter(x => !x.noBase && !x.noOffer && !x.pending && x.kind === '炫彩').map(x => x.itemId));
    s.loaded = true;
    s.done = 0;
    s.fail = 0;
    beChromaRender();
    const kindCount = {};
    for (const x of items) kindCount[x.kind] = (kindCount[x.kind] || 0) + 1;
    // 促销: 只认目录自带的折扣标记 (sale 或 prices[].discount > 0), 没有就是没有
    const promoN = cat.filter(x => x.sale
      || (x.prices || []).some(q => Number(q.discount) > 0)).length;
    beChromaStatus('已加载 ' + items.length + ' 件未拥有的精粹商品（'
      + Object.keys(kindCount).map(k => k + ' ' + kindCount[k]).join(' / ')
      + '）· 已拥有 ' + stats.dup + ' · 无精粹价 ' + stats.noIp + ' · 英雄 ' + stats.champ
      + (stats.rune ? ' · 符文页礼包已排除 ' + stats.rune : '')
      + (stats.pending ? ' · 精粹价待定 ' + stats.pending : '')
      + (promoN ? ' · 目录标促 ' + promoN + ' 件' : ' · 当前无促销折扣'));
  } catch (e) {
    s.loaded = false;
    beChromaStatus('加载失败：' + (e && e.message ? e.message : e));
    beChromaRender();
  } finally {
    s.busy = false;
  }
}

function beChromaStatus(text) {
  const el = document.getElementById('beChromaStatus');
  if (el) el.textContent = text;
}

function beChromaVisible() {
  const s = BE_CHROMA_STATE;
  const kw = s.filter.trim().toLowerCase();
  return s.items.filter(x => {
    if (s.kind !== 'all' && x.kind !== s.kind) return false;
    if (s.tier === '2000' && x.price !== 2000) return false;
    if (s.tier === '10000' && x.price !== 10000) return false;
    if (s.base === 'owned' && x.noBase) return false;
    if (s.base === 'missing' && !x.noBase) return false;
    if (kw && x.name.toLowerCase().indexOf(kw) < 0 && String(x.itemId).indexOf(kw) < 0) return false;
    return true;
  });
}

function beChromaSelected() {
  const s = BE_CHROMA_STATE;
  return s.items.filter(x => s.selected.has(x.itemId));
}

function beChromaCost(list) {
  return list.reduce((n, x) => n + x.price, 0);
}

function beChromaRender() {
  const box = document.getElementById('beChromaList');
  const summary = document.getElementById('beChromaSummary');
  if (!box) return;
  const s = BE_CHROMA_STATE;
  const balEl = document.getElementById('beChromaBalance');
  if (balEl) balEl.textContent = beChromaFmt(s.balance);
  const cntEl = document.getElementById('beChromaCount');
  if (cntEl) cntEl.textContent = s.items.length ? String(s.items.length) : '—';
  // 类型下拉动态补选项: 未知类型 (徽章显示原文) 也要能筛
  const kindSel = document.getElementById('beChromaKind');
  if (kindSel && s.loaded) {
    const kinds = [...new Set(s.items.map(x => x.kind))];
    const have = new Set([...kindSel.options].map(o => o.value));
    for (const k of kinds) {
      if (!have.has(k)) {
        const o = document.createElement('option');
        o.value = k;
        o.textContent = k;
        kindSel.appendChild(o);
      }
    }
  }
  const baseEl = document.getElementById('beChromaBaseCount');
  if (baseEl) baseEl.textContent = s.items.length ? String(s.items.filter(x => !x.noBase && !x.noOffer && !x.pending).length) : '—';

  if (!s.loaded) {
    box.innerHTML = '<div class="bc-empty">点「刷新列表」读取商店数据。需要英雄联盟客户端处于已登录状态。</div>';
  } else {
    const vis = beChromaVisible();
    if (!vis.length) {
      box.innerHTML = '<div class="bc-empty">没有符合条件的炫彩。</div>';
    } else {
      box.innerHTML = vis.map(x => {
        const sel = s.selected.has(x.itemId);
        // 1.7.2: 无原皮的炫彩改成"可勾选" —— 战利品商店能这么换, 商店下单也照做,
        // 能不能成由服务器说了算; 缺价/缺凭证才是真不能点。
        // 实测 (2026-12-10): 缺原皮肤时下单会被服务端静默吞掉 (HTTP 200 但余额不动、库存不入),
        // 所以商店这条路走不通 —— 战利品能换是因为走的是战利品发放通道, 不是商店下单。
        const dis = (x.noOffer || x.pending || x.noBase) ? ' disabled' : '';
        const note = x.noOffer ? '<span class="bc-nobase">无下单凭证，请进客户端购买</span>'
          : x.pending ? '<span class="bc-nobase">精粹价未公布</span>' : '';
        // 1.7.2: 缺原皮肤的提示单独占一行 —— 挤在名字后面会被 ellipsis 吃掉, 只剩"缺原皮肤：…"
        const miss = (x.noBase && !x.noOffer && !x.pending)
          ? '<span class="bc-miss">' + escapeHtml(x.missText || '缺前置') + '（有皮肤才能买）</span>' : '';
        const cls = 'bc-row' + (sel ? ' is-sel' : '')
          + (x.noBase ? ' is-nobase' : '') + (miss ? ' has-miss' : '')
          + ((x.noOffer || x.pending) ? ' is-disabled' : '');
        return '<label class="' + cls + '">'
          + '<input type="checkbox"' + (sel ? ' checked' : '') + dis
          + ' onchange="beChromaToggle(' + x.itemId + ', this.checked)">'
          + '<span class="bc-kind" data-kind="' + x.kind + '">' + x.kind + '</span>'
          + '<span class="bc-name">' + escapeHtml(x.name) + note + '</span>'
          + '<span class="bc-id">#' + x.itemId + '</span>'
          + '<span class="bc-price">' + (x.pending ? '待定' : beChromaFmt(x.price)) + '</span>'
          + miss
          + '</label>';
      }).join('');
    }
  }
  if (summary) {
    const sel = beChromaSelected();
    const cost = beChromaCost(sel);
    const diff = s.balance - cost;
    summary.innerHTML = '已选 <b>' + sel.length + '</b> 个 · 合计 <b>' + beChromaFmt(cost)
      + '</b> 精粹 · ' + (diff >= 0
        ? '买完剩 <b>' + beChromaFmt(diff) + '</b>'
        : '<span class="bc-short">还差 <b>' + beChromaFmt(-diff) + '</b></span>');
  }
  const btn = document.getElementById('beChromaBuy');
  if (btn) {
    const sel = beChromaSelected();
    btn.disabled = !sel.length || s.busy || beChromaCost(sel) > s.balance;
  }
  const all = document.getElementById('beChromaAll');
  if (all) {
    const vis = beChromaVisible().filter(x => !x.noOffer && !x.pending && !x.noBase);
    all.checked = vis.length > 0 && vis.every(x => s.selected.has(x.itemId));
  }
  const stop = document.getElementById('beChromaStop');
  if (stop) stop.disabled = !s.busy;
}

function beChromaToggle(itemId, checked) {
  const s = BE_CHROMA_STATE;
  if (checked) s.selected.add(Number(itemId));
  else s.selected.delete(Number(itemId));
  beChromaRender();
}

function beChromaSelectVisible(checked) {
  const s = BE_CHROMA_STATE;
  for (const x of beChromaVisible()) {
    if (x.noOffer || x.pending || x.noBase) continue;
    if (checked) s.selected.add(x.itemId); else s.selected.delete(x.itemId);
  }
  beChromaRender();
}

function beChromaSetFilter(value) {
  BE_CHROMA_STATE.filter = String(value || '');
  beChromaRender();
}

function beChromaSetTier(value) {
  BE_CHROMA_STATE.tier = value || 'all';
  beChromaRender();
}

function beChromaSetBase(value) {
  BE_CHROMA_STATE.base = value || 'all';
  beChromaRender();
}

function beChromaSetKind(value) {
  BE_CHROMA_STATE.kind = value || 'all';
  beChromaRender();
}

// 余额不够时, 按价格从低到高保留能买得起的那些
function beChromaFitBalance() {
  const s = BE_CHROMA_STATE;
  const sorted = s.items.filter(x => !x.noOffer && !x.pending && !x.noBase).slice().sort((a, b) => a.price - b.price);
  let left = s.balance;
  const next = new Set();
  for (const x of sorted) {
    if (s.selected.has(x.itemId) && x.price <= left) { next.add(x.itemId); left -= x.price; }
  }
  s.selected = next;
  beChromaRender();
}

function beChromaSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function beChromaBuy() {
  const s = BE_CHROMA_STATE;
  if (s.busy) return;
  const list = beChromaSelected();
  if (!list.length) return;
  const cost = beChromaCost(list);
  if (cost > s.balance) {
    if (typeof alert === 'function') alert('精粹不够：还差 ' + beChromaFmt(cost - s.balance) + '。');
    return;
  }
  const ok = typeof confirm === 'function'
    ? confirm('将花费 ' + beChromaFmt(cost) + ' 蓝色精粹，购买 ' + list.length + ' 件商品。\n购买不可撤销，确定继续吗？')
    : true;
  if (!ok) return;

  s.busy = true;
  s.stop = false;
  s.done = 0;
  s.fail = 0;
  beChromaRender();
  let lastError = '';
  for (let i = 0; i < list.length; i++) {
    if (s.stop) break;
    const x = list[i];
    beChromaStatus('购买中 ' + (i + 1) + ' / ' + list.length + '：' + x.name);
    try {
      const r = await beChromaLcu('POST', '/lol-purchase-widget/v3/purchaseOffer', {
        offerId: x.offerId,
        currencyType: 'IP',
        quantity: 1,
        price: x.price
      });
      if (r && typeof r === 'object' && (r.errorCode || r.orderState === 'FAIL' || r.orderState === 'IN_PROGRESS')) {
        throw new Error(r.message || r.errorCode || '下单未成功');
      }
      s.done++;
      s.balance = Math.max(0, s.balance - x.price);
      const at = s.items.findIndex(y => y.itemId === x.itemId);
      if (at >= 0) s.items.splice(at, 1);
      s.selected.delete(x.itemId);
    } catch (e) {
      s.fail++;
      lastError = e && e.message ? e.message : String(e);
      s.stop = true; // 第一笔失败就停, 不在可能已失效的状态下继续扣钱
    }
    beChromaRender();
    if (!s.stop && i < list.length - 1) await beChromaSleep(450);
  }
  // 以客户端为准重新对账, 不用本地推算值覆盖 —— 按列表里实际出现过的类型清各自库存
  try { s.balance = await beChromaWallet(); } catch (e) {}
  const sweepTypes = [...new Set(s.items.map(x => x.invType === 'RECOLOR' ? 'CHAMPION_SKIN' : x.invType).filter(Boolean))];
  for (const t of sweepTypes) {
    try {
      const inv = await beChromaLcu('GET', '/lol-inventory/v2/inventory/' + t);
      if (Array.isArray(inv)) {
        const owned = new Set(inv.map(x => Number(x.itemId)).filter(Boolean));
        s.items = s.items.filter(x =>
          (x.invType === 'RECOLOR' ? 'CHAMPION_SKIN' : x.invType) !== t || !owned.has(x.itemId));
      }
    } catch (e) {}
  }
  s.busy = false;
  s.stop = false;
  beChromaRender();
  const msg = '完成：成功 ' + s.done + ' 个，失败 ' + s.fail + ' 个。'
    + (lastError ? '\n最后一个错误：' + lastError : '');
  beChromaStatus(msg);
  if (typeof alert === 'function' && s.fail) alert(msg);
}

function beChromaStop() {
  BE_CHROMA_STATE.stop = true;
  beChromaStatus('正在停止…（当前这一笔完成后停下）');
}

function beChromaInit() {
  // 只做事件接线, 不在这里发请求 —— 进页面时才加载
  const search = document.getElementById('beChromaSearch');
  if (search) search.addEventListener('input', e => beChromaSetFilter(e.target.value));
}
