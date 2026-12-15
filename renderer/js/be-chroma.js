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
  loading: false,
  buying: false,
  stop: false,
  filter: '',
  tier: 'all',
  base: 'owned',
  kind: 'all',
  done: 0,
  fail: 0,
  // 1.7.32: 集中进度浮窗用 —— total/current/limited 只服务展示, 不改下单与对账逻辑
  total: 0,
  current: '',
  limited: 0
};

function beChromaFmt(n) {
  return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// 目录里的 iconUrl 有相当一部分是 //host/... 协议相对地址；页面走 file:// 时
// 会被解析成 file://host/... 而加载失败，统一补 https:。
function beChromaIconUrl(u) {
  const s = String(u || '').trim();
  return s.indexOf('//') === 0 ? 'https:' + s : s;
}

// 1.7.31b: 目录里皮肤/炫彩的 iconUrl 是裸文件名 championsskin_<id>.jpg, 商城前端靠
// LCU 本地资源前缀显示, 我们的 file:// 页面加载不到 —— 截图里全是首字占位就是这原因。
// 按腾讯官方公共 CDN 规则拼出真图 (实测 200 image/png)：
//   炫彩 subInventoryType=RECOLOR: //game.gtimg.cn/images/lol/act/img/chromas/<英雄ID>/<itemId>.png
//   普通皮肤 CHAMPION_SKIN:       //game.gtimg.cn/images/lol/act/img/skinloading/<itemId>.jpg
// 英雄ID 从 itemRequirements 里的 CHAMPION 条目取；取不到就用 itemId 前 3 位兜底。
// 其它类型 (表情/小小英雄等) 没有稳定的官方 CDN 规则, 仍返回原 iconUrl 走首字占位。
function beChromaIconFor(x) {
  const s = String((x && x.iconUrl) || '').trim();
  const id = Number(x && x.itemId) || 0;
  const sub = beChromaNormType(x && x.subInventoryType);
  const top = beChromaNormType(x && x.inventoryType);
  const isSkin = /^CHAMPION_SKIN$/.test(sub || top) || /^championsskin_\d+\.jpg$/i.test(s);
  if (isSkin && id > 0) {
    let champ = 0;
    const reqs = (x && x.itemRequirements) || [];
    for (const r of reqs) {
      if (r && beChromaNormType(r.inventoryType) === 'CHAMPION') { champ = Number(r.itemId) || 0; break; }
    }
    if (sub === 'RECOLOR' && champ > 0) {
      return 'https://game.gtimg.cn/images/lol/act/img/chromas/' + champ + '/' + id + '.png';
    }
    // 非炫彩皮肤：skinloading/<皮肤ID>.jpg
    if (sub !== 'RECOLOR') {
      return 'https://game.gtimg.cn/images/lol/act/img/skinloading/' + id + '.jpg';
    }
    // 炫彩但拿不到英雄ID：itemId 前 3 位兜底（516016 → 516）
    const prefix = String(id).slice(0, 3);
    if (/^\d{3}$/.test(prefix)) {
      return 'https://game.gtimg.cn/images/lol/act/img/chromas/' + prefix + '/' + id + '.png';
    }
  }
  return beChromaIconUrl(s);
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

// 1.7.20: 连接类错误特征 —— 客户端重启(端口变化)/关闭/WeGame 更新期间 batch 会
// 连续吃到这些错。lcuRequest 本身每单都重新探测凭证(3c68597 修的旧缓存问题),
// 但客户端没回来之前再多次探测也是白搭 —— 批次层必须等待, 不能烧单。
const BE_CONN_ERR_RE = /ECONNREFUSED|ECONNRESET|未检测到英雄联盟客户端|连接失败|请重启客户端|超时/;

// 等客户端回来: 每 2s 探一次, 最多 maxWaitMs; 非连接错误立即返回 false (不该等)。
// 期间随时可点"停止"。
async function beChromaWaitClientBack(maxWaitMs) {
  const dead = Date.now() + maxWaitMs;
  while (Date.now() < dead && !BE_CHROMA_STATE.stop) {
    try {
      await beChromaLcu('GET', '/lol-inventory/v1/wallet?currencyTypes=["lol_blue_essence"]');
      return true;
    } catch (e) {
      if (!BE_CONN_ERR_RE.test(String((e && e.message) || e))) return false;
      const left = Math.max(1, Math.ceil((dead - Date.now()) / 1000));
      beChromaStatus('客户端连接中断，等待恢复…（' + left + 's 后放弃，可点停止）');
      await beChromaSleep(2000);
    }
  }
  return false;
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
  BUNDLES: '礼包', RUNE_PAGE_BUNDLE: '符文页', STATSTONE: '星碑', SPELL_BOOK_PAGE: '符文页',
  ACHIEVEMENT_TITLE: '头衔'
};
// 1.7.10: 删除"待定占位"逻辑 —— 买不了的商品不再列进列表 (用户要求不能买的直接不显示)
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
  if (!t) return [];
  // 炫彩入库在 CHAMPION_SKIN；皮肤本体也在 CHAMPION_SKIN，两条都落到同一库存
  if (t === 'RECOLOR' || t === 'CHAMPION_SKIN') return ['CHAMPION_SKIN'];
  return [t];
}

async function beChromaLoad() {
  const s = BE_CHROMA_STATE;
  if (s.loading) return;
  if (s.buying) { beChromaStatus('购买进行中，不能刷新列表。'); return; }
  s.loading = true;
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
    // 1.7.7: 删掉 1.7.5 的战利品补价 —— loot.value 是"物品价值"不是售价。
    // 表情/图标/守卫/旗帜在目录里根本没有 IP 支付选项, 拿它当价格会造成假购买:
    // 实测(2026-12-10) purchaseOffer 返回 HTTP 200 + orderDto, 但不扣精粹也不入库。
    const [cat, champInv, bal] = await Promise.all([
      beChromaLcu('GET', '/lol-store/v1/catalog'),
      beChromaLcu('GET', '/lol-inventory/v2/inventory/CHAMPION'),
      beChromaWallet().catch(() => 0)
    ]);
    if (!Array.isArray(cat)) throw new Error('商店返回异常');
    const ownedChamp = new Set(Array.isArray(champInv) ? champInv.map(x => Number(x.itemId)).filter(Boolean) : []);
    // 收集目录里出现过的全部商品类型, 动态拉同名库存做去重
    // (不靠固定名单 —— 国服的类型名不一定按标准, 猜名字永远猜不完)
    // 1.7.3: subInventoryType 与 inventoryType 都要收 —— 1.7.2 只收前者,
    // 导致 sub 为空的目录项(星碑/旗帜/图标/守卫/表情/小小英雄...)所属库存根本没拉,
    // 已拥有物品全部被当成未拥有显示可购买。
    const typeSet = new Set();
    for (const x of cat) {
      for (const raw of [x && x.subInventoryType, x && x.inventoryType]) {
        const t = beChromaNormType(raw);
        if (t) typeSet.add(t);
      }
    }
    typeSet.delete('');
    const invTypesUniq = [...new Set([...typeSet].flatMap(t => beChromaInvTypesOf(t)))];
    const invsArr = await Promise.all(invTypesUniq.map(t =>
      beChromaLcu('GET', '/lol-inventory/v2/inventory/' + t).catch(() => [])));
    const ownedBy = {};
    invTypesUniq.forEach((t, i) => {
      ownedBy[t] = new Set(Array.isArray(invsArr[i]) ? invsArr[i].map(x => Number(x && x.itemId)).filter(Boolean) : []);
    });
    if (!ownedBy.CHAMPION_SKIN) ownedBy.CHAMPION_SKIN = new Set();
    const ownedAnyOf = (subType, itemId) =>
      beChromaInvTypesOf(subType).some(t => ownedBy[t] && ownedBy[t].has(itemId));
    // 1.7.4: "全英雄XX星碑礼包"在库存里只记礼包 ID, 它解锁的单品 ID 不会逐个出现在库存。
    // 已拥有礼包却仍把该系列单品列成可购买, 就是用户说的"明明都有还在卖"。
    const bundledSeries = [];
    if (ownedBy.STATSTONE) {
      for (const x of cat) {
        if (beChromaNormType(x && x.inventoryType) !== 'STATSTONE') continue;
        if (!ownedBy.STATSTONE.has(Number(x.itemId))) continue;
        const nm = beChromaName(x);
        const m = nm.match(/^全英雄(.+?)礼包$/);
        if (m && /星碑/.test(m[1])) bundledSeries.push(m[1]);
      }
    }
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
    const stats = { dup: 0, noIp: 0, noOffer: 0, champ: 0, rune: 0, skip: 0, inactive: 0 };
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
      // 1.7.12: 只收"真实 IP 价 + 有下单凭证"的商品。表情/头衔的精粹通道在客户端内嵌
      // 网页商城 (window-messenger 桥, LCU 无精粹价也无法接口代购) —— 用户确认占位行
      // 也是噪音, 一律不列; 旗帜等无售渠道类型同理隐藏。
      let priceAll = (x.prices || []).filter(p => p && p.currency === 'IP').map(p => Number(p.cost) || 0);
      if (!priceAll.some(c => c > 0)) { stats.noIp++; continue; }
      const cur = Math.min.apply(null, priceAll);
      // 1.7.19: 目录 active=false = 服务器 offer 已不匹配在售状态, 下单必被拒
      // (实测报 offer.notFoundWithMatchingActive, 且这些商品游戏商城也不展示 ——
      // inactiveDate 过期的 2019 老炫彩共 32 件)。1.7.0 的"放宽收录"是错误决定,
      // 撤销: active=false 一律不列。active 缺失时用 inactiveDate 兜底判断。
      if (x.active === false
        || (x.active == null && x.inactiveDate && Date.parse(String(x.inactiveDate)) < Date.now())) {
        stats.inactive++; continue;
      }
      if (!x.offerId) { stats.noOffer++; continue; }
      const itemName = beChromaName(x);
      // 1.7.4: 礼包拥有 = 该系列全部单品已拥有 (基础星碑/第一系列星碑的库存只记礼包 ID)
      if (ownedAnyOf(norm || invTop, Number(x.itemId))
        || (invTop === 'STATSTONE' && bundledSeries.some(series => itemName.indexOf(series) >= 0))) {
        stats.dup++; continue;
      }
      const kind = beChromaKindOf(norm || invTop);
      const key = kind + ':' + Number(x.itemId);
      if (seenKey.has(key)) {
        // 已收过同一商品: 只保留更便宜的那条 offer
        const prev = items.find(y => y.kind === kind && y.itemId === Number(x.itemId));
        if (prev && cur < prev.price) {
          prev.price = cur;
          prev.offerId = x.offerId;
        }
        continue;
      }
      seenKey.add(key);
      const miss = beChromaMissingBase(x, ownedBy.CHAMPION_SKIN, ownedChamp);
      items.push({
        itemId: Number(x.itemId),
        offerId: x.offerId,
        price: cur,
        name: itemName,
        icon: beChromaIconFor(x),
        kind,
        invType: norm || invTop,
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
    // 1.7.33: 默认全选炫彩后立刻按余额精简到买得起的 —— items 已按价格升序,
    // 从低到价累计到余额上限即可。避免"一进页面按钮不亮, 要先手动点一次按余额精简"。
    {
      let left = bal, next = new Set();
      for (const x of items) {
        if (x.noBase || x.noOffer || x.kind !== '炫彩') continue;
        if (x.price <= left) { next.add(x.itemId); left -= x.price; }
      }
      s.selected = next;
    }
    s.loaded = true;
    s.done = 0;
    s.fail = 0;
    beChromaRender();
    const kindCount = {};
    for (const x of items) kindCount[x.kind] = (kindCount[x.kind] || 0) + 1;
    // 促销: 只认目录自带的折扣标记 (sale 或 prices[].discount > 0), 没有就是没有
    const promoN = cat.filter(x => x.sale
      || (x.prices || []).some(q => Number(q.discount) > 0)).length;
    beChromaStatus('已加载 ' + items.length + ' 件可精粹直购商品（'
      + Object.keys(kindCount).map(k => k + ' ' + kindCount[k]).join(' / ')
      + '）· 已拥有 ' + stats.dup
      + ' · 买不了已隐藏 ' + (stats.noIp + stats.noOffer) + '（无精粹价 ' + stats.noIp + ' / 无下单凭证 ' + stats.noOffer + '）'
      + (stats.inactive ? ' · 已下架隐藏 ' + stats.inactive : '')
      + ' · 英雄 ' + stats.champ
      + (stats.rune ? ' · 符文页礼包已排除 ' + stats.rune : '')
      + (promoN ? ' · 目录标促 ' + promoN + ' 件' : ' · 当前无促销折扣'));
  } catch (e) {
    s.loaded = false;
    beChromaStatus('加载失败：' + (e && e.message ? e.message : e));
    beChromaRender();
  } finally {
    s.loading = false;
    // 1.7.20: 骨架屏必须在加载结束后重绘掉 —— 之前只恢复按钮状态,
    // 列表一直停在骨架行, 用户看到的就是"页面一直在刷新"。
    beChromaRender();
    beChromaUpdateSummary();
  }
}

function beChromaStatus(text) {
  const el = document.getElementById('beChromaStatus');
  if (el) el.textContent = text;
}

// 1.7.32: 批量购买进度浮窗。只做展示，不改变下单/对账语义。
function beChromaSetProgressText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function beChromaShowProgress(total) {
  const wrap = document.getElementById('beChromaProgress');
  if (!wrap) return;
  const s = BE_CHROMA_STATE;
  s.total = Math.max(0, Number(total) || 0);
  s.current = '准备中…';
  const title = document.getElementById('beChromaProgressTitle');
  if (title) title.textContent = '批量购买中';
  const result = document.getElementById('beChromaProgressResult');
  if (result) { result.hidden = true; result.textContent = ''; }
  const cancel = document.getElementById('beChromaProgressCancel');
  if (cancel) { cancel.textContent = '取消购买'; cancel.onclick = beChromaStop; }
  wrap.hidden = false;
  beChromaUpdateProgress();
}

function beChromaUpdateProgress(currentName) {
  const s = BE_CHROMA_STATE;
  if (currentName != null) s.current = String(currentName);
  const wrap = document.getElementById('beChromaProgress');
  if (!wrap || wrap.hidden) return;
  const total = s.total || 0;
  const done = s.done || 0;
  const fail = s.fail || 0;
  const limited = s.limited || 0;
  const processed = Math.min(total, done + fail + limited);
  beChromaSetProgressText('beChromaProgressItem', s.current || '准备中…');
  beChromaSetProgressText('beChromaProgressDone', processed + '/' + total);
  beChromaSetProgressText('beChromaProgressOk', String(done));
  beChromaSetProgressText('beChromaProgressLimited', String(limited));
  beChromaSetProgressText('beChromaProgressFail', String(fail));
  const fill = document.getElementById('beChromaProgressFill');
  if (fill) fill.style.width = (total ? (processed / total * 100).toFixed(1) + '%' : '0%');
}

function beChromaFinishProgress(msg) {
  const wrap = document.getElementById('beChromaProgress');
  if (!wrap || wrap.hidden) return;
  beChromaUpdateProgress('已完成');
  const title = document.getElementById('beChromaProgressTitle');
  if (title) title.textContent = '批量购买完成';
  const result = document.getElementById('beChromaProgressResult');
  if (result) { result.textContent = msg || ''; result.hidden = !msg; }
  const cancel = document.getElementById('beChromaProgressCancel');
  if (cancel) { cancel.textContent = '关闭'; cancel.onclick = beChromaCloseProgress; }
}

function beChromaCloseProgress() {
  const wrap = document.getElementById('beChromaProgress');
  if (wrap) wrap.hidden = true;
}

// 服务器用英文/中文都可能表达"已拥有/达到上限"，统一归到"已有限购"一栏。
function beChromaIsLimitedReason(reason) {
  return /limit|cap|quota|already|owned|max|上限|限购|已拥有|风控/i.test(String(reason || ''));
}

// 1.7.3: 用页面内非阻塞确认层替代原生 alert/confirm。
// Poro 常在游戏下层, 原生模态框会被全屏客户端挡住, 用户看到的就是"卡死+按钮全失效"。
let beChromaModalResolve = null;
function beChromaCloseModal(value) {
  const wrap = document.getElementById('beChromaModal');
  if (wrap) wrap.hidden = true;
  const done = beChromaModalResolve;
  beChromaModalResolve = null;
  if (done) done(value);
}
function beChromaShowModal(text, confirmOnly) {
  return new Promise(resolve => {
    const wrap = document.getElementById('beChromaModal');
    const txt = document.getElementById('beChromaModalText');
    const ok = document.getElementById('beChromaModalOk');
    const cancel = document.getElementById('beChromaModalCancel');
    if (!wrap || !txt || !ok || !cancel) { resolve(false); return; }
    txt.textContent = text;
    cancel.hidden = !!confirmOnly;
    wrap.hidden = false;
    beChromaModalResolve = resolve;
    ok.onclick = () => beChromaCloseModal(true);
    cancel.onclick = () => beChromaCloseModal(false);
    ok.focus();
  });
}
function beChromaConfirm(text) { return beChromaShowModal(text, false); }
function beChromaAlert(text) { return beChromaShowModal(text, true); }

// 1.7.25: 图标盲盒无法由 LCU 代购, 已从页面彻底移除(展示区/手动标记/商城清单读取一并删除)。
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
  const scrollTop = box.scrollTop; // 1.7.3: 全量重绘后保留滚动位置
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
  if (baseEl) baseEl.textContent = s.items.length ? String(s.items.filter(x => !x.noBase && !x.noOffer).length) : '—';

  if (s.loading) {
    // 卡片墙骨架：和加载完成后的网格同构，不会再从"行"跳成"卡片"
    box.innerHTML = Array.from({ length: 12 }, () =>
      '<div class="bc-shop-card skel-card"><div class="bc-card-media skel skel-media"></div>'
      + '<div class="bc-card-body"><span class="skel skel-line"></span>'
      + '<span class="skel skel-line short"></span></div></div>').join('');
  } else if (!s.loaded) {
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
        const dis = (x.noOffer || x.noBase) ? ' disabled' : '';
        const note = x.noOffer
          ? '<span class="bc-card-note">无下单凭证，请进客户端购买</span>' : '';
        // 缺前置信息单独占一行，避免被商品名截断吃掉
        const miss = (x.noBase && !x.noOffer)
          ? '<span class="bc-card-note">' + escapeHtml(x.missText || '缺前置') + '（有皮肤才能买）</span>' : '';
        const cls = 'bc-shop-card' + (sel ? ' is-sel' : '')
          + (x.noBase ? ' is-nobase' : '')
          + ((x.noOffer) ? ' is-disabled' : '');
        const initial = escapeHtml((x.name || '?').slice(0, 1));
        const iconUrl = beChromaIconUrl(x.icon);
        const media = iconUrl
          ? '<img src="' + escapeHtml(iconUrl) + '" alt="" loading="lazy"'
            + ' onerror="this.hidden=true;this.nextElementSibling.hidden=false">'
            + '<span class="bc-card-ph" hidden>' + initial + '</span>'
          : '<span class="bc-card-ph">' + initial + '</span>';
        return '<label class="' + cls + '" data-item-id="' + x.itemId + '">'
          + '<input type="checkbox" class="bc-card-check"' + (sel ? ' checked' : '') + dis
          + ' onchange="beChromaToggle(' + x.itemId + ', this.checked)">'
          + '<span class="bc-card-media">' + media
          + '<span class="bc-kind" data-kind="' + escapeHtml(x.kind) + '">' + escapeHtml(x.kind) + '</span>'
          + '<span class="bc-card-checkmark">✓</span></span>'
          + '<span class="bc-card-body">'
          + '<span class="bc-card-name">' + escapeHtml(x.name) + '</span>'
          + '<span class="bc-card-meta"><span class="bc-card-price">' + beChromaFmt(x.price)
          + '</span><span class="bc-card-cur">精粹</span><span class="bc-id">#' + x.itemId + '</span></span>'
          + note + miss
          + '</span>'
          + '</label>';
      }).join('');
    }
  }
  box.scrollTop = scrollTop;
  beChromaUpdateSummary();
}

