'use strict';

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const home = fs.readFileSync('renderer/js/home.js', 'utf8');
const live = fs.readFileSync('renderer/js/live.js', 'utf8');
const review = fs.readFileSync('renderer/js/review.js', 'utf8');
const main = fs.readFileSync('main/index.js', 'utf8');
const diagnostics = fs.readFileSync('renderer/js/diagnostics.js', 'utf8');
const css = fs.readFileSync('renderer/css/extras.css', 'utf8');

assert(home.includes('我的擅长与提升'));
assert(!home.includes('startComparableGoal') && !home.includes('progressGoal:'));
assert(fs.readFileSync('renderer/js/app.js','utf8').includes('refreshHomeCoach();'));
const coachContext={
  PoroProgress:require('./renderer/js/progress-report'), ensureChampMap(){},
  findProfileParticipant:g=>g.me, allChampions:{Yi:{key:11,name:'无极剑圣',tags:['Fighter']}},
  escapeHtml:s=>String(s).replace(/</g,'&lt;')
};
vm.createContext(coachContext);
vm.runInContext(home.slice(home.indexOf('function buildHomeCoach('),home.indexOf('// 趣味数据只描述')),coachContext);
coachContext.games=[{gid:1,queueId:2400,dur:1000,mode:'海斗',me:{championId:60011,win:true,k:2,d:1,a:3}}];
const html=vm.runInContext('buildHomeCoach(games,{})',coachContext);
assert(html.includes('无极剑圣') && html.includes('样本不足 5 场'));
assert(!html.includes('开始跟踪') && !html.includes('已记录'));
coachContext.allChampions={};
coachContext.games[0].me.championId=999;
assert(vm.runInContext('buildHomeCoach(games,{})',coachContext).includes('未知类别 1 场'));
assert(home.includes('非官方匹配强度'), '匹配强度必须明确标注为非官方');
assert(live.includes('function buildLiveDecisionPanel('), '实时对局应包含阵容决策中心');
assert(live.includes('综合态势不是官方胜率'), '阵容评分必须避免冒充精确胜率');
// 1.6.x 起装备建议不再单独成函数 liveItemAdvice, 而是内联进决策面板的上下文建议
// (live.js 里 contextAdvice.items / alternatives / runes 由 buildLiveDecisionPanel 消费)
assert(live.includes('const ownedNames = new Set('), '装备建议应避开已持有装备');
assert(live.includes('const itemAdvice = contextAdvice.items;'), '决策面板应消费装备建议');
assert(!live.includes('function liveItemAdvice('), '旧函数 liveItemAdvice 已内联, 不应复活');
assert(live.includes('ownedNames'), '装备建议应避开已持有装备');
assert(review.includes('function buildAutomaticReview('), '赛后应自动生成关键复盘');
assert(review.includes('最大转折段'), '赛后复盘应识别经济转折');
assert(main.includes('function augmentOverlayMetrics('), '强化悬浮层应按显示环境自适应');
assert(main.includes('setZoomFactor(metrics.scale)'), '强化悬浮层内容应随窗口缩放');
assert(diagnostics.includes('augmentOverlayStatus()'), '诊断中心应检查强化悬浮层');
assert(css.includes('.home-coach'), '持续提升中心应有独立样式');
assert(css.includes('.rv-auto-review'), '自动复盘应有独立样式');

// deriveRiskProfile 已在 1.6.2 作为死代码删除 (算出来从未被消费), 钉住不得复活
assert.ok(!fs.readFileSync('renderer/js/utils.js', 'utf8').includes('deriveRiskProfile'),
  'deriveRiskProfile 已删除, 不得复活');

console.log('产品教练与悬浮层自适应测试通过');
