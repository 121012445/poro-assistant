'use strict';
// v1.8.0 可选匿名崩溃采集（默认关闭，用户主动开启）：
// 只记录版本号、时间、LCU 阶段、脱敏后的异常首行与堆栈哈希；
// 不采集 PUUID / 昵称 / 战绩 / 聊天内容 / 文件路径，不自动外发。

const fs = require('fs');
const path = require('path');
const { redactText } = require('./audit');

function stackHash(stack) {
  const s = String(stack || '');
  if (!s) return '';
  const lines = s.split('\n').filter(l => l.trim()).slice(0, 6);
  let h = 2166136261;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      h ^= line.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
  }
  return h.toString(16).padStart(8, '0');
}

class CrashCollector {
  constructor({ userData, version = '', isEnabled = () => false, getPhase = () => '' }) {
    this.dir = path.join(userData || process.cwd(), 'crash-reports');
    this.version = version;
    this.isEnabled = isEnabled;
    this.getPhase = getPhase;
    this.installed = false;
    this.records = [];
  }
  record(err, feature = 'main') {
    if (!this.isEnabled()) return null;
    const message = err && err.message ? err.message : String(err || 'unknown');
    const rec = {
      ts: new Date().toISOString(),
      version: this.version,
      phase: String(this.getPhase() || ''),
      feature: String(feature).slice(0, 48),
      message: redactText(message),
      stackHash: stackHash(err && err.stack)
    };
    this.records.push(rec);
    if (this.records.length > 200) this.records.shift();
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.appendFileSync(path.join(this.dir, 'anonymous.jsonl'), JSON.stringify(rec) + '\n', 'utf8');
      this.prune();
    } catch (e) { /* 落盘失败不影响主流程 */ }
    return rec;
  }
  prune() {
    try {
      const f = path.join(this.dir, 'anonymous.jsonl');
      if (!fs.existsSync(f)) return;
      const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
      if (lines.length <= 200) return;
      fs.writeFileSync(f, lines.slice(-200).join('\n') + '\n', 'utf8');
    } catch (e) { /* ignore */ }
  }
  recent(limit = 30) {
    try {
      const f = path.join(this.dir, 'anonymous.jsonl');
      if (!fs.existsSync(f)) return this.records.slice(-limit);
      return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)
        .map(l => { try { return JSON.parse(l); } catch (e) { return null; } })
        .filter(Boolean).slice(-limit);
    } catch (e) { return this.records.slice(-limit); }
  }
  install() {
    if (this.installed) return;
    this.installed = true;
    process.on('uncaughtException', err => this.record(err, 'uncaughtException'));
    process.on('unhandledRejection', err => this.record(err, 'unhandledRejection'));
  }
}

module.exports = { CrashCollector, stackHash };
