'use strict';
// renderer/js/bp-advisor.js: 选人阶段按敌方已亮英雄的对位胜率给 pick/ban 建议。
// 这个测试全部用合成数据 —— 不依赖 LCU、不依赖 op.gg 网络, 只验算分与渲染规则。
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const src = read('renderer/js/bp-advisor.js');
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CHAMPS = {
  1: { id: 'Annie', name: '安妮' },
  2: { id: 'Viktor', name: '维克托' },
  3: { id: 'Ahri', name: '阿狸' },
  4: { id: 'Garen', name: '盖伦' },
  5: { id: 'Zed', name: '劫' }
};
const champNumMap = Object.assign({}, CHAMPS);

const statsOf = (wr, play) => ({ win_rate: wr, play, pick_rate: 0.05, ban_rate: 0.1, tier_data: { tier: 2 } });
const opggPosList = [
  { championId: 1, positionKey: 'MID', position: '中单', stats: statsOf(0.50, 5000) },
  { championId: 2, positionKey: 'MID', position: '中单', stats: statsOf(0.50, 5000) },
  { championId: 4, positionKey: 'MID', position: '中单', stats: statsOf(0.50, 5000) },
  { championId: 5, positionKey: 'MID', position: '中单', stats: statsOf(0.52, 5000) },
  // 上单池: 用来验证位置过滤不会把上单英雄混进中单候选
  { championId: 4, positionKey: 'TOP', position: '上单', stats: statsOf(0.54, 8000) }
];
const opggMap = {
  3: { id: 3, positions: [{ name: 'MID' }] },
  4: { id: 4, positions: [{ name: 'TOP' }] },
  6: { id: 6, positions: [{ name: 'JUNGLE' }] }
};

function load(opts) {
  const o = opts || {};
  const nodes = {};
  const document = {
    getElementById(id) { return nodes[id] || (nodes[id] = { id, hidden: true, innerHTML: '' }); }
  };
  const win = {};
  const sandbox = {
    console, Date, Map, Set, Promise, JSON, Number, String, Array, Object, Math,
    escapeHtml, champNumMap, champImg: id => '/img/' + id + '.png',
    opggPosList, opggMap, document, window: win
  };
  if (o.lolAPI) sandbox.lolAPI = o.lolAPI;
  if (o.personal) {
    sandbox.PoroCounter = require('./renderer/js/counter-matrix');
    sandbox.PoroInsights = require('./renderer/js/live-insights');
    sandbox.homeGamesData = o.personal.games;
    sandbox.homeGamesOwner = o.personal.puuid;
  }
  const ctx = vm.createContext(sandbox);
  win.lolAPI = sandbox.lolAPI;
  vm.runInContext(src, ctx, { filename: 'bp-advisor.js' });
  return { ctx, nodes, api: win.PoroBPAdvisor };
}

const baseState = extra => Object.assign({
  inChampSelect: true,
  myPosition: 'mid',
  myChampionId: 0,
  myIntentId: 0,
  enemy: [{ id: 3, pos: 'mid', guessed: false }],
  ally: [],
  unavailable: new Set(),
  bannedMy: [],
  bannedTheir: [],
  myAction: 'pick'
}, extra || {});

const byId = (rows, id) => rows.find(r => r.id === id);
const num = (v, d) => Number(v.toFixed(d == null ? 2 : d));

