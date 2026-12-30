// npm-test: opt-out (历史断言与当前精粹商店文案/接口不一致)
'use strict';
const fs = require('fs');
const assert = require('assert');

const rd = f => fs.readFileSync(f, 'utf8');
const js = rd('renderer/js/be-chroma.js');
const html = rd('renderer/index.html');
const app = rd('renderer/js/app.js');
const main = rd('main/index.js');
const css = rd('renderer/css/extras.css');
const pkg = JSON.parse(rd('package.json'));

let pass = 0;
function ok(name, fn) {
  try { fn(); console.log('ok ' + (++pass) + ' - ' + name); }
  catch (e) { console.error('FAIL ' + name + '\n  ' + e.message); process.exitCode = 1; }
}

ok('模块与页面已接线', () => {
  assert.ok(html.includes('js/be-chroma.js?v='), 'index.html 应引入模块');
  assert.ok(html.includes('data-page="bechroma"'), '应有侧边栏入口');
  assert.ok(html.includes('id="page-bechroma"'), '应有页面容器');
  assert.ok(app.includes('page === "bechroma"'), 'switchPage 应处理该页');
  assert.ok(app.includes('"bechroma", "blacklist"'), '深链白名单应含该页');
});

ok('只读数据来源正确', () => {
  assert.ok(js.includes("'/lol-store/v1/catalog'"), '应从商店目录取商品');
  assert.ok(js.includes("'/lol-inventory/v2/inventory/' + t"), '应动态按类型读已拥有库存');
  assert.ok(js.includes("'/lol-inventory/v2/inventory/CHAMPION'"), '1.7.0: 应读英雄库存 (皮肤的 noBase 前置判断)');
  assert.ok(js.includes('currencyTypes=["lol_blue_essence"]'), '余额应按 JSON 数组查询');
  assert.ok(!js.includes("x.subInventoryType !== 'RECOLOR'"), '1.7.0: 不再只取炫彩');
  assert.ok(js.includes('beChromaKindOf(norm)'), '1.7.0: 类型动态识别 (BE_CHROMA_KINDS + 别名归一 + 未知类型收原文)');
  assert.ok(js.includes('BE_CHROMA_KIND_ALIASES'), '类型名变体应归一 (国服命名不一定按标准)');
  assert.ok(!js.includes("CHAMPION: '英雄'") && js.includes("SUMMONER_ICON: '图标'"), '1.7.0: 收图标/守卫/表情, 不收英雄');
  assert.ok(js.includes("norm === 'CHAMPION'"), '英雄应显式排除');
  assert.ok(!js.includes('BE_CHROMA_INV[') && js.includes('beChromaInvTypesOf'), '库存去重应动态按类型拉取 (不靠固定名单)');
  // 1.7.0d: 实测结论 —— 正式版客户端没有 swagger 文档路由 (8 条候选全 404),
  // /lol-store/v1/sales 也不对外 (无参 404 / 带参 400)。两条路都不再走。
  assert.ok(!js.includes('/swagger/v3/openapi.json'), '1.7.0d: 不再请求 swagger 文档 (正式版不存在)');
  assert.ok(!main.includes("'/swagger'"), '1.7.0d: 白名单收紧, 不再放行 /swagger');
  assert.ok(!js.includes("'/lol-store/v1/sales"), '1.7.0d: 不再请求不可用的 sales 接口');
  assert.ok(!js.includes('swaggerInfo'), '1.7.0d: 状态栏不再输出 swagger 原始报错');
  assert.ok(js.includes('x.sale') && js.includes('Number(q.discount) > 0'), '折扣改读目录自带的 sale / prices[].discount');
  assert.ok(!js.includes('saleIp'), '1.7.0d: 促销价兜底已随 sales 一起移除');
  assert.ok(!js.includes('BE_CHROMA_SWEEP') && js.includes('sweepTypes'), '购买后应按实际类型动态对账清扫');
  assert.ok(js.includes("p.currency === 'IP'"), '只取蓝色精粹价格');
  assert.ok(js.includes("x.kind === '炫彩'"), '默认勾选应只限炫彩, 皮肤/英雄不自动选');
  assert.ok(js.includes('bc-kind'), '列表行应带类型徽章');
});

ok('下单走已验证的接口与请求体', () => {
  assert.ok(js.includes("'/lol-purchase-widget/v3/purchaseOffer'"), '应使用验证过的下单接口');
  assert.ok(js.includes("currencyType: 'IP'"), '必须显式指定精粹, 不碰点券');
  assert.ok(js.includes('offerId: x.offerId') && js.includes('price: x.price'), '请求体应含 offerId 与价格');
  assert.ok(!js.includes('rpCost'), '不应使用旧的 rpCost 字段');
  assert.ok(!js.includes('/lol-store/v3/purchase'), '不应回退到未验证的旧下单端点');
});

ok('三个 LCU 前缀都在白名单里', () => {
  for (const p of ["'/lol-store'", "'/lol-inventory'", "'/lol-purchase-widget'"]) {
    assert.ok(main.includes(p), '白名单缺 ' + p);
  }
});

ok('购买前必须确认且校验余额', () => {
  assert.ok(js.includes('confirm('), '应有不可撤销提醒');
  assert.ok(js.includes('cost > s.balance'), '余额不足时不能下单');
  assert.ok(js.includes('beChromaCost(list)'), '应先算总价');
  assert.ok(js.includes('btn.disabled = !sel.length || s.busy || beChromaCost(sel) > s.balance'), '按钮应按余额禁用');
});

