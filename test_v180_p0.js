'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = __dirname;
const { WriteAudit, ContractProbe, sanitizePath, buildDiagnosticBundle } = require(path.join(root, 'main/audit.js'));
const { CrashCollector, stackHash } = require(path.join(root, 'main/crash-report.js'));

// 1. 写入审计脱敏与环形缓冲
const audit = new WriteAudit(5);
audit.record({ method: 'POST', path: '/lol-chat/v1/conversations/3f2a1111-2222-3333-4444-555566667777/messages?puuid=abc123456789', status: 200 });
audit.record({ method: 'PATCH', path: '/lol-summoner/v1/summoners/1234567890123456', status: 403, blocked: true, reason: '纯净只读' });
const exp = audit.export();
assert.equal(exp.total, 2);
assert.equal(exp.writtenCount, 1);
assert.equal(exp.blockedCount, 1);
assert(!exp.entries[0].path.includes('3f2a1111'));
assert(!exp.entries[0].path.includes('abc123456789'));
assert(exp.entries[0].path.includes('<id>'));
assert(sanitizePath('/a?puuid=SENSITIVE').includes('<redacted>'));
for (let i = 0; i < 10; i++) audit.record({ method: 'POST', path: '/x' });
assert.equal(audit.list().length, 5);

// 2. 契约探针并发与灰显元数据
const seen = [];
ContractProbe.probe(async (m, p) => {
  seen.push(m + ' ' + p);
  return p.includes('champ-select') ? { __error: '404', httpStatus: 404 } : { ok: true };
}, ContractProbe.CONTRACTS, 3).then(r => {
  assert.equal(r.passed + '/' + r.total, '5/6');
  assert.equal(r.passed, 5);
  const fail = r.results.find(x => !x.ok);
  assert.equal(fail.id, 'champselect');
  assert.ok(fail.hint.includes('BP'));
  assert.equal(seen.length, 6);
  assert(seen.every(s => s.startsWith('GET ')));

  // 3. 脱敏诊断包
  const bundle = buildDiagnosticBundle({ version: '1.8.0', audit, contract: r, logs: ['puuid=3f2a1111-2222-3333-4444-555566667777 sk-abcdefgh1234'] });
  assert.equal(bundle.version, '1.8.0');
  assert.equal(bundle.writeAudit.total, 5);
  assert(!JSON.stringify(bundle).includes('3f2a1111-2222-3333-4444-555566667777'));
  assert(!JSON.stringify(bundle).includes('sk-abcdefgh1234'));

  // 4. opt-in 崩溃采集默认关闭
  const tmp = path.join(require('os').tmpdir(), 'poro-crash-test-' + Date.now());
  let enabled = false;
  const collector = new CrashCollector({ userData: tmp, version: '1.8.0', isEnabled: () => enabled });
  assert.equal(collector.record(new Error('secret puuid 3f2a1111-2222-3333-4444-555566667777')), null);
  enabled = true;
  const rec = collector.record(new Error('secret 3f2a1111-2222-3333-4444-555566667777'), 'bp');
  assert.equal(rec.version, '1.8.0');
  assert(!rec.message.includes('3f2a1111'));
  assert(/^[0-9a-f]{8}$/.test(rec.stackHash));
  assert.equal(stackHash('a\nb'), stackHash('a\nb'));
  assert.equal(collector.recent().length, 1);

  // 5. 接线与 CI
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert(pkg.scripts.test.includes('node test_v180_p0.js'));
  assert(pkg.scripts.test.includes('node test_test_wiring.js'));
  assert(fs.existsSync(path.join(root, '.github/workflows/release.yml')));
  assert(fs.readFileSync(path.join(root, 'main/preload.js'), 'utf8').includes('contractProbe:'));
  console.log('v1.8.0 P0 可审计与契约测试通过');
}).catch(e => { console.error(e); process.exit(1); });
