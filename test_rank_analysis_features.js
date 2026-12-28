const assert = require('assert');
const fs = require('fs');

// 1.6.2 起 deriveRiskProfile 已从 utils.js 删除 (算出来的画像从未被消费, 属死代码)。
// 下面这条断言钉住"不得复活": 实时卡片保持紧凑, 画像标签不占位。
assert.ok(!fs.readFileSync('renderer/js/utils.js', 'utf8').includes('deriveRiskProfile'),
  'deriveRiskProfile 已在 1.6.2 作为死代码删除, 不得复活');

const social = fs.readFileSync('renderer/js/social.js', 'utf8');
const review = fs.readFileSync('renderer/js/review.js', 'utf8');
const live = fs.readFileSync('renderer/js/live.js', 'utf8');
const persist = fs.readFileSync('renderer/js/persist.js', 'utf8');
const autoBp = fs.readFileSync('renderer/js/autobp.js', 'utf8');
const main = fs.readFileSync('main/index.js', 'utf8');
const preload = fs.readFileSync('main/preload.js', 'utf8');

assert(social.includes('normalizePlayerMemory'));
assert(social.includes('私人备注（仅保存在本机）'));
assert(social.includes('function isKnownPlayerName'));
assert(social.includes('seenGames'));
assert(social.includes('hydrateEncounterNames'));
assert(social.includes('name || encounter.name'));
assert(social.includes('const ENCOUNTERS_VER = 5'));
// 同一局 p:→g: 换键不能算两局（历史迁移函数同样要在）
assert(social.includes('function migrateEncounterGameKeys'));
assert(social.includes("prev.startsWith('p:') && key.startsWith('g:')"));
// 实时卡片保持紧凑：1.5.146 起标签构建抽进 buildLivePills，画像标签彻底不占位
// (旧代码 risk 算了从未消费, 已随抽取删除)。
assert(live.includes('function buildLivePills('));
assert(!live.includes('deriveRiskProfile(p.recent)'), 'live.js 不得再计算无人消费的画像');
assert(!live.includes('lp-risk-'));
// 1.6.x 起 addEncounter 增加第 4 参 encounterSig (阵容签名, 用于同一局内换人判重)
assert(live.includes('addEncounter(p.puuid, p.name, _currentGameKey, encounterSig)'),
  '遭遇记录仍须按本局 gameKey + 阵容签名写入');
assert(!live.includes('_encounterTrackedFor !== _currentGameKey'));
assert(live.includes('players.map(p => p.puuid).filter(Boolean).sort()'));
assert(review.includes('buildEvidenceVerdict'));
assert(review.includes('aiReviewCacheKey'));
assert(persist.includes('exportPoroBackup'));
assert(persist.includes('saveEncounters();'));
const { portableStore } = require('./main/config-store');
const reviewKeys = { 'aiReview:123.tbrief.v2':'{}', 'aiReview:@JP1:demo:456.tbrief.v2':'{}' };
assert.deepStrictEqual(portableStore({...reviewKeys,aiApiKey:'private'}).store,reviewKeys,
  '本服与跨服复盘均需可迁移，密钥必须留在本机');
assert(autoBp.includes('autoBPRuleMatches'));
assert(main.includes("ipcMain.handle('backup:export'"));
assert(main.includes("ipcMain.handle('backup:import'"));
assert(preload.includes('exportBackup:'));

console.log('Rank Analysis 借鉴功能测试通过');
