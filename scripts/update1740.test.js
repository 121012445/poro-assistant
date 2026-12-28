'use strict';
// Offline A4 regression. Real updater, IPC handlers and update card, with
// a fake game client, release stream and child process. No installer runs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { assertInstallReady, createUpdater } = require('../main/updater');

const phaseUrl = '/lol-gameflow/v1/gameflow-phase';
const sessionUrl = '/lol-champ-select/v1/session';
const clean = () => ({ dirty: false, restoring: false, density: false });
const idle = {
  request: async url => url === phaseUrl ? 'None' : { httpStatus: 404 },
  readSettings: async () => clean(),
  reportedPhase: () => 'None',
  writing: () => false
};

test('only confirmed idle states can install, including a lobby without champion select', async () => {
  for (const phase of ['None', 'Lobby', 'EndOfGame']) {
    const urls = [];
    await assertInstallReady({ ...idle, reportedPhase: () => phase, request: async url => {
      urls.push(url);
      return url === phaseUrl ? phase : { httpStatus: 404 };
    } });
    assert.deepEqual(urls, phase === 'Lobby' ? [phaseUrl, sessionUrl, phaseUrl] : [phaseUrl]);
  }
});

test('busy and unknown phases from either client or latest event prevent installation', async () => {
  for (const [phase, reason] of [
    ['Matchmaking', /排队/], ['ReadyCheck', /准备/], ['ChampSelect', /选人/],
    ['GameStart', /启动/], ['InProgress', /对局/], ['Reconnect', /重连/],
    ['PreEndOfGame', /结算/], ['WaitingForStats', /结算/], ['TerminatedInError', /异常/],
    [null, /无法确认/], [undefined, /无法确认/], [{ __error: 'offline' }, /无法确认/], ['Other', /无法确认/]
  ]) {
    await assert.rejects(assertInstallReady({ ...idle, request: async () => phase }), reason);
    await assert.rejects(assertInstallReady({ ...idle, reportedPhase: () => phase }), reason);
  }
  await assert.rejects(assertInstallReady({ ...idle, request: async () => { throw Error('offline'); } }), /无法确认/);
  await assert.rejects(assertInstallReady({ ...idle, request: () => new Promise(() => {}) }, 10), /超时/);
});

test('custom champion select, ambiguous session status and a queue during the lobby check all pause', async () => {
  for (const session of [{ myTeam: [] }, { timer: {} }, { httpStatus: 503 }, null]) {
    const request = async url => url === phaseUrl ? 'Lobby' : session;
    await assert.rejects(assertInstallReady({ ...idle, request }), /选人/);
  }
  const phases = ['Lobby', 'Matchmaking'];
  await assert.rejects(assertInstallReady({
    ...idle, request: async url => url === phaseUrl ? phases.shift() : { httpStatus: 404 }
  }), /排队/);
});

test('a pending write, incomplete restore, unsaved density or unavailable renderer blocks installation', async () => {
  for (const [state, reason] of [
    [{ ...clean(), dirty: true }, /未保存/],
    [{ ...clean(), restoring: true, dirty: true }, /正在恢复/],
    [{ ...clean(), density: true }, /密度/],
    [{ dirty: false }, /无法确认/], [{}, /无法确认/], [null, /无法确认/]
  ]) {
    await assert.rejects(assertInstallReady({ ...idle, readSettings: async () => state }), reason);
  }
  await assert.rejects(assertInstallReady({ ...idle, writing: () => true }), /未保存/);
  await assert.rejects(assertInstallReady({ ...idle, readSettings: async () => { throw Error('closed'); } }), /无法确认/);
});

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const main = read('main/index.js');
const start = main.indexOf('function checkInstallReady()');
const end = main.indexOf("ipcMain.handle('update:openPage'", start);
assert.ok(start >= 0 && end > start);
const payload = Buffer.from('mock update, not an executable');
const name = 'Poro-Setup-99.9.9.exe';
const digest = 'sha256:' + createHash('sha256').update(payload).digest('hex');