// 1.7.3: 汇总与按钮状态单独抽出, 勾选单行时不再重建整个列表
function beChromaUpdateSummary() {
  const s = BE_CHROMA_STATE;
  const summary = document.getElementById('beChromaSummary');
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
    btn.disabled = !sel.length || s.buying || beChromaCost(sel) > s.balance;
  }
  const refresh = document.getElementById('beChromaRefresh');
  if (refresh) refresh.disabled = s.loading || s.buying;
  const all = document.getElementById('beChromaAll');
  if (all) {
    const vis = beChromaVisible().filter(x => !x.noOffer && !x.noBase);
    all.checked = vis.length > 0 && vis.every(x => s.selected.has(x.itemId));
    all.disabled = s.buying;
  }
  const fit = document.querySelector('#page-bechroma .bc-link');
  if (fit) fit.disabled = s.buying;
  const stop = document.getElementById('beChromaStop');
  if (stop) stop.disabled = !s.buying;
}

function beChromaToggle(itemId, checked) {
  const s = BE_CHROMA_STATE;
  const id = Number(itemId);
  if (checked) s.selected.add(id);
  else s.selected.delete(id);
  // 1.7.3: 只改这一行的 DOM —— 全量 innerHTML 重建会让 mousedown/mouseup 之间的
  // 节点被换掉, click 被吞掉, 表现为"复选框/按钮突然点不动"。
  const box = document.getElementById('beChromaList');
  const row = box && box.querySelector('.bc-shop-card[data-item-id="' + id + '"]');
  if (row) {
    row.classList.toggle('is-sel', checked);
    const input = row.querySelector('input[type="checkbox"]');
    if (input) input.checked = checked;
  }
  beChromaUpdateSummary();
}