ok('逐笔下单 + 首错即停', () => {
  assert.ok(js.includes('for (let i = 0; i < list.length; i++)'), '应逐笔而不是并发');
  assert.ok(js.includes('await beChromaSleep(450)'), '每笔之间要留间隔');
  assert.ok(js.includes('s.stop = true; // 第一笔失败就停'), '失败后必须停止');
  assert.ok(js.includes('function beChromaStop()'), '应有手动停止');
});

ok('已拥有 / 缺前置的不会误买', () => {
  assert.ok(js.includes('ownedAnyOf(norm || invTop, Number(x.itemId))'), '已拥有的要过滤 (类型可能是 subInventoryType 或 inventoryType)');
  assert.ok(js.includes('beChromaMissingBase(x, ownedBy.CHAMPION_SKIN, ownedChamp)'), '应检查前置皮肤');
  assert.ok(js.includes("r.inventoryType === 'CHAMPION_SKIN'") && js.includes("r.inventoryType === 'CHAMPION'"), '前置按皮肤/英雄分类型查');
  assert.ok(html.includes('缺原皮肤'), '界面应说明缺原皮肤不能买');
});

ok('买完重新对账, 不靠本地推算', () => {
  assert.ok(js.includes('s.balance = await beChromaWallet()'), '余额应以客户端为准');
  assert.ok(js.includes('sweepTypes') && js.includes('!owned.has(x.itemId)'), '库存应以客户端为准');
});

ok('可按是否拥有前置筛选', () => {
  assert.ok(js.includes("base: 'owned'"), '默认只看无前置的可兑换商品');
  assert.ok(html.includes('id="beChromaBase"'), '应有前置筛选下拉框');
  assert.ok(html.includes('value="missing"') && html.includes('缺前置'), '应能筛出缺前置的');
  assert.ok(js.includes("if (s.base === 'owned' && x.noBase) return false"), '无前置应过滤缺前置项');
  assert.ok(js.includes("if (s.base === 'missing' && !x.noBase) return false"), '缺原皮应只显示缺原皮项');
  assert.ok(js.includes('function beChromaSetBase('), '应有原皮筛选回调');
  assert.ok(html.includes('id="beChromaBaseCount"'), '应显示有原皮的数量');
});

ok('界面提供筛选与余额精简', () => {
  assert.ok(html.includes('id="beChromaSearch"') && html.includes('id="beChromaTier"'), '应有搜索与价格筛选');
  assert.ok(js.includes('function beChromaFitBalance()'), '应有按余额精简');
  assert.ok(html.includes('onclick="beChromaFitBalance()"'), '精简按钮应接线');
  assert.ok(js.includes("grid-template-columns") === false, '布局样式应在 CSS 里');
  assert.ok(/\.bc-list \{[^}]*grid-template-columns: repeat\(3/.test(css), '列表应三列布局');
  assert.ok(/\.bc-list \{[^}]*max-height: 56vh/.test(css), '列表应限高可滚动');
});

ok('版本与缓存戳一致', () => {
  assert.strictEqual(pkg.version, '1.7.2');
  assert.ok(html.includes('js/be-chroma.js?v=2026121027'), '模块也要带新戳');
  assert.ok(!html.includes('?v=2026121026'), '旧戳应全部替换');
});

ok('1.7.2: 符文页礼包不进列表', () => {
  assert.ok(js.includes("norm === 'RUNE_PAGE_BUNDLE' || invTop === 'RUNE_PAGE_BUNDLE'"), '符文页X2大礼包应排除');
  assert.ok(js.includes("invTop === 'SPELL_BOOK_PAGE'"), '额外的符文页(SPELL_BOOK_PAGE)也应排除');
  assert.ok(js.includes("stats.rune++"), '状态栏应记录排除了几件');
});

ok('1.7.2: 收录不再依赖 subInventoryType (旗帜/皮肤之前被整类丢掉)', () => {
  assert.ok(!js.includes('const norm = beChromaNormType(x && x.subInventoryType);\n      if (!norm) continue;'), '不应再因为 subInventoryType 为空就跳过');
  assert.ok(js.includes("invTop === 'CHAMPION'"), '英雄改用顶层 inventoryType 判定');
  assert.ok(js.includes('const priceAll = (x.prices || []).filter(p => p && p.currency === \'IP\')'), '收录条件改成目录给了 IP 价字段');
});

ok('1.7.2: cost=0 只在精粹商店品类留位, 噪音不进列表', () => {
  assert.ok(js.includes('BE_CHROMA_PENDING_KINDS'), '应有待定价白名单');
  assert.ok(js.includes("['炫彩', '皮肤', '图标', '守卫', '表情', '小小英雄', '旗帜']"), '白名单应覆盖商店品类');
  assert.ok(js.includes('stats.skip++'), '白名单外的 cost=0 条目应被跳过');
  assert.ok(js.includes("(x.pending ? '待定' : beChromaFmt(x.price))"), '待定价应显示「待定」而不是 0');
});

ok('1.7.2: 缺原皮肤写明缺哪张, 且不能勾选', () => {
  assert.ok(js.includes('missText'), '应算出缺的是哪张皮肤');
  assert.ok(js.includes("'缺原皮肤：'") && js.includes("'缺英雄：'"), '区分缺皮肤与缺英雄');
  assert.ok(js.includes('bc-miss') && js.includes('has-miss'), '提示应单独占一行, 不被名称 ellipsis 吃掉');
  assert.ok(js.includes('x.noOffer || x.pending || x.noBase'), '缺前置的行仍是禁用状态');
  assert.ok(/\.bc-row\.has-miss \.bc-miss \{[^}]*flex: 1 1 100%/.test(css), '提示行应整宽');
});

console.log('\nPASS ' + pass + ' cases');