test('an interrupted release response rejects promptly and a second check can succeed', { timeout: 2000 }, async () => {
  const outcomes = ['aborted', 'error', 'close', 'success'];
  const https = { get(_opts, receive) {
    const req = new EventEmitter();
    req.setTimeout = () => {};
    queueMicrotask(() => {
      const res = Object.assign(new EventEmitter(), { statusCode: 200 });
      receive(res);
      res.emit('data', Buffer.from('{"tag_name":"v1.'));
      const outcome = outcomes.shift();
      if (outcome === 'success') {
        res.emit('data', Buffer.from('7.40","assets":[]}'));
        res.complete = true;
        res.emit('end');
      } else {
        res.complete = false;
        if (outcome === 'aborted') res.emit('aborted');
        if (outcome !== 'close') res.emit('error', Error('connection reset'));
      }
      res.emit('close');
    });
    return req;
  } };
  const getJson = vm.runInNewContext(
    main.match(/const MAX_JSON_RESPONSE_BYTES = [^;]+;/)[0] + '\n' +
    main.match(/function httpGet\(hostname, urlPath, headers\) \{[\s\S]*?\n\}/)[0] + '\nhttpGet',
    { Buffer, https, httpsAgentFor: () => undefined }
  );
  const updater = createUpdater({ getJson, currentVersion: () => '1.7.40', edition: () => 'full' });
  await assert.rejects(updater.check(), /响应中断/);
  await assert.rejects(updater.check(), /connection reset/);
  await assert.rejects(updater.check(), /响应中断/);
  const info = await updater.check();
  assert.equal(info.version, '1.7.40');
  assert.equal(info.available, false);
  assert.equal(outcomes.length, 0);
});

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poro-update-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = [], handlers = new Map(), elements = new Map();
  const game = { phase: 'InProgress', settings: clean(), accept: true, digest };
  const win = { isDestroyed: () => false, webContents: {
    id: 1, isLoadingMainFrame: () => !!game.loading,
    executeJavaScript: async source => {
      game.onRead?.();
      return vm.runInNewContext(source, { window: {
        poroStoreBusy: () => game.settings.dirty,
        poroRestoreBusy: () => game.settings.restoring,
        poroDensityDirty: () => game.settings.density
      } });
    }
  } };
  const app = { getAppPath: () => root, getPath: () => dir, quit: () => calls.push('quit') };
  const ctx = vm.createContext({
    fs, path, URL, app, assertInstallReady, createUpdater, mainWindow: win,
    pendingConfigWrites: 0, lastReportedPhase: game.phase,
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    lcu: { lcuRequest: async (method, url) => {
      calls.push(method + ' ' + url);
      return url === phaseUrl ? game.phase : { httpStatus: 404 };
    } },
    require: () => ({ readBuildEdition: () => 'full' }),
    logErr() {}, sendToWindow() {}, httpsAgentFor() {},
    httpGet: async () => ({ tag_name: 'v99.9.9', assets: [{
      name, size: payload.length, digest: game.digest, browser_download_url: 'https://github.com/test/' + name
    }] }),
    https: { get(options, receive) {
      calls.push('download');
      receive(Object.assign(Readable.from([payload]), { statusCode: 200 }));
      return { on() {}, setTimeout() {} };
    } },
    spawn(file) {
      calls.push('spawn');
      assert.equal(file, path.join(dir, 'poro-update', name));
      const child = new EventEmitter();
      child.unref = () => calls.push('unref');
      queueMicrotask(() => game.failLaunch ? child.emit('error', Error('launch failed')) : child.emit('spawn'));
      return child;
    },
    setTimeout: fn => fn()
  });
  vm.runInContext(main.slice(start, end), ctx);
  const invoke = (channel, id = 1) => handlers.get('update:' + channel)({ sender: { id } });
  const element = id => {
    if (!elements.has(id)) elements.set(id, {});
    return elements.get(id);
  };
  const ui = vm.createContext({
    document: { getElementById: element }, storeSet() {}, escapeHtml: String,
    confirm: () => { calls.push('confirm'); game.onConfirm?.(); return game.accept; },
    lolAPI: {
      checkUpdate: () => invoke('check'), downloadUpdate: () => invoke('download'),
      checkInstallReady: () => invoke('preflight'), installUpdate: () => invoke('install')
    }
  });
  ui.window = ui;
  vm.runInContext(read('renderer/js/update.js'), ui);
  const state = () => vm.runInContext('updateState', ui);
  const phase = value => { ctx.lastReportedPhase = game.phase = value; };
  const html = () => element('updateBody').innerHTML;
  await ui.checkForUpdate(false);
  await ui.downloadUpdate();
  assert.equal(state().phase, 'ready', html());
  assert.deepEqual(calls, ['download']);
  return { ui, ctx, calls, game, invoke, state, phase, html, element, file: path.join(dir, 'poro-update', name) };
}

test('check and download during play are allowed, install waits for a new click and cancel leaves it ready', async t => {
  const { ui, calls, game, phase, state, html } = await fixture(t);
  await ui.installUpdate();
  assert.match(html(), /暂缓安装.*正在对局/);
  assert.ok(!calls.includes('confirm'));
  phase('None');
  await ui.checkForUpdate(true);
  assert.ok(!calls.includes('spawn'));
  game.accept = false;
  await ui.installUpdate();
  assert.equal(state().phase, 'ready');
  assert.equal(state().installing, false);
  assert.equal(calls.at(-1), 'confirm');
  assert.ok(!calls.includes('spawn'));
  game.accept = true;
  await Promise.all([ui.installUpdate(), ui.installUpdate()]);
  assert.equal(calls.filter(x => x === 'confirm').length, 2);
  assert.deepEqual(calls.slice(-3), ['spawn', 'unref', 'quit']);
});

