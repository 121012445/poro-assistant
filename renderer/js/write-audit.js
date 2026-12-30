'use strict';
// v1.8.0 可审计与兼容性哨兵（渲染层）：
// - 显示会话写入清单与 LCU 契约探测结果
// - 契约失效时把对应功能卡片灰显并给出原因，而不是静默失败
// - 一键导出会话写入清单 / 脱敏诊断包
// - opt-in 匿名崩溃采集（默认关闭）
(function () {
  const FEATURE_MATCH = [
    { id: 'champselect', words: ['选人助手', 'BP', '自动 BP', '选人保底'] },
    { id: 'gameflow', words: ['浮窗', '对局提示', '阶段'] },
    { id: 'matchhistory', words: ['战绩', '复盘', '成长', '画像'] },
    { id: 'summoner', words: ['账号', '玩家记忆'] },
    { id: 'owned-champions', words: ['英雄库', '选人池'] },
    { id: 'settings', words: ['游戏设置', '锁定游戏设置'] }
  ];
  let latestContract = null;
  let auditSummary = null;

  function api() { return (typeof lolAPI !== 'undefined' ? lolAPI : (typeof window !== 'undefined' ? window.lolAPI : null)) || null; }
  function download(name, obj) {
    try {
      const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      return true;
    } catch (e) { return false; }
  }
  function stamp() { return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19); }

  function applyContractGreyout(contract) {
    const page = document.getElementById('page-tools');
    if (!page || !contract || !Array.isArray(contract.results)) return;
    const failed = contract.results.filter(r => !r.ok);
    page.querySelectorAll('.tool-card').forEach(card => {
      card.classList.remove('contract-degraded');
      card.removeAttribute('data-degrade-reason');
      const title = card.querySelector('h3')?.textContent || '';
      const hit = failed.find(f => {
        const m = FEATURE_MATCH.find(x => x.id === f.id);
        return m && m.words.some(w => title.includes(w));
      });
      if (hit) {
        card.classList.add('contract-degraded');
        card.dataset.degradeReason = hit.hint || '客户端接口暂不可用';
      }
    });
  }

  async function runProbe() {
    const a = api();
    if (!a || typeof a.contractProbe !== 'function') return null;
    try {
      latestContract = await a.contractProbe();
      applyContractGreyout(latestContract);
      render();
      return latestContract;
    } catch (e) { return null; }
  }

  async function refreshAudit() {
    const a = api();
    if (!a || typeof a.auditExport !== 'function') return null;
    try {
      auditSummary = await a.auditExport();
      render();
      return auditSummary;
    } catch (e) { return null; }
  }

  function render() {
    const box = document.getElementById('writeAuditBox');
    if (!box) return;
    const a = api();
    const c = latestContract;
    const contractText = c
      ? ('客户端接口 ' + c.passed + '/' + c.total + ' 正常' + (c.passed < c.total ? ' · ' + c.results.filter(r => !r.ok).map(r => r.feature).join('、') + ' 已灰显' : ''))
      : '尚未探测客户端接口';
    const auditText = auditSummary
      ? ('本次会话写入 ' + auditSummary.writtenCount + ' 次 · 只读拦截 ' + auditSummary.blockedCount + ' 次')
      : '会话写入清单待加载';
    box.innerHTML =
      '<div class="wa-row">' +
        '<span class="wa-item"><i class="wa-dot ' + (c && c.passed === c.total ? 'ok' : 'warn') + '"></i>' + contractText + '</span>' +
        '<span class="wa-item">' + auditText + '</span>' +
      '</div>' +
      '<div class="wa-actions">' +
        '<button type="button" class="sg-btn" id="waProbe">探测接口</button>' +
        '<button type="button" class="sg-btn" id="waExportAudit">导出写入清单</button>' +
        '<button type="button" class="sg-btn" id="waExportBundle">导出脱敏诊断包</button>' +
        '<label class="wa-optin"><input type="checkbox" id="waCrashOptIn" ' + (box.dataset.crashOptIn === '1' ? 'checked' : '') + '> 匿名崩溃采集（默认关闭）</label>' +
      '</div>';
    box.querySelector('#waProbe').addEventListener('click', () => runProbe());
    box.querySelector('#waExportAudit').addEventListener('click', async () => {
      const data = a && a.auditExport ? await a.auditExport().catch(() => null) : null;
      if (data) { download('poro-write-audit-' + stamp() + '.json', data); if (typeof toolMsg === 'function') toolMsg('已导出本次会话写入清单'); }
    });
    box.querySelector('#waExportBundle').addEventListener('click', async () => {
      const data = a && a.diagnosticBundle ? await a.diagnosticBundle().catch(() => null) : null;
      if (data) { download('poro-diagnostic-' + stamp() + '.json', data); if (typeof toolMsg === 'function') toolMsg('已导出脱敏诊断包（不含 PUUID / 昵称 / 战绩）'); }
    });
    box.querySelector('#waCrashOptIn').addEventListener('change', async e => {
      if (a && a.privacySet) {
        const p = await a.privacySet({ crashOptIn: !!e.target.checked }).catch(() => null);
        box.dataset.crashOptIn = p && p.crashOptIn ? '1' : '0';
        if (typeof toolMsg === 'function') toolMsg(box.dataset.crashOptIn === '1' ? '已开启匿名崩溃采集（仅本地，不含隐私）' : '已关闭匿名崩溃采集');
      }
    });
  }

  async function init() {
    const a = api();
    if (a && a.privacyPrefs) {
      try { const p = await a.privacyPrefs(); const box = document.getElementById('writeAuditBox'); if (box) box.dataset.crashOptIn = p && p.crashOptIn ? '1' : '0'; } catch (e) {}
    }
    await refreshAudit();
    if (a && a.contractStatus) {
      try { latestContract = await a.contractStatus(); applyContractGreyout(latestContract); } catch (e) {}
    }
    render();
  }

  window.PoroWriteAudit = { init, runProbe, refreshAudit, applyContractGreyout, download, render };
  if (typeof window !== 'undefined') {
    window.addEventListener('DOMContentLoaded', () => setTimeout(init, 500));
  }
})();
