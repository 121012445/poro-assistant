// 账号作用域存储键断言 (persist.js)
// 运行: node test_account_scope.js
//
// 背景: 成长台账/复盘/玩家记忆原本是全局单键, 切到日服账号后仍读国服历史。
// 成长和复盘只接受已确认大区及完整账号，手动标记保留兼容键。
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const source = fs.readFileSync('renderer/js/persist.js', 'utf8');
const START = source.indexOf('function currentAccountScope()');
const END = source.indexOf('async function loadStore()');
assert(START >= 0 && END > START, '未能截取账号作用域函数片段');
const slice = source.slice(START, END);

// 构造可注入身份的沙箱
function makeCtx({ puuid = '', platform = '', sessionPlatform = '', localStoragePlatform = '' } = {}) {
  const ls = {};
  if (localStoragePlatform && puuid) ls['poro.playerPlatform.' + puuid] = JSON.stringify({ platformId: localStoragePlatform });
  const ctx = {
    window: {
      _myPuuid: puuid,
      poroSession: { snapshot: () => ({ accountPuuid: puuid, platformId: sessionPlatform }) }
    },
    localStorage: { getItem: k => (k in ls ? ls[k] : null) },
    cachedPlatformId: platform
  };
  vm.createContext(ctx);
  vm.runInContext(slice, ctx);
  return ctx;
}

let fail = 0;
function ok(name, fn) {
  try { fn(); console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '  → ' + e.message); }
}

console.log('— 国服与未知账号 —');
ok('已确认国服按账号隔离成长数据，书签沿用原键', () => {
  const c = makeCtx({ puuid: 'abcdef-国服账号', sessionPlatform: 'HN1' });
  assert.strictEqual(c.accountStoreKey('gameLedger'), 'gameLedger@v2-HN1:abcdef-国服账号');
  assert.strictEqual(c.accountStoreKey('replayMarks'), 'replayMarks');
});
ok('无 puuid(未登录)禁止成长读写', () => {
  const c = makeCtx({ puuid: '', platform: 'JP1' });
  assert.strictEqual(c.accountStoreKey('gameLedger'), null);
  assert.strictEqual(c.accountKeyPrefix('aiReview:'), null);
});
ok('平台未知(空)禁止成长读写', () => {
  const c = makeCtx({ puuid: 'some-puuid', platform: '' });
  for (const k of ['gameLedger','repeatMistakes','lpHistory','poro.reviewBpHint']) assert.strictEqual(c.accountStoreKey(k), null);
});

console.log('— 外服账号隔离 —');
ok('日服 JP1 用隔离键, 含平台与完整 puuid', () => {
  const c = makeCtx({ puuid: '87d257af-b874-5b5e', sessionPlatform: 'JP1' });
  const key = vm.runInContext("accountStoreKey('gameLedger')", c);
  assert.strictEqual(key, 'gameLedger@v2-JP1:87d257af-b874-5b5e');
  assert.notStrictEqual(key, makeCtx({puuid:'87d257af-b874-5b88', sessionPlatform:'JP1'}).accountStoreKey('gameLedger'));
});
ok('两个不同日服账号键不同(互不干扰)', () => {
  const a = makeCtx({ puuid: '87d257af-aaaa-bbbb', platform: 'JP1' });
  const b = makeCtx({ puuid: '87d257af-cccc-dddd', platform: 'JP1' });
  const ka = vm.runInContext("accountStoreKey('playerMarks')", a);
  const kb = vm.runInContext("accountStoreKey('playerMarks')", b);
  assert.notStrictEqual(ka, kb, '不同 puuid 必须隔离');
});
ok('同 puuid 不同平台键不同', () => {
  const a = makeCtx({ puuid: 'same-puuid-123456', sessionPlatform: 'JP1' });
  const b = makeCtx({ puuid: 'same-puuid-123456', sessionPlatform: 'NA1' });
  assert.notStrictEqual(
    vm.runInContext("accountStoreKey('gameLedger')", a),
    vm.runInContext("accountStoreKey('gameLedger')", b)
  );
});
ok('使用 poroSession 确认大区', () => {
  const c = makeCtx({ puuid: 'feedface-1234-5678', platform: '', sessionPlatform: 'JP1' });
  assert.strictEqual(c.accountStoreKey('gameLedger'), 'gameLedger@v2-JP1:feedface-1234-5678');
});
ok('localStorage 不确认成长归属，手动标记仍兼容旧键', () => {
  const c = makeCtx({ puuid: 'cafebeef-1234-5678', platform: '', sessionPlatform: '', localStoragePlatform: 'JP1' });
  assert.strictEqual(c.accountStoreKey('gameLedger'), null);
  assert.strictEqual(c.accountStoreKey('playerMarks'), 'playerMarks@JP1:cafebeef-1234-56');
});

console.log('— aiReview 前缀扫描 —');
ok('国服也不扫旧全局复盘', () => {
  const c = makeCtx({ puuid: 'x', sessionPlatform: 'HN1' });
  assert.strictEqual(c.accountKeyPrefix('aiReview:'), 'aiReview:@v2-HN1:x:');
});
ok('外服前缀含作用域, 只扫当前账号复盘', () => {
  const c = makeCtx({ puuid: '87d257af-b874-5b5e', sessionPlatform: 'JP1' });
  assert.strictEqual(c.accountKeyPrefix('aiReview:'), 'aiReview:@v2-JP1:87d257af-b874-5b5e:');
});

console.log('— 作用域变化检测 —');
ok('同一作用域第二次返回 false', () => {
  const c = makeCtx({ puuid: 'abc', platform: 'JP1' });
  assert.strictEqual(vm.runInContext('accountScopeChanged()', c), true);
  assert.strictEqual(vm.runInContext('accountScopeChanged()', c), false);
});
ok('账号切换后返回 true', () => {
  const c = makeCtx({ puuid: 'abc', platform: 'JP1' });
  vm.runInContext('accountScopeChanged()', c);
  // snapshot 是身份首选来源, 切换账号时它先变(真实流程里 setAccount 更新它)
  c.window.poroSession.snapshot = () => ({ accountPuuid: 'xyz-changed', platformId: 'JP1' });
  assert.strictEqual(vm.runInContext('accountScopeChanged()', c), true);
});

if (fail) { console.error(fail + ' 条失败'); process.exitCode = 1; }
else console.log('\n账号作用域存储键测试通过\n');
