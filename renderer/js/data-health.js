'use strict';
// v1.8.0 S4：数据降级链 —— OP.GG 失效时明确标注，不静默退化成纯版本强度
(function () {
  const state = { opgg: { ok: 0, fail: 0, lastAt: 0, lastError: '' } };
  const FAIL_STREAK = 3;
  function report(source, ok, detail = '') {
    const key = source === 'opgg:counters' ? 'opgg' : null;
    if (!key) return;
    const s = state[key];
    if (ok) { s.ok++; s.fail = 0; s.lastError = ''; }
    else { s.fail++; s.lastError = String(detail || '').slice(0, 120); }
    s.lastAt = Date.now();
  }
  function degraded() {
    return state.opgg.fail >= FAIL_STREAK && state.opgg.fail > state.opgg.ok;
  }
  function noteHtml() {
    if (!degraded()) return '';
    return '<div class="bp-data-degraded">OP.GG 对位数据暂时不可用（连续 ' + state.opgg.fail + ' 次失败），'
      + '当前仅显示版本强度，<b>不代表对位结论</b>；可稍后重试或在浮窗切换数据源。</div>';
  }
  function annotate(container) {
    const el = typeof container === 'string' ? document.getElementById(container) : container;
    if (!el) return false;
    const html = noteHtml();
    if (!html) return false;
    const id = 'bpDataDegradedNote';
    let note = el.querySelector('#' + id);
    if (!note) { note = document.createElement('div'); note.id = id; el.insertBefore(note, el.firstChild); }
    note.outerHTML = html;
    return true;
  }
  window.PoroDataHealth = { report, degraded, noteHtml, annotate, status: () => ({ ...state, opgg: { ...state.opgg } }) };
})();
