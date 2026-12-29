'use strict';

// A single atomic settings file selects an immutable encounter generation.
// The previous settings file remains usable with its own generation after a crash.
const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const MiB = 1024 * 1024;
const MAX_BACKUP = 48 * MiB;
const MAX_STORE = 40 * MiB;
const MAX_KEY_COUNT = 4096;
const META = '__poroEncountersV1';
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const reserved = new Set(['__proto__','constructor','prototype', META]);
const record = o => !!o && typeof o === 'object' && !Array.isArray(o);
const isHistory = k => k === 'encounters' || k.startsWith('encounters@');
// An undo may need to reinstate an absent preference (e.g. a default hotkey).
// Only slot-owned settings accept a null tombstone in a patch. Neither stored
// records nor portable backups ever contain tombstones.
const resettable = new Set((
  'autoAccept autoAcceptDelaySec autoBPEnabled autoBPHeroes autoBPRules autoRune gsLockOn gsCameraMode premadeNotify theme uiTheme navCollapsed ' +
  'dutyLabels augmentJournal autoHonor autoReconnect autoReturnLobby autoReturnQueue benchAlert benchOverlay bpOverlay chatLock chatLockValue chatStatusMessage ' +
  'benchSwapMode benchClickArea benchClickPerRow spellLockOn spellLockIds compliance hexDataScope includePractice opggLoadout sideAnnounce automationModeMatrix ' +
  'aiReviewStyle commentaryRate commentaryVolume commentaryEngine commentaryVoice commentaryStyle liveTips liveBoard gameTranslate translateTarget gtAutoMine ' +
  'pickGuard pickGuardLockSec hotkey_f6 hotkey_f7 hotkey_f8 hotkey_f9 hotkey_f10 hotkey_f11 hotkey_duty hotkey_mark'
).split(' '));
const portable = new Set((
  'autoAccept autoAcceptDelaySec autoBPEnabled autoBPHeroes autoBPRules autoRune blacklist playerMarks gsLockOn premadeNotify theme ' +
  'dutyLabels augmentJournal autoHonor autoReconnect autoReturnLobby autoReturnQueue benchAlert benchOverlay bpOverlay chatLock chatLockValue chatStatusMessage ' +
  'benchSwapMode benchClickArea benchClickPerRow benchAutoGrab benchWishIds spellLockOn spellLockIds compliance gsCameraMode hexDataScope includePractice opggLoadout ' +
  'sideAnnounce uiTheme navCollapsed pickGuard pickGuardLockSec automationModeMatrix aiReviewStyle commentaryRate commentaryVolume commentaryEngine commentaryVoice ' +
  'commentaryStyle commentaryNeuralVoice liveTips liveTipsSaved liveBoard gameTranslate translateTarget gtAutoMine gtBorderlessTip friendNotify friendNotifyList ' +
  'hotkey_f6 hotkey_f7 hotkey_f8 hotkey_f9 hotkey_f10 hotkey_duty lpHistory gameLedger repeatMistakes replayMarks poro.reviewBpHint accountSnapshots ' +
  'scoutCollapsed liveRecentExpanded splashBg uiStyle homeSearchHistory.v1 hexManualChamp uiMood poroP3SrcBadge poroSkinAvatars locale encounters'
).split(' '));
const portableAccount = /^(?:gameLedger|practiceGoal|repeatMistakes|poro\.reviewBpHint|augmentJournal|playerMarks|encounters|lpHistory|replayMarks)@[\w-]{1,24}:[\w-]{1,96}$/;
const portableReview = /^aiReview:(?:@[\w-]{1,24}:[\w-]{1,96}:)?[\w.:-]{1,100}$/;
function check(ok, message) { if (!ok) throw new Error(message); }
function checkHistory(value) {
  check(typeof value === 'string' && Buffer.byteLength(value) <= 32 * MiB, '玩家记录过大或格式有误');
  let data;
  try { data = JSON.parse(value); } catch (_) { throw new Error('玩家记录无法解析'); }
  check(record(data), '玩家记录格式有误');
  const rows = Object.hasOwn(data,'map') ? data.map : data;
  check(record(rows) && Object.keys(rows).length <= 100000, '玩家记录数量或格式有误');
  for (const [id, row] of Object.entries(rows)) {
    check(id.length > 0 && id.length <= 200 && !reserved.has(id) && record(row), '玩家条目格式有误');
    if (row.seenGames != null) check(Array.isArray(row.seenGames) && row.seenGames.length <= 1000, '场次记录格式有误');
  }
  return Object.keys(rows).length;
}
function validatePairs(o, patch = false) {
  let encounters = 0;
  check(record(o) && Object.keys(o).length <= MAX_KEY_COUNT, '配置结构或数量有误');
  for (const [k,v] of Object.entries(o)) {
    if (patch && v === null && resettable.has(k)) continue;
    check(k.length && k.length <= 256 && !reserved.has(k) && typeof v === 'string', '配置项格式有误');
    if (isHistory(k)) encounters += checkHistory(v);
  }
  return encounters;
}
function portableStore(o) {
  check(record(o) && Object.keys(o).length <= MAX_KEY_COUNT, '备份结构或数量有误');
  const store = {};
  let skipped = 0, encounters = 0;
  for (const [k,v] of Object.entries(o)) {
    if (!portable.has(k) && !portableAccount.test(k) && !portableReview.test(k)) { skipped++; continue; }
    check(typeof v === 'string' && (isHistory(k) || Buffer.byteLength(v) <= 5 * MiB), '备份有不支持的字段长度或类型');
    store[k] = v;
  }
  encounters = validatePairs(store);
  check(Buffer.byteLength(JSON.stringify(store)) <= MAX_STORE, '备份内容超过容量上限');
  check(Object.keys(store).length, '没有可迁移的数据');
  return { store, skipped, encounters, count: Object.keys(store).length };
}
async function readText(file, limit) {
  const fh = await fs.open(file, 'r');
  try {
    const stat = await fh.stat();
    check(stat.isFile() && stat.size <= limit, '文件超过容量上限或类型有误');
    const text = await fh.readFile('utf8');
    check(Buffer.byteLength(text) <= limit, '文件超过容量上限');
    return text;
  } finally { await fh.close(); }
}
async function atomicWrite(file, text, limit) {
  check(Buffer.byteLength(text) <= limit, '文件超过容量上限');
  const temp = file + '.' + randomUUID() + '.tmp';
  const fh = await fs.open(temp,'wx',0o600);
  try {
    try { await fh.writeFile(text, 'utf8'); await fh.sync(); } finally { await fh.close(); }
    check(await readText(temp,limit) === text, '写入校验失败');
    await fs.rename(temp, file);
  } catch (err) {
    await fs.unlink(temp).catch(()=>{});
    throw err;
  }
}
// A cheap change check for immutable history files. Settings-only writes never
// have to read, parse or serialize several MiB of player records again.
async function fingerprint(name) {
  try {
    const f = await fs.stat(name,{bigint:true});
    return [f.ino,f.size,f.mtimeNs,f.ctimeNs].join(':');
  } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
function createConfigStore(dir) {
  const file = path.join(dir,'poro-config.json'), backup = file+'.bak';
  const side = id => path.join(dir,'poro-encounters-'+id+'.json');
  let current = null, pending = Promise.resolve();
  const enqueue = fn => {
    const result = pending.then(fn);
    pending = result.catch(()=>{});
    return result;
  };
  async function readOne(name) {
    let raw;
    try { raw = await readText(name,MAX_STORE); }
    catch (err) { if (err.code === 'ENOENT') return null; throw err; }
    const obj = JSON.parse(raw);
    check(record(obj), '配置结构无效');
    const id = obj[META];
    let historyStamp, historyBytes = 0;
    if (id !== undefined) {
      check(typeof id === 'string' && UUID.test(id) && !Object.keys(obj).some(isHistory), '玩家记录索引无效');
      historyStamp = await fingerprint(side(id));
      const text = await readText(side(id),MAX_STORE);
      historyBytes = Buffer.byteLength(text);
      check(historyBytes + Buffer.byteLength(raw) <= MAX_STORE, '配置超过容量上限');
      const history = JSON.parse(text);
      check(record(history) && Object.keys(history).length && Object.keys(history).every(isHistory), '玩家记录内容无效');
      delete obj[META];
      Object.assign(obj, history);
    }
    validatePairs(obj);
    return { raw, obj, id, historyStamp, historyBytes };
  }
  async function load() {
    current = null;
    let broken = false, found;
    const initialStamp = await fingerprint(file);
    try { found = await readOne(file); } catch (_) { broken = true; }
    if (found) {
      current = found;
      return { status:'ok', store:found.obj, migrate:!found.id && Object.keys(found.obj).some(isHistory) };
    }
    let previous;
    try { previous = await readOne(backup); } catch (_) { broken = true; }
    if (previous) {
      // Only permit recovery if the original can be preserved and is not over the limit.
      let preserved = true;
      if (broken) {
        try {
          const info = await fs.stat(file);
          check(info.isFile() && info.size <= MAX_STORE,'异常配置过大');
          // Copy bytes, including invalid UTF-8, before permitting recovery.
          await fs.copyFile(file,file+'.corrupt-'+randomUUID(),fs.constants.COPYFILE_EXCL);
        } catch (_) { preserved = false; }
      }
      if (preserved) current = {...previous, recovered:true, initialStamp};
      return {status:preserved?'recovered':'frozen',store:previous.obj};
    }
    if (broken) return {status:'frozen',store:{}};
    current = {obj:{},raw:null,initialStamp};
    return {status:'new',store:{}};
  }
  async function save(changes) {
    check(current, '配置尚未就绪，已禁止覆盖');
    validatePairs(changes, true);
    const merged = {...current.obj,...changes};
    let changed = false, historyDirty = !current.id;
    for (const [k,v] of Object.entries(changes)) {
      if (v !== null) continue;
      if (Object.hasOwn(current.obj, k)) changed = true;
      delete merged[k];
    }
    check(Object.keys(merged).length <= MAX_KEY_COUNT, '配置项过多');
    const settings = {}, history = {};
    for (const [k,v] of Object.entries(merged)) {
      const large = isHistory(k);
      (large ? history : settings)[k] = v;
      if (current.obj[k] !== v) { changed = true; if (large) historyDirty = true; }
    }
    const hasHistory = Object.keys(history).length > 0;
    if (!changed && !current.recovered && !(hasHistory && historyDirty)) return true;
    await fs.mkdir(dir, { recursive:true });
    let oldRef;
    if (current.raw && !current.recovered) {
      check(await readText(file,MAX_STORE) === current.raw, '配置已由其他进程更新，请重新加载');
      try { oldRef = JSON.parse(await readText(backup,MAX_STORE))?.[META]; } catch (_) {}
    } else {
      check(await fingerprint(file) === current.initialStamp, '配置已更新，请重新加载');
      if (current.recovered) check(await readText(backup,MAX_STORE) === current.raw, '恢复副本已更新，请重新加载');
    }
    if (current.id) check(current.historyStamp && await fingerprint(side(current.id)) === current.historyStamp,
      '玩家记录已变更，请先核对原文件');
    let id = current.id;
    if (hasHistory && historyDirty) id = randomUUID();
    if (id) settings[META] = id;
    const raw = JSON.stringify(settings);
    const blob = hasHistory && historyDirty ? JSON.stringify(history) : null;
    const historyBytes = blob ? Buffer.byteLength(blob) : (current.historyBytes || 0);
    check(historyBytes + Buffer.byteLength(raw) <= MAX_STORE, '配置超过容量上限');
    let mirror, historyStamp = current.historyStamp;
    let createdMirror = false, backupWritten = false;
    const rotate = current.raw && !current.recovered;
    try {
      if (blob) {
        await atomicWrite(side(id),blob,MAX_STORE);
        historyStamp = await fingerprint(side(id));
      }
      if (rotate) {
        let backupRaw = current.raw;
        // The two manifests must not depend on a single file. On the first
        // settings-only rotation, create a separate, reusable history copy.
        if (id && id === current.id) {
          mirror = current.mirror;
          if (!mirror || mirror.id !== oldRef || mirror.stamp !== await fingerprint(side(mirror.id))) {
            const copyId = randomUUID();
            await atomicWrite(side(copyId),JSON.stringify(history),MAX_STORE);
            mirror = {id:copyId,stamp:await fingerprint(side(copyId))};
            createdMirror = true;
          }
          backupRaw = JSON.stringify({...JSON.parse(current.raw),[META]:mirror.id});
        }
        await atomicWrite(backup,backupRaw,MAX_STORE);
        backupWritten = true;
      }
      await atomicWrite(file,raw,MAX_STORE);
    } catch (err) {
      if (createdMirror && !backupWritten) await fs.unlink(side(mirror.id)).catch(()=>{});
      if (blob) await fs.unlink(side(id)).catch(()=>{});
      throw err;
    }
    const previousId = current.id;
    current = {raw,obj:merged,id,historyBytes,historyStamp,mirror};
    // Do not prune arbitrary files or any history still referenced by a manifest.
    if (typeof oldRef==='string' && UUID.test(oldRef) && ![id,previousId,mirror?.id].includes(oldRef)) {
      await fs.unlink(side(oldRef)).catch(()=>{});
    }
    return true;
  }
  return {load:()=>enqueue(load),save:patch=>enqueue(()=>save(patch)),idle:()=>pending};
}
module.exports = {createConfigStore, portableStore, atomicWrite, readText, MAX_BACKUP};
