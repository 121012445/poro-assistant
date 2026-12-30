'use strict';
// v1.8.0 可审计与兼容性哨兵：
// 1) WriteAudit —— 记录本次会话中所有客户端写入尝试（含被只读拦截的），路径脱敏；
// 2) ContractProbe —— 启动时只读探测关键 LCU 契约，失效项在界面灰显并给出原因；
// 3) buildDiagnosticBundle —— 一键导出脱敏诊断包（写入清单 + 契约结果 + 崩溃摘要）。
// 全部数据仅留在本机，除非用户主动导出。

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LONG_ID_RE = /(?<=[=/:])\d{10,}(?=[/?&:]|$)/g;

function sanitizePath(p) {
  if (typeof p !== 'string') return '';
  let s = p.replace(UUID_RE, '<id>').replace(LONG_ID_RE, '<id>');
  s = s.replace(/([?&](?:puuid|summonerId|accountId|gameName|tagLine|name)=)[^&]+/gi, '$1<redacted>');
  return s.slice(0, 240);
}

class WriteAudit {
  constructor(limit = 400) {
    this.limit = limit;
    this.entries = [];
    this.blockedCount = 0;
    this.writtenCount = 0;
  }
  record(entry) {
    const e = {
      ts: new Date().toISOString(),
      method: String(entry.method || 'GET').toUpperCase(),
      path: sanitizePath(entry.path || ''),
      status: entry.status == null ? null : Number(entry.status),
      blocked: !!entry.blocked,
      source: String(entry.source || 'unknown').slice(0, 48),
      reason: entry.reason ? String(entry.reason).slice(0, 120) : ''
    };
    this.entries.push(e);
    if (e.blocked) this.blockedCount++; else this.writtenCount++;
    if (this.entries.length > this.limit) this.entries.shift();
    return e;
  }
  list(limit = 100) {
    return this.entries.slice(-Math.max(1, Math.min(this.limit, Number(limit) || 100)));
  }
  export() {
    return {
      type: 'poro-session-write-audit',
      generatedAt: new Date().toISOString(),
      total: this.entries.length,
      blockedCount: this.blockedCount,
      writtenCount: this.writtenCount,
      entries: this.entries.slice()
    };
  }
  clear() {
    this.entries = [];
    this.blockedCount = 0;
    this.writtenCount = 0;
  }
}

// 关键只读契约：路径 / 对应功能 / 失败时的界面提示
const CONTRACTS = [
  { id: 'summoner', feature: '账号与战绩', path: '/lol-summoner/v1/current-summoner', hint: '无法读取当前召唤师，战绩与画像可能为空' },
  { id: 'gameflow', feature: '阶段感知与浮窗调度', path: '/lol-gameflow/v1/session', hint: '无法读取游戏阶段，按阶段自动切换将不可用' },
  { id: 'champselect', feature: '选人助手 / BP 建议', path: '/lol-champ-select/v1/session', hint: '无法读取选人会话，BP 建议不会出现' },
  { id: 'matchhistory', feature: '战绩与赛后复盘', path: '/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=1', hint: 'LCU 战绩接口不可用，将回退到 SGP 或本机缓存' },
  { id: 'owned-champions', feature: '英雄池与版本强度', path: '/lol-champions/v1/owned-champions/minimal', hint: '无法读取英雄列表，选人池可能不完整' },
  { id: 'settings', feature: '游戏设置快照', path: '/lol-game-settings/v1/game-settings', hint: '无法读取游戏设置，锁定/校验功能不可用' }
];

async function probeContracts(requestFn, contracts = CONTRACTS, concurrency = 3) {
  const list = Array.isArray(contracts) ? contracts : CONTRACTS;
  const results = new Array(list.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const i = cursor++;
      const c = list[i];
      let ok = false, status = null, reason = '';
      try {
        const r = await requestFn('GET', c.path);
        if (r && !r.__error) {
          ok = true;
          status = r.httpStatus != null ? r.httpStatus : 200;
        } else {
          status = r && r.httpStatus != null ? r.httpStatus : null;
          reason = (r && r.__error) ? String(r.__error).slice(0, 140) : '无响应';
        }
      } catch (e) { reason = String(e && e.message || e).slice(0, 140); }
      results[i] = { id: c.id, feature: c.feature, path: sanitizePath(c.path), ok, status, reason, hint: ok ? '' : c.hint };
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, list.length)) }, worker));
  return {
    type: 'poro-lcu-contract',
    checkedAt: new Date().toISOString(),
    passed: results.filter(r => r.ok).length,
    total: results.length,
    results
  };
}

function redactText(s) {
  if (typeof s !== 'string') return '';
  return s
    .replace(UUID_RE, '<id>')
    .replace(/([A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '<email>')
    .replace(/(sk-[A-Za-z0-9_-]{8,})/g, '<key>')
    .replace(LONG_ID_RE, '<id>')
    .slice(0, 400);
}

function buildDiagnosticBundle({ version = '', audit = null, contract = null, crashes = [], logs = [], phase = '' } = {}) {
  return {
    type: 'poro-diagnostic-bundle',
    generatedAt: new Date().toISOString(),
    version: String(version),
    phase: String(phase),
    privacy: '已移除 PUUID / 长数字 ID / 邮箱 / API Key；仅包含本地运行诊断信息',
    writeAudit: audit ? audit.export() : null,
    contract: contract || null,
    crashes: Array.isArray(crashes) ? crashes.map(c => ({
      ts: c.ts || '', message: redactText(c.message || ''), stackHash: c.stackHash || '', feature: c.feature || ''
    })).slice(-30) : [],
    logs: Array.isArray(logs) ? logs.map(redactText).slice(-80) : []
  };
}

module.exports = { WriteAudit, ContractProbe: { CONTRACTS, probe: probeContracts }, sanitizePath, redactText, buildDiagnosticBundle };