(() => {
  // ---------- 1. 会话解析 ----------
  const { api } = load();

  const empty = api.readSession(null);
  assert.strictEqual(empty.inChampSelect, false, '空会话应判为不在选人阶段');
  // 跨 vm realm 的数组原型不同, deepStrictEqual 会误报, 比较长度与内容
  assert.strictEqual(empty.enemy.length, 0, '空会话不应有敌方英雄');

  const session = {
    localPlayerCellId: 2,
    myTeam: [
      { cellId: 1, championId: 4, assignedPosition: 'TOP' },
      { cellId: 2, championId: 0, championPickIntent: 1, assignedPosition: 'MIDDLE' }
    ],
    theirTeam: [
      { cellId: 6, championId: 3, assignedPosition: 'MIDDLE' },
      { cellId: 7, championId: 0, assignedPosition: 'TOP' }
    ],
    actions: [
      [{ actorCellId: 6, type: 'ban', championId: 5, completed: true }]
    ],
    bans: { myTeamBans: [2], theirTeamBans: [] }
  };
  const st = api.readSession(session);
  assert.strictEqual(st.inChampSelect, true, '有队伍数据应判为选人阶段');
  assert.strictEqual(st.myPosition, 'mid', 'MIDDLE 应映射到 mid');
  assert.strictEqual(st.myIntentId, 1, '应读到预选英雄');
  assert.strictEqual(st.enemy.length, 1, '敌方已亮英雄只算真正有英雄的');
  assert.strictEqual(st.enemy[0].pos, 'mid', '敌方位置应取 assignedPosition');
  for (const id of [4, 1, 3, 5, 2]) {
    assert.ok(st.unavailable.has(id), '已选/预选/被 ban 的 ' + id + ' 应进候选排除集');
  }
  assert.strictEqual(st.myAction, '', '未轮到我时不应标记动作');

  // 对面 hover（in-progress pick 填了英雄）也要算"已亮"
  const hovering = api.readSession({
    localPlayerCellId: 2,
    myTeam: [{ cellId: 2, championId: 0, assignedPosition: 'MIDDLE' }],
    theirTeam: [{ cellId: 6, championId: 0, assignedPosition: 'MIDDLE' }],
    actions: [[{ actorCellId: 6, type: 'pick', championId: 3, isInProgress: true }]],
    bans: { myTeamBans: [], theirTeamBans: [] }
  });
  assert.strictEqual(hovering.enemy.length, 1, '对面正在 hover 的英雄应参与对位计算');
  assert.strictEqual(hovering.enemy[0].id, 3, 'hover 英雄 ID 应正确');

  // 没有 assignedPosition 时用 op.gg 主玩位置推断, 并标记 guessed
  const guessed = api.readSession({
    localPlayerCellId: 2,
    myTeam: [{ cellId: 2, championId: 0, assignedPosition: 'MIDDLE' }],
    theirTeam: [{ cellId: 6, championId: 6 }],
    actions: [], bans: { myTeamBans: [], theirTeamBans: [] }
  });
  assert.strictEqual(guessed.enemy[0].pos, 'jungle', '缺位置时应退回 op.gg 主玩位置');
  assert.strictEqual(guessed.enemy[0].guessed, true, '推断出来的位置要标记 guessed');

  // ---------- 2. 候选池只取我的位置 ----------
  const pool = api.poolFor('mid');
  assert.strictEqual(pool.map(c => c.id).sort((a, b) => a - b).join(','), '1,2,4,5', '中单池应为 4 个英雄');
  assert.strictEqual(api.poolFor('top').length, 1, '上单池只应有 1 个英雄');
  assert.strictEqual(api.poolFor('support').length, 0, '无数据位置应返回空池');
  assert.strictEqual(api.inferPosForData(4), 'top', '主玩位置表优先');
  assert.strictEqual(api.inferPosForData(5), 'mid', '主玩表没有时退回首页榜的位置');
  assert.strictEqual(api.inferPosForData(999), '', '查不到位置就留空，不编造');

  // ---------- 3. 打分: 对位优势优先 ----------
  const tables = { '3:mid': { '2': { play: 800, wr: 0.56 }, '4': { play: 800, wr: 0.44 } } };
  const picks = api.recommend(baseState(), tables);
  assert.strictEqual(picks.length, 4, '候选应为 4 个');
  assert.strictEqual(picks[0].id, 2, '打阿狸 56% 的维克托应排第一');
  assert.strictEqual(num(picks[0].score), 6, '对位 +6% × 权重 1 = 6 分');
  assert.strictEqual(picks[picks.length - 1].id, 4, '被阿狸克制(44%)的盖伦应垫底');
  assert.strictEqual(num(byId(picks, 4).score), -6, '对位 -6% 应为 -6 分');
  assert.strictEqual(num(byId(picks, 1).score), 0, '无对位数据时只剩自身强度项');
  assert.strictEqual(byId(picks, 1).missing, 1, '无对位数据的英雄要记 missing');

  // ---------- 4. 同位置权重 > 跨位置 ----------
  const laneScore = byId(api.recommend(baseState(), { '3:mid': { '2': { play: 800, wr: 0.56 } } }), 2).score;
  const offScore = byId(api.recommend(baseState({ enemy: [{ id: 4, pos: 'top', guessed: false }] }),
    { '4:top': { '2': { play: 800, wr: 0.56 } } }), 2).score;
  assert.ok(laneScore > offScore, '同位置对位权重应高于跨位置');
  assert.strictEqual(num(laneScore), 6, '同位置: +6 × 1.0');
  assert.strictEqual(num(offScore), 2.1, '跨位置: +6 × 0.35');

  // ---------- 5. 小样本不计分 ----------
  const tiny = api.recommend(baseState(), { '3:mid': { '2': { play: 30, wr: 0.90 } } });
  const viktor = byId(tiny, 2);
  assert.strictEqual(viktor.edges.length, 0, '30 场对位(<50)不应计入');
  assert.strictEqual(viktor.missing, 1, '被丢弃的小样本要记 missing');
  assert.strictEqual(num(viktor.score), 0, '小样本不能把 90% 折进分数');

  // ---------- 6. 排除已 ban / 已选 ----------
  const blocked = api.recommend(baseState({ unavailable: new Set([2, 5]) }), tables);
  assert.ok(!blocked.some(r => r.id === 2 || r.id === 5), '已 ban/已选的英雄不应出现在推荐里');

  // ---------- 7. ban 建议: 优先 ban 克制我的 ----------
  const myBans = api.recommendBans(baseState({ myChampionId: 4 }), {
    '4:mid': { '2': { play: 900, wr: 0.57 }, '1': { play: 600, wr: 0.53 }, '5': { play: 80, wr: 0.56 } }
  });
  assert.strictEqual(myBans[0].id, 2, '最克制我的(57%)应排第一');
  assert.strictEqual(myBans[0].basis, 'counter', '已选英雄时的 ban 依据应是 counter');
  assert.ok(myBans.every(b => b.delta > 0), '只应推荐确实克制我的英雄');
  assert.strictEqual(myBans.length, 3, '最多 3 条');
  assert.strictEqual(myBans[1].id, 1, '第二位是 53% 的安妮, 而不是样本只有 80 的劫');
  assert.strictEqual(myBans[2].id, 5, '小样本的劫应排在最后');

  // 已选英雄被 ban 掉的对位不应再推荐
  const myBansBlocked = api.recommendBans(baseState({ myChampionId: 4, unavailable: new Set([2]) }), {
    '4:mid': { '2': { play: 900, wr: 0.57 }, '1': { play: 600, wr: 0.53 } }
  });
  assert.ok(!myBansBlocked.some(b => b.id === 2), '已经被 ban 掉的英雄不应再进 ban 建议');

  // ---------- 8. ban 建议: 还没选就退化成版本强势 ----------
  const metaBans = api.recommendBans(baseState(), {});
  assert.ok(metaBans.every(b => b.basis === 'meta'), '未选英雄时 ban 依据应是 meta');
  assert.strictEqual(metaBans[0].id, 5, '胜率+ban 率最高的劫应排第一');
  assert.strictEqual(metaBans.length, 3, '最多 3 条');

  // ---------- 9. 渲染 ----------
  const html = api.buildHtml(baseState(), picks, myBans);
  assert.ok(html.includes('BP 建议'), '面板应有标题');
  assert.ok(html.includes('推荐 Pick') && html.includes('推荐 Ban'), '应有两栏标题');
  assert.ok(html.includes('维克托') && html.includes('阿狸'), '应出现英雄名');
  assert.ok(html.includes('+6.0'), '分数应带符号显示');
  assert.ok(html.includes('你的位置：中单'), '应显示我的位置');
  assert.ok(html.includes('不替你点'), '脚注要说明只做建议');
  assert.ok(html.includes('/img/Viktor.png'), '应带英雄头像');

  // 英雄名进 HTML 必须转义 (国服部分称号带特殊字符)
  const evil = load();
  evil.ctx.champNumMap[9] = { id: 'Evil', name: '<img onerror=alert(1)>' };
  const evilHtml = evil.api.cardHtml({ id: 9, score: 1, base: 0.5, edges: [], missing: 0 }, 'pick');
  assert.ok(!evilHtml.includes('<img onerror'), '英雄名必须转义, 不能直接拼进 HTML');
  assert.ok(evilHtml.includes('&lt;img'), '转义后应保留为文本');

  // 无数据时的空态
  const emptyHtml = api.buildHtml(baseState(), [], []);
  assert.ok(emptyHtml.includes('没有可推荐的英雄'), '空候选要有明确空态');
  assert.ok(emptyHtml.includes('暂无 ban 建议'), '空 ban 要有明确空态');

  // ---------- 10. refresh 全链路 (mock LCU 数据源) ----------
  const calls = [];
  const lc = load({
    lolAPI: {
      getOpggCounters: async (id, pos) => {
        calls.push(id + ':' + pos);
        if (id === 3) return { championId: 3, position: pos, rows: [{ championId: 2, play: 800, win: 448 }, { championId: 4, play: 800, win: 352 }] };
        if (id === 4) return { championId: 4, position: pos, rows: [{ championId: 2, play: 900, win: 513 }] };
        return { __error: 'HTTP 500' };
      }
    }
  });
  // 只亮对面中单, 我方还没选 —— 这是 BP 建议最该起作用的时刻
  const refreshSession = {
    localPlayerCellId: 2,
    myTeam: [{ cellId: 2, championId: 0, assignedPosition: 'MIDDLE' }],
    theirTeam: [{ cellId: 6, championId: 3, assignedPosition: 'MIDDLE' }],
    actions: [], bans: { myTeamBans: [], theirTeamBans: [] }
  };
  const box = lc.nodes.bpAdvisor || lc.ctx.document.getElementById('bpAdvisor');
  const body = lc.ctx.document.getElementById('bpAdvisorBody');
  assert.strictEqual(box.hidden, true, '初始应隐藏');

  Promise.resolve()
    .then(() => lc.api.refresh(refreshSession))
    .then(() => {
      assert.strictEqual(box.hidden, false, '选人阶段应显示面板');
      assert.ok(body.innerHTML.includes('BP 建议'), '应渲染出面板内容');
      assert.ok(body.innerHTML.includes('维克托'), '应按敌方的阿狸推荐出维克托');
      assert.ok(body.innerHTML.includes('对位 阿狸 +6.0'), '敌方已亮英雄的对位优势必须进入推荐结果');
      assert.ok(calls.includes('3:mid'), '应请求敌方英雄的对位表');
      // 同一会话重复刷新不应重复请求
      const before = calls.length;
      return lc.api.refresh(refreshSession).then(() => {
        assert.strictEqual(calls.length, before, '相同会话不应重复拉对位表');
        return null;
      });
    })
    .then(() => {
      // 离开选人阶段 → 面板收起
      return lc.api.refresh(null).then(() => {
        assert.strictEqual(box.hidden, true, '离开选人阶段应隐藏面板');
      });
    })
    .then(() => {
      // 没有分路 (盲选/大乱斗) → 给出说明而不是空白
      return lc.api.refresh({ localPlayerCellId: 1, myTeam: [{ cellId: 1, championId: 5 }], theirTeam: [{ cellId: 6, championId: 3 }], bans: {} })
        .then(() => {
          assert.strictEqual(box.hidden, false, '无分路时也应有说明');
          assert.ok(body.innerHTML.includes('BP 建议只在有选位环节的模式里可用'), '无分路应说明原因');
        });
    })
    .then(() => {
      // ---------- 11. 只读: 一个写客户端的调用都不能有 ----------
      const lower = src;
      for (const bad of ['lcuRequest', "'PATCH'", '"PATCH"', '/complete', 'doAutoBP']) {
        assert.ok(!lower.includes(bad), 'BP 建议必须只读, 不应出现 ' + bad);
      }
      // ---------- 12. 接线 ----------
      // 1.6.70: 克制页下线, 驱动器从 hex.js 挪到 bench.js 的选人 tick
      const bench = read('renderer/js/bench.js');
      assert.ok(/bp\.refresh\(session, true\)/.test(bench), '实时选人事件要标 csLive=true 刷新 BP 建议');
      assert.ok(/bp\.refresh\(_benchLastSession, false\)/.test(bench), '缓存 tick 不能冒充实时选人帧');
      assert.ok(!/page-counters/.test(bench), 'bench.js 不应再依赖已下线的克制页');
      const idx = read('renderer/index.html');
      assert.ok(/<script src="js\/bp-advisor\.js\?v=\d+"><\/script>/.test(idx), 'index.html 应引入 bp-advisor.js');
      assert.ok(!/id="page-counters"/.test(idx), '1.6.70 起软件内不再有克制关系页');
      assert.ok(/id="bpOverlayToggle"/.test(idx), '工具箱应有选人助手浮窗开关');
      // 浮窗页面自身必须带着面板骨架与自己的渲染脚本
      const ov = read('renderer/bp-overlay.html');
      assert.ok(/id="paneBp"/.test(ov) && /js\/bp-overlay\.js/.test(ov), '浮窗页应有内容容器与脚本');
      assert.ok(/img-src[^"]*ddragon\.leagueoflegends\.com/.test(ov), '浮窗 CSP 必须放行英雄头像 CDN');
      const css = read('renderer/css/v4.css');
      for (const cls of ['.bp-card', '.bp-score', '.bp-why', '.bp-foot']) {
        assert.ok(css.includes(cls), '缺少样式 ' + cls);
      }
      const preload = read('main/preload.js');
      assert.ok(preload.includes("invoke('opgg:counters'"), 'preload 应暴露对位接口');
      assert.ok(preload.includes("invoke('bp-overlay:update'"), 'preload 应暴露浮窗推送接口');
      const mainSrc = read('main/index.js');
      assert.ok(mainSrc.includes("ipcMain.handle('opgg:counters'"), '主进程应有 opgg:counters handler');
      assert.ok(/counters'\)/.test(mainSrc) || mainSrc.includes('/counters'), '主进程应请求对位接口');
      assert.ok(mainSrc.includes("ipcMain.handle('bp-overlay:update'"), '主进程应有浮窗推送 handler');

      // ---------- 13. 1.6.82: 海斗/大乱斗不能 clear 掉整窗 ----------
      const advSrc = read('renderer/js/bp-advisor.js');
      assert.ok(!/mode === 'aram' \|\| mode === 'mayhem'\) \{ clear\(\); return; \}/.test(advSrc),
        '模式回填到 mayhem 时不能 clear 整窗');
      assert.ok(/const noLane = mode === 'aram' \|\| mode === 'mayhem' \|\|/.test(advSrc),
        '无分路模式必须走 noLane 分支保留英雄数据页');
      assert.ok(/bpAvailable: !noLane/.test(advSrc), '无分路模式的 BP 页签要隐藏');
      assert.ok(/_lastMode/.test(advSrc) && /!modeChanged/.test(advSrc),
        '模式回填必须强制重推, 否则浮窗停在旧帧');
      // ---------- 14. 1.6.87: 我的对位（本机战绩接进选人） ----------
      const mkGame = (gid, win) => ({
        gid, queueId: 420, mode: '排位',
        participants: [
          { puuid: 'me', teamId: 100, championId: 1, win, k: 5, d: 4, a: 6 },
          { puuid: 'a2', teamId: 100, championId: 2, win, k: 3, d: 3, a: 4 },
          { puuid: 'e1', teamId: 200, championId: 3, win: !win, k: 6, d: 3, a: 2 },
          { puuid: 'e2', teamId: 200, championId: 4, win: !win, k: 2, d: 5, a: 1 }
        ]
      });
      const games = [mkGame(1, false), mkGame(2, false), mkGame(3, false), mkGame(4, true), mkGame(5, false)];
      const withPersonal = load({ personal: { games, puuid: 'me' } });
      const phtml = withPersonal.api.buildHtml(baseState(), [], [], {});
      assert(phtml.includes('我的对位'), '敌方已亮且本机有战绩时要出个人对位');
      assert(phtml.includes('1/5 胜'), '对位记录要带胜场/场次');
      assert(phtml.includes('同路 0 场') && phtml.includes('5 场阵容不完整'), '不完整阵容只作同场统计');
      assert(!phtml.includes('个人禁用参考'), '不能用不完整阵容推荐禁用');
      const without = load();
      assert(!without.api.buildHtml(baseState(), [], [], {}).includes('我的对位'), '无本机战绩时整块不渲染');
      // 样式必须两处都有（主窗口 + 浮窗），否则浮窗里是一段裸文本
      assert(read('renderer/css/v4.css').includes('.bp-personal'), '主窗口缺少我的对位样式');
      assert(read('renderer/bp-overlay.html').includes('.bp-personal'), '浮窗缺少我的对位样式');

      // ---------- 15. 1.6.88: 技能加点（英雄数据页） ----------
      const sk = { primary: 'W>Q>E', order: ['W', 'Q', 'E', 'Q', 'Q', 'R', 'Q', 'W', 'Q'], pickRate: 0.41, games: 9 };
      const skHtml = without.api.dataHtml({ good: [], bad: [] }, 1, 'mid', statsOf(0.5, 5000), false, sk);
      assert(skHtml.includes('技能加点'), '有加点数据时要出技能块');
      assert(skHtml.includes('主 W → Q → E'), '主升顺序要显示成箭头形式');
      assert(skHtml.includes('sk-chip'), '逐级顺序要用小格子渲染');
      assert(skHtml.includes('不会自动加点'), '必须说明不会代点');
      assert(!without.api.dataHtml({ good: [], bad: [] }, 1, 'mid', statsOf(0.5, 5000), false, null).includes('技能加点'),
        '没有加点数据时整块不渲染, 不留空壳');
      assert(read('renderer/css/v4.css').includes('.sk-block'), '主窗口缺少加点样式');
      assert(read('renderer/bp-overlay.html').includes('.sk-block'), '浮窗缺少加点样式');
      assert(/getOpggBuild/.test(read('renderer/js/bp-advisor.js')), '加点数据应复用 opgg:build, 不新开接口');

      // ---------- 16. 双方已选英雄必须驱动 BP（1.6.72 筛选维度键回归） ----------
      // ensureTables 的内部缓存键带 region|tier，但返回给打分函数的 tables 必须是 'id:pos'，
      // 否则运行时对位表永远查空，BP 不会随双方所选英雄变化。
      const counters = {
        '3:mid': [{ championId: 2, play: 800, win: 448 }, { championId: 1, play: 800, win: 320 }],
        '4:mid': [{ championId: 2, play: 900, win: 558 }],
        '2:mid': [{ championId: 5, play: 900, win: 549 }]
      };
      const reqs = [];
      const lc2 = load({
        lolAPI: {
          getOpggCounters: async (id, pos, opts) => {
            reqs.push(id + ':' + pos + '|' + (opts && opts.region) + ':' + (opts && opts.tier));
            return { rows: counters[id + ':' + pos] || [] };
          }
        }
      });
      const mkSession = (myChamp, foeChamp) => ({
        localPlayerCellId: 2,
        myTeam: [{ cellId: 2, championId: myChamp, assignedPosition: 'MIDDLE' }],
        theirTeam: [{ cellId: 6, championId: foeChamp, assignedPosition: 'MIDDLE' }],
        actions: [], bans: { myTeamBans: [], theirTeamBans: [] }
      });
      return Promise.resolve()
        .then(() => lc2.api.refresh(mkSession(0, 3)))
        .then(() => {
          const html = lc2.nodes.bpAdvisorBody.innerHTML;
          assert.ok(html.includes('对位 阿狸 +6.0'), '敌方亮阿狸时应给维克托 +6.0 对位分');
          assert.ok(reqs.includes('3:mid|kr:all'), '对位表请求应带当前筛选维度');
          return lc2.api.refresh(mkSession(0, 4));
        })
        .then(() => {
          const html = lc2.nodes.bpAdvisorBody.innerHTML;
          assert.ok(html.includes('对位 盖伦 +12.0'), '敌方改亮盖伦后推荐与理由应随之改变');
          return lc2.api.refresh(mkSession(4, 3));
        })
        .then(() => {
          const html = lc2.nodes.bpAdvisorBody.innerHTML;
          assert.ok(html.includes('克制你 62.0%'), '我方锁定盖伦后 ban 应针对克制我的英雄');
          assert.ok(html.includes('你已选 盖伦'), '已锁定英雄后标题应显示我选了谁');
          assert.ok(!html.includes('综合首选'), '我已锁定英雄后不应再给综合首选');
          assert.ok(!html.includes('推荐 Pick'), '我已锁定英雄后不应再给推荐 Pick');
        })
        .then(() => {
          // ---------- 17. 选人完成后不再展示综合首选 / 推荐 Pick / 推荐 Ban ----------
          // 测试沙箱原本只造了 mid/top 池，补一个打野条目避免触发"数据未加载"早退
          lc2.ctx.opggPosList.push({ championId: 75, positionKey: 'JUNGLE', position: '打野', stats: statsOf(0.50, 5000) });
          const fullSession = {
            localPlayerCellId: 2,
            myTeam: [
              { cellId: 1, championId: 4, assignedPosition: 'TOP' },
              { cellId: 2, championId: 75, assignedPosition: 'JUNGLE' },
              { cellId: 3, championId: 3, assignedPosition: 'MIDDLE' },
              { cellId: 4, championId: 1, assignedPosition: 'BOTTOM' },
              { cellId: 5, championId: 5, assignedPosition: 'UTILITY' }
            ],
            theirTeam: [
              { cellId: 6, championId: 2, assignedPosition: 'MIDDLE' },
              { cellId: 7, championId: 6, assignedPosition: 'JUNGLE' }
            ],
            actions: [], bans: { myTeamBans: [], theirTeamBans: [] }
          };
          return lc2.api.refresh(fullSession).then(() => {
            const html = lc2.nodes.bpAdvisorBody.innerHTML;
            assert.ok(!html.includes('综合首选'), '我方 5 人全锁后不应再显示综合首选');
            assert.ok(!html.includes('推荐 Pick'), '我方 5 人全锁后不应再显示推荐 Pick');
            assert.ok(!html.includes('推荐 Ban'), '我方 5 人全锁后不应再显示推荐 Ban');
            assert.ok(html.includes('选人结束'), '应明确告知选人已结束');
            assert.ok(html.includes('BP 建议'), '仍应保留阵容与个人对位参考');
            return lc2.api.refresh({
              localPlayerCellId: 2,
              myTeam: [
                { cellId: 2, championId: 75, assignedPosition: 'JUNGLE' },
                { cellId: 3, championId: 0, assignedPosition: 'MIDDLE' }
              ],
              theirTeam: [{ cellId: 6, championId: 3, assignedPosition: 'MIDDLE' }],
              actions: [[{ actorCellId: 2, type: 'ban', completed: true }]],
              bans: { myTeamBans: [], theirTeamBans: [] }
            });
          }).then(() => {
            const html = lc2.nodes.bpAdvisorBody.innerHTML;
            assert.ok(!html.includes('推荐 Pick'), '我只锁了英雄时不应再给我推荐 Pick');
            assert.ok(!html.includes('推荐 Ban'), 'ban 动作全完成后不应再给推荐 Ban');
          });
        })
        .then(() => console.log('BP 对位建议测试通过'));
    })
    .catch(e => { console.error(e); process.exitCode = 1; });
})();
