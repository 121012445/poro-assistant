// 个人练习只读现有战绩和选人快照。目标及最近五个结果按账号、大区保存在本机。
(function () {
  'use strict';
  const M = window.PoroPracticeModel;
  const esc = s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const tag = g=>M.queues[g.q]+' · '+M.lanes[g.lane];
  const metric = g=>g.key==='cs' ? '分均补刀 ≥ '+g.target : '阵亡 ≤ '+g.target+' 次';
  const time = s=>[Math.floor(s/60),Math.floor(s%60)].map(n=>String(n).padStart(2,'0')).join(':');
  const button = (action,title,primary=false)=>'<button type="button" data-pg="'+esc(action)+'" class="'+(primary?'pg-primary':'')+'">'+esc(title)+'</button>';
  const key = id=>'practiceGoal'+id.scope;
  const allowed = id=>id && growthIdentity()?.scope===id.scope;
  function read(id) {
    let state;
    try { state=JSON.parse(storeGet(key(id)) || '{}'); } catch {}
    const history=[];
    for (const h of Array.isArray(state?.history)?state.history:[]) {
      if (!M.isId(h?.row?.gid) || !M.validGoal(h.goal)) continue;
      const result=M.evaluate(h.row,h.goal);
      if (result) history.push({...h,result});
      if (history.length===5) break;
    }
    return {goal:M.validGoal(state?.goal)?state.goal:null,history,off:state?.off===true,
      skip:String(state?.skip || ''),wait:String(state?.wait || '')};
  }
  function save(id,state) {
    if (!allowed(id)) return false;
    if (typeof _storeWriteFrozen!=='undefined' && _storeWriteFrozen) {
      window.showToast?.('设置保存已暂停，请先检查本机配置。');
      return false;
    }
    const json=JSON.stringify(state);
    storeSet(key(id),json);
    return storeGet(key(id))===json;
  }
  function resultLine(h) {
    const {goal:g,row:r,result:v}=h;
    const score=g.key==='cs' ? r.cs+' 刀 · 分均 '+v.actual.toFixed(2) : '阵亡 '+r.d+' 次';
    const delta=v.actual-g.base;
    const change=Number.isFinite(delta) ? ' · 较基准 '+(delta>0?'+':'')+delta.toFixed(2) : '';
    const verdict=v.ok ? '已达标' : g.key==='cs' ? '还差 '+v.gap+' 刀' : '超出 '+v.gap+' 次';
    return '<div class="pg-line"><strong class="'+(v.ok?'pg-ok':'')+'">'+esc(verdict)+'</strong><span>'+esc(score+change)+
      '</span>'+button('review:'+r.gid,'复盘原局')+'</div>';
  }
  function historyHtml(history) {
    if (!history.length) return '';
    return '<details class="pg-results"><summary>最近 '+history.length+' 次练习</summary>'+history.map(h=>{
      const {row:r,goal:g,compare:c}=h;
      const comp=c && M.isId(c.gid) && M.evaluate(c,g) ? '<div class="pg-line pg-sub">同英雄、同队列、同分路 · '+esc(time(c.dur)+' · '+
        (g.key==='cs'?'分均 '+M.value(c,g.key).toFixed(2):'阵亡 '+c.d+' 次'))+button('compare:'+r.gid,'对照局')+'</div>' : '';
      return '<div class="pg-entry"><div class="pg-sub">'+esc(tag(g)+' · '+time(r.dur)+' · '+metric(g)+' · #'+r.gid)+'</div>'+
        resultLine(h)+comp+'</div>';
    }).join('')+'</details>';
  }
  function controls(list,state,full) {
    if (state.off) return full ? '<div class="pg-line">个人练习已关闭'+button('enable','重新开启')+'</div>' : '';
    const g=state.goal, last=state.history[0];
    if (g) return '<div class="pg-line"><strong>下局练习</strong><span>'+esc(tag(g)+' · '+metric(g))+
      '</span>'+button('cancel','取消目标')+button('off','关闭练习')+'</div><div class="pg-sub">'+
      (state.wait ? '本局无法判断，'+esc(state.wait)+'。目标已保留。' : '仅在相同队列、相同分路提醒和结算。')+'</div>';
    const latest=list[0];
    const options=M.options(list);
    let html=last && latest?.gid===last.row.gid ? '<div class="pg-sub">练习结果 · '+esc(tag(last.goal)+' · '+metric(last.goal))+'</div>'+resultLine(last) : '';
    if (!options.length) return html+(full?'<span class="pg-sub">完成一局分路明确的峡谷对局后，可在这里选择目标。</span>':'');
    if (state.skip===latest.gid) return html+(full?button('enable','本局已跳过，重新选择'):'');
    const pick=options.map(o=>{
      const farm=o.key==='cs';
      return '<label class="pg-choice"><span>'+(farm?'分均补刀 ≥':'阵亡次数 ≤')+'</span>'+
        '<input type="number" aria-label="'+(farm?'目标分均补刀':'目标阵亡上限')+'" data-pg-key="'+o.key+
        '" min="'+(farm?0.1:0)+'" max="'+(farm?20:50)+'" step="'+(farm?0.1:1)+'" value="'+o.target+'" required>'+
        button('start:'+o.key,'练这项',true)+'<small>近 '+o.count+' 局均值 '+o.base.toFixed(1)+'</small></label>';
    }).join('');
    return html+'<div class="pg-line"><strong>下局只练一件事</strong><span class="pg-sub">'+esc(tag(latest))+
      '</span>'+button('skip','跳过')+button('off','关闭练习')+'</div><div class="pg-picks">'+pick+'</div>';
  }
  function panel(games,owner,full=false) {
    const id=growthIdentity();
    if (!id || id.puuid!==owner) return '';
    const list=M.rows(games,id);
    const previous=read(id);
    let state=M.settle(previous,list);
    if (state!==previous) {
      if (!save(id,state)) state=previous;
      else if (!state.goal) window.showToast?.('练习结算 · '+(state.history[0].result.ok?'已达标':'未达标')+' · 成长页查看详情');
    }
    const inside=controls(list,state,full)+(full ? historyHtml(state.history) : '')
      +(full && window.PoroPracticeWeek ? window.PoroPracticeWeek.html(state,list) : '');
    if (!inside && !full) return '';
    return '<div class="pg-practice'+(full?' gw-card':'')+'" data-pg-view="'+(full?'growth':'home')+
      '" data-pg-scope="'+esc(id.scope)+'" data-pg-source="'+esc(list[0]?.gid || '')+'">'+
      (full?'<div class="gw-head"><b>个人练习</b><span>仅保存在本机</span></div>':'')+inside+'</div>';
  }
  function home(games,owner,coach) {
    const html=panel(games,owner);
    if (!html) return coach;
    return coach ? coach.replace(/<\/section>$/,()=>html+'</section>') : '<section class="postgame-coach">'+html+'</section>';
  }
  function redraw(id) {
    for (const el of document.querySelectorAll('[data-pg-view]')) {
      if (el.dataset.pgScope!==id.scope) continue;
      const full=el.dataset.pgView==='growth';
      const html=panel(homeGamesData,id.puuid,full);
      if (html) el.outerHTML=html;
      else if (!full) el.replaceChildren();
    }
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest?.('button[data-pg]');
    const box=b?.closest('[data-pg-view]');
    if (!box) return;
    const id=growthIdentity();
    if (!id || id.scope!==box.dataset.pgScope || homeGamesOwner!==id.puuid || !homeGamesOwnerIsSelf) return;
    const state=read(id), list=M.rows(homeGamesData,id);
    const [action,arg]=b.dataset.pg.split(':');
    if (action==='review' || action==='compare') {
      const entry=state.history.find(h=>h.row.gid===arg);
      const row=action==='review' ? entry?.row : entry?.compare;
      if (row && M.isId(row.gid)) window.PoroPracticeStudio?.(row,entry.goal.key,id);
      return;
    }
    if (box.dataset.pgSource!==(list[0]?.gid || '')) return redraw(id);
    if (action==='start') {
      const option=M.options(list).find(o=>o.key===arg);
      if (!option || state.off || state.goal) return;
      const field=box.querySelector('[data-pg-key="'+option.key+'"]');
      if (!field?.reportValidity()) return;
      const goal={...option,target:field.valueAsNumber,at:Date.now()};
      if (!M.validGoal(goal)) return;
      state.goal=goal;
      state.wait='';
    } else if (action==='skip') state.skip=list[0]?.gid || '';
    else if (action==='enable') {state.off=false;state.skip='';}
    else if (action==='cancel' || action==='off') {
      state.goal=null;state.wait='';state.off=action==='off';
    } else return;
    if (save(id,state)) redraw(id);
  });
  // 选人快照和队列可能先后到达，只拼接同一次选人的数据。
  let reminded='', current=null;
  function selection(session,generation) {
    if (generation==null || !session?.myTeam || window.poroSession?.snapshot?.()?.phase!=='ChampSelect') return;
    const queueId=+(session.queueId || session.queue?.id || (current?.generation===generation && current.queueId) || 0);
    current={session,generation,queueId};
    remind(session,queueId,generation);
  }
  function queue(queueId,generation) {
    if (!current || current.generation!==generation || !queueId) return;
    current.queueId=+queueId;
    remind(current.session,queueId,generation);
  }
  function remind(session,queueId,generation) {
    const s=window.poroSession?.snapshot?.(), id=growthIdentity();
    if (!id || s?.phase!=='ChampSelect' || generation!==s.generation || !queueId) return;
    const stamp=id.scope+'/'+generation;
    if (stamp===reminded) return;
    const {goal,off}=read(id);
    if (off || !M.draft(goal,session,queueId,id.puuid)) return;
    reminded=stamp;
    window.showToast?.('本局练习 · '+tag(goal)+' · '+metric(goal));
  }
  window.PoroPractice={home,panel,selection,queue};
})();