test('queue starts during confirmation, later idle state still requires explicit reconfirmation', async t => {
  const { ui, calls, game, phase, state, html } = await fixture(t);
  phase('Lobby');
  game.onConfirm = () => phase('Matchmaking');
  await ui.installUpdate();
  assert.equal(state().phase, 'ready');
  assert.match(html(), /排队/);
  assert.ok(!calls.includes('spawn'));
  phase('None');
  game.onConfirm = null;
  await ui.installUpdate();
  assert.equal(calls.filter(x => x === 'confirm').length, 2);
  assert.equal(calls.filter(x => x === 'download').length, 1);
  assert.deepEqual(calls.slice(-3), ['spawn', 'unref', 'quit']);
});

test('changes after confirmation are read from the actual renderer and main process guards', async t => {
  const { ui, ctx, calls, game, phase, html, invoke } = await fixture(t);
  phase('None');
  for (const channel of ['preflight', 'install']) assert.match((await invoke(channel, 2)).__error, /调用来源/);
  for (const [key, reason] of [['dirty', /未保存/], ['restoring', /恢复/], ['density', /密度/]]) {
    game.onConfirm = () => { game.settings[key] = true; };
    await ui.installUpdate();
    assert.match(html(), reason);
    game.settings[key] = false;
  }
  game.onConfirm = () => { ctx.pendingConfigWrites++; };
  await ui.installUpdate();
  assert.match(html(), /未保存/);
  ctx.pendingConfigWrites = 0;
  game.onConfirm = () => { game.loading = true; };
  await ui.installUpdate();
  assert.match(html(), /无法确认/);
  assert.ok(!calls.includes('spawn'));
  assert.ok(!calls.includes('quit'));
});

test('an asynchronous installer startup error keeps Poro running and the verified package retryable', async t => {
  const { ui, calls, game, phase, state, html, ctx } = await fixture(t);
  phase('None');
  game.failLaunch = true;
  await ui.installUpdate();
  assert.equal(state().phase, 'ready');
  assert.equal(state().installing, false);
  assert.match(html(), /未能启动/);
  assert.ok(!ctx.app.isQuitting && !calls.includes('quit'));
  game.failLaunch = false;
  await ui.installUpdate();
  assert.deepEqual(calls.slice(-3), ['spawn', 'unref', 'quit']);
  assert.equal(calls.filter(x => x === 'confirm').length, 2);
  assert.equal(calls.filter(x => x === 'download').length, 1);
});

for (const change of ['missing', 'truncated', 'same-size corruption', 'removed during readiness', 'replaced during readiness']) {
  test('recheck downloaded installer and require a fresh download when ' + change, async t => {
    const { ui, file, calls, game, phase, state, element, html } = await fixture(t);
    phase('None');
    if (change === 'missing') fs.unlinkSync(file);
    if (change === 'truncated') fs.truncateSync(file, 1);
    if (change === 'same-size corruption') fs.writeFileSync(file, Buffer.alloc(payload.length));
    if (change.includes('during readiness')) game.onConfirm = () => {
      game.onRead = () => {
        fs.renameSync(file, file + '.old');
        if (change.startsWith('replaced')) fs.writeFileSync(file, Buffer.alloc(payload.length));
      };
    };
    await ui.installUpdate();
    assert.equal(state().phase, 'error');
    assert.match(html(), /重新下载/);
    assert.equal(element('updateCheckBtn').disabled, false);
    assert.ok(!calls.includes('spawn') && !calls.includes('quit'));
    await ui.checkForUpdate(false);
    assert.equal(state().phase, 'available');
  });
}

test('concurrent main-process install requests launch once, and a changed release invalidates the old file', async t => {
  const { phase, calls, invoke, game } = await fixture(t);
  phase('None');
  game.digest = 'sha256:' + '0'.repeat(64);
  assert.equal((await invoke('check')).downloaded, false);
  assert.equal((await invoke('install')).redownload, true);
  assert.ok(!calls.includes('spawn'));
  game.digest = digest;
  await invoke('check');
  await invoke('download');
  const results = await Promise.all([invoke('install'), invoke('install')]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(calls.filter(x => x === 'spawn').length, 1);
  assert.equal(calls.filter(x => x === 'quit').length, 1);
});