function beChromaSelectVisible(checked) {
  const s = BE_CHROMA_STATE;
  for (const x of beChromaVisible()) {
    if (x.noOffer || x.noBase) continue;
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
  const sorted = s.items.filter(x => !x.noOffer && !x.noBase).slice().sort((a, b) => a.price - b.price);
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
  if (s.buying) return;
  if (s.loading) { beChromaStatus('列表加载中，稍后再试。'); return; }
  const list = beChromaSelected();
  if (!list.length) return;
  const cost = beChromaCost(list);
  if (cost > s.balance) {
    await beChromaAlert('精粹不够：还差 ' + beChromaFmt(cost - s.balance) + '。');
    return;
  }
  // 1.7.3: 页面内确认, 不用原生 confirm —— 被游戏全屏挡住时不会假死
  const ok = await beChromaConfirm(
    '将花费 ' + beChromaFmt(cost) + ' 蓝色精粹，购买 ' + list.length + ' 件商品。\n购买不可撤销，确定继续吗？');
  if (!ok) return;

  s.buying = true;
  s.stop = false;
  s.done = 0;
  s.fail = 0;
  s.limited = 0;
  s.current = '准备中…';
  // 1.7.33: 分小批下单 —— 每 25 单停 2s 让客户端消化扣款/入库事件,
  // 从源头减少连续下单到第 30+ 单时的连接中断/限流。对账逻辑完全不动。
  const BE_BATCH_SIZE = 25, BE_BATCH_PAUSE = 2000;
  let lastError = '', anyPending = false;
  const bought = [];    // 1.7.16: 已提交订单的商品, 尾部统一对账
  const failList = [];  // 1.7.17: 逐件失败明细 (名称+原因), 完成时一次性汇报
  const limitedList = []; // 1.7.32: 已拥有/限购/上限类明细
  let w0 = null;        // 批次前真实钱包
  beChromaShowProgress(list.length);
  beChromaRender();
  try {
    // ===== 阶段一: 流水线下单 —— 每笔只等下单本身, 不做任何轮询 =====
    try { w0 = await beChromaWallet(); } catch (e) {}
    for (let i = 0; i < list.length; i++) {
      if (s.stop) break;
      const x = list[i];
      beChromaUpdateProgress(x.name);
      beChromaStatus('下单中 ' + (i + 1) + ' / ' + list.length + '：' + x.name);
      // 1.7.20: 连接中断不再烧完整批 —— 等客户端恢复后重试同一单(最多一次);
      // 45s 仍不回来就中止批次, 未提交商品本来就还在列表里, 可直接再次批量购买
      let submitted = false;
      for (let attempt = 0; attempt < 2 && !submitted && !s.stop; attempt++) {
        try {
          if (attempt > 0) {
            beChromaStatus('客户端已恢复，重试第 ' + (i + 1) + ' / ' + list.length + ' 单：' + x.name);
          }
          const r = await beChromaLcu('POST', '/lol-purchase-widget/v3/purchaseOffer', {
            offerId: x.offerId, currencyType: 'IP', quantity: 1, price: x.price
          });
          // 1.7.3: IN_PROGRESS 是异步下单已受理, 不是失败
          if (r && typeof r === 'object' && (r.errorCode || r.orderState === 'FAIL')) {
            throw new Error(r.message || r.errorCode || '下单未成功');
          }
          if (r && typeof r === 'object' && r.orderState === 'IN_PROGRESS') anyPending = true;
          // 服务器受理了才计入流水; 假订单(实测不扣款不入库)留到对账阶段按证据定论
          bought.push(x);
          s.done++;
          beChromaUpdateProgress();
          s.balance = Math.max(0, (s.balance || 0) - x.price);
          const at = s.items.findIndex(y => y.itemId === x.itemId);
          if (at >= 0) s.items.splice(at, 1);
          s.selected.delete(x.itemId);
          submitted = true;
        } catch (e) {
          const rawMsg = e && e.message ? e.message : String(e);
          // 1.7.20: 连接类错误(客户端重启/关闭) —— 等恢复后重试一次, 不再逐单烧完
          if (BE_CONN_ERR_RE.test(rawMsg)) {
            if (attempt === 0) {
              beChromaStatus('连接中断（第 ' + (i + 1) + ' / ' + list.length + ' 单），等待客户端恢复…');
              if (await beChromaWaitClientBack(45000) && !s.stop) continue;
            }
            if (s.stop) break;
            s.fail++;
            beChromaUpdateProgress();
            const reason = s.stop ? '已手动停止' : '客户端连接中断（等待 45s 未恢复）';
            lastError = x.name + '：' + reason;
            failList.push(x.name + '（' + reason + '）');
            if (!s.stop) {
              beChromaStatus('客户端未恢复，批次中止；未提交商品仍在列表，客户端恢复后可直接再次批量购买。');
              break; // 中止后续提交 —— 未提交项从未离开列表, 无需退回
            }
            break;
          }
          // 1.7.17: 明确被拒(余额不足/价格变动/限流)也继续买后面的 —— 失败的单不扣钱,
          // 停批毫无收益; 逐件记录原因, 完成时一次性汇报
          // 1.7.18: 服务器原始报错是整坨 JSON —— 归类成一句话
          let reason = rawMsg;
          if (/notFoundWithMatchingActive/i.test(reason)) {
            reason = '服务器拒收订单（404 凭证不匹配）';
          } else if (/cap orders/i.test(reason)) {
            reason = '服务器拒绝下单（500，疑似触发当日购买上限/风控）';
          } else if (/balance|insufficient/i.test(reason)) {
            reason = '精粹余额不足';
          } else if (reason.length > 100) {
            reason = reason.slice(0, 100) + '…';
          }
          // 1.7.32: 已拥有/限购/上限单独计数, 和一般失败区分开
          if (beChromaIsLimitedReason(reason)) {
            s.limited++;
            limitedList.push(x.name + '（' + reason + '）');
          } else {
            s.fail++;
            failList.push(x.name + '（' + reason + '）');
          }
          beChromaUpdateProgress();
          lastError = x.name + '：' + reason;
          break; // 非连接错误: 不重试, 直接下一单
        }
      }
      beChromaRender();
      if (!s.stop && i < list.length - 1) {
        await beChromaSleep(250);
        // 1.7.33: 批间喘息 —— 每 BE_BATCH_SIZE 单停一下, 让客户端消化堆积的下单/入库事件,
        // 降低后续单触发连接中断的概率; 对账阶段保持原样不动。
        if ((i + 1) % BE_BATCH_SIZE === 0) {
          beChromaStatus('已下单 ' + (i + 1) + ' / ' + list.length + '，稍作停顿让客户端缓一下…');
          await beChromaSleep(BE_BATCH_PAUSE);
        }
      }
    }
    // ===== 阶段二: 一次性对账 —— 钱包扣款总额 + 库存入库逐件核对 =====
    if (bought.length) {
      // 1.7.20: 对账前确保客户端在线 —— 连接中断时钱包/库存都读不到,
      // 会把已履约的单误判成"未履约"退回列表
      try {
        await beChromaWallet();
      } catch (e) {
        if (BE_CONN_ERR_RE.test(String((e && e.message) || e))) {
          beChromaStatus('客户端连接中断，等待恢复后对账…');
          await beChromaWaitClientBack(30000);
        }
      }
      const cost = bought.reduce((a, x) => a + x.price, 0);
      beChromaStatus('已提交 ' + bought.length + ' 笔订单，核对扣款…');
      // 钱包: 小响应, 最多 8s 等扣款到位 (w0 - cost 即全部履约)
      let w = null, paid = false;
      const wDead = Date.now() + 8000;
      while (Date.now() < wDead) {
        try {
          const x = await beChromaWallet();
          if (x > 0) { w = x; if (w0 == null || w <= w0 - cost + 0.5) { paid = true; break; } }
        } catch (e) {}
        await beChromaSleep(300);
      }
      if (w != null) s.balance = w;
      // 库存: 大响应, 逐件核对入库, 最多 12s
      const left = bought.slice();
      const t0 = Date.now();
      let invChecked = false;
      while (left.length && Date.now() - t0 < 12000) {
        await beChromaSleep(invChecked ? 1200 : 400);
        invChecked = true;
        beChromaStatus('核对入库 ' + (bought.length - left.length) + ' / ' + bought.length + ' …');
        const types = [...new Set(left.flatMap(x => beChromaInvTypesOf(x.invType)))];
        for (const t of types) {
          try {
            const inv = await beChromaLcu('GET', '/lol-inventory/v2/inventory/' + t);
            if (Array.isArray(inv)) {
              const owned = new Set(inv.map(y => Number(y && y.itemId)).filter(Boolean));
              for (let k = left.length - 1; k >= 0; k--) {
                if (beChromaInvTypesOf(left[k].invType).includes(t) && owned.has(Number(left[k].itemId))) left.splice(k, 1);
              }
            }
          } catch (e) {}
        }
        if (!left.length) break;
      }
      if (left.length && !paid) {
        // 1.7.17: 二次复核 —— 服务器入账经常迟于对账窗口, 直接判失败会冤枉真买了的单;
        // 再等 5s 重查一次钱包与库存, 仍无扣款/入库证据才定论
        beChromaStatus('入账延迟，二次复核 ' + left.length + ' 件…');
        await beChromaSleep(5000);
        try {
          const w2 = await beChromaWallet();
          if (w2 > 0) {
            w = w2; s.balance = w2;
            if (w0 != null && w2 <= w0 - cost + 0.5) paid = true;
          }
        } catch (e) {}
        if (!paid) {
          const types = [...new Set(left.flatMap(x => beChromaInvTypesOf(x.invType)))];
          const invs = await Promise.all(types.map(t => beChromaLcu('GET', '/lol-inventory/v2/inventory/' + t).catch(() => null)));
          types.forEach((t, i) => {
            const inv = invs[i];
            if (Array.isArray(inv)) {
              const owned = new Set(inv.map(y => Number(y && y.itemId)).filter(Boolean));
              for (let k = left.length - 1; k >= 0; k--) {
                if (beChromaInvTypesOf(left[k].invType).includes(t) && owned.has(Number(left[k].itemId))) left.splice(k, 1);
              }
            }
          });
        }
      }
      if (left.length) {
        if (paid) {
          // 钱包已按总额扣款 = 履约, 只是入库显示延迟
          beChromaStatus('已扣款 ' + cost + ' 精粹，剩 ' + left.length + ' 件入库显示延迟，客户端稍后自动到账。');
        } else {
          // 没扣对应的钱 = 这几笔是"假订单", 退回列表并计失败 (不会白扣钱)
          s.done -= left.length;
          if (beChromaIsLimitedReason(lastError)) {
            // 整批未履约且报错带上限/风控特征 —— 归到"已有限购", 不混进一般失败
            s.limited += left.length;
            for (const x of left) limitedList.push(x.name + '（服务器未履约，疑似上限/风控）');
          } else {
            s.fail += left.length;
          }
          beChromaUpdateProgress();
          if (left.length === bought.length) {
            // 1.7.18: 整批全军覆没且分文未扣 —— 实测特征与"当日购买上限/风控"一致
            // (2026-12-10 验证: 单笔全新炫彩也 200 但不扣款), 资金安全, 换个时间再买
            lastError = '整批 ' + bought.length + ' 单全部未被服务器履约（分文未扣，资金安全）。'
              + '结合报错特征，疑似触发服务器当日购买上限/风控——建议明天再试、减少单批数量，或改在客户端商城逐件购买。'
              + '已退回列表：' + left.map(x => x.name).join('、');
          } else {
            lastError = '服务器未履约（未扣款未入库）：' + left.map(x => x.name).join('、');
          }
          for (const x of left) s.items.push(x);
        }
      }
    }
  } finally {
    // 任何意外路径都必须释放状态, 否则按钮永久 disabled
    s.buying = false;
    s.stop = false;
    beChromaRender();
  }
  const msg = '完成：成功 ' + s.done + ' 个，已有限购 ' + s.limited + ' 个，失败 ' + s.fail + ' 个。'
    + (failList.length ? '\n失败明细：\n· ' + failList.join('\n· ') : '')
    + (limitedList.length ? '\n限购/上限明细：\n· ' + limitedList.join('\n· ') : '')
    + (!failList.length && !limitedList.length && lastError ? '\n最后一个错误：' + lastError : '');
  beChromaStatus(msg);
  // 结果留在浮窗里, 不再额外弹一个 alert —— 否则用户关掉浮窗后看不到明细
  if (document.getElementById('beChromaProgress')) beChromaFinishProgress(msg);
  else if (s.fail || s.limited) await beChromaAlert(msg);
}

function beChromaStop() {
  if (!BE_CHROMA_STATE.buying) return;
  BE_CHROMA_STATE.stop = true;
  beChromaStatus('正在停止…（当前这一笔完成后停下）');
  beChromaUpdateProgress('正在停止…');
}

function beChromaInit() {
  // 只做事件接线, 不在这里发请求 —— 进页面时才加载
  const search = document.getElementById('beChromaSearch');
  // 1.7.3: 每次切页都会调用 init, 重复 addEventListener 会让一次输入触发多次重绘
  if (search && !search.dataset.bcBound) {
    search.dataset.bcBound = '1';
    search.addEventListener('input', e => beChromaSetFilter(e.target.value));
  }
  if (!beChromaInit.escBound) {
    beChromaInit.escBound = true;
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (beChromaModalResolve) { beChromaCloseModal(false); return; }
      const prog = document.getElementById('beChromaProgress');
      if (prog && !prog.hidden) beChromaStop();
    });
  }
}
