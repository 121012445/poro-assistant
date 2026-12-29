// 一次只练一项。输入是已经读取的战绩，计算不依赖登录状态、存储或客户端。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PoroPracticeModel = factory();
})(globalThis, function () {
  'use strict';
  // 与 hasRealPositions 一致。盲选的分路可能只是楼层顺序，不能用来选目标。
  const queues = {400:'征召匹配',420:'单双排',440:'灵活排位',490:'快速匹配'};
  const lanes = {TOP:'上路',JUNGLE:'打野',MIDDLE:'中路',BOTTOM:'下路',UTILITY:'辅助'};
  const lane = value => {
    const k = String(value || '').toUpperCase();
    return ({MID:'MIDDLE',BOT:'BOTTOM',SUPPORT:'UTILITY',ADC:'BOTTOM'})[k] || (lanes[k] ? k : '');
  };
  const same = (a,b) => a.q === b.q && a.lane === b.lane;
  const owns = (scope,g) => scope?.puuid && scope.platformId &&
    String(g?.platformId || '').toUpperCase() === scope.platformId;
  const isId = id => /^[1-9]\d{0,18}$/.test(String(id));
  function rows(games, scope) {
    const map = new Map();
    for (const g of games || []) {
      if (!owns(scope,g) || !isId(g.gid) || !Number.isFinite(+g.time) || +g.time <= 0) continue;
      if (!Array.isArray(g.participants)) continue;
      const players = g.participants.filter(p => p?.puuid === scope.puuid);
      if (players.length !== 1) continue;
      const p = players[0];
      const gid = String(g.gid), dur = Number(g.dur), q = Number(g.queueId);
      // 分路来源不一致时等待后续数据，避免误把补位局当作目标局。
      const roles = new Set([p.position,p.teamPosition,p.individualPosition].map(lane).filter(Boolean));
      const role = roles.size === 1 ? [...roles][0] : '';
      const missing = k => p.compareMissing?.includes(k);
      const metric = k => !missing(k) && Number.isSafeInteger(p[k]) && p[k] >= 0 &&
        (p[k] > 0 || Array.isArray(p.compareMissing)) ? p[k] : null;
      const reason = g.pendingSettlement ? '等待正式结算' : !Number.isFinite(dur) || dur <= 0 ? '缺少时长' :
        /CUSTOM|PRACTICE|TUTORIAL/i.test(g.gameType || '') ? '非正式对局' :
        g.remake || p.wasRemake || dur < 600 ? '重开或时长不足 10 分钟' :
        !role ? '分路未确认' : typeof p.win !== 'boolean' || missing('win') || p.winKnown === false ? '结算数据未齐' : '';
      const row = {gid,time:+g.time,q,lane:role,dur,cid:+p.championId || 0,team:+p.teamId || 0,
        pid:+p.participantId || 0,cs:metric('cs'),d:metric('d'),reason};
      const prior = map.get(gid);
      if (!prior || (prior.reason && !reason) || (prior.reason === reason &&
         Number(row.d != null)+Number(row.cs != null) > Number(prior.d != null)+Number(prior.cs != null))) map.set(gid,row);
    }
    return [...map.values()].sort((a,b)=>b.time-a.time);
  }
  const supported = r => r && queues[r.q] && lanes[r.lane] && !r.reason;
  const value = (r,key) => r[key] == null ? null : key === 'cs' ? r.cs*60/r.dur : r.d;
  function options(list) {
    const latest = list[0];
    if (!supported(latest)) return [];
    const out = [];
    for (const key of ['cs','d']) {
      if ((key === 'cs' && latest.lane === 'UTILITY') || latest[key] == null) continue;
      const sample = list.filter(r=>supported(r) && same(r,latest) && r[key]!=null).slice(0,5);
      const base = sample.reduce((sum,r)=>sum+value(r,key),0)/sample.length;
      const target = key === 'cs' ? Math.min(20,Math.round((base+0.5)*10)/10) : Math.max(0,Math.min(50,Math.round(base)-1));
      out.push({key,base,target,count:sample.length,q:latest.q,lane:latest.lane,source:latest.gid});
    }
    return out;
  }
  function validGoal(g) {
    if (!g || !Number.isInteger(g.q) || !queues[g.q] || !g.lane || g.lane!==lane(g.lane) || !Number.isFinite(g.target)) return false;
    return g.key === 'cs' ? g.lane !== 'UTILITY' && g.target > 0 && g.target <= 20 &&
      Number.isInteger(g.target*10) : g.key === 'd' && Number.isInteger(g.target) && g.target >= 0 && g.target <= 50;
  }
  function evaluate(r,goal) {
    if (!validGoal(goal) || !supported(r) || !same(r,goal) || !Number.isFinite(r.dur) || r.dur<600 ||
        !Number.isSafeInteger(r[goal.key]) || r[goal.key]<0) return null;
    // 分均的阈值以十分之一刀为单位计算，绝不拿显示值判断达标。
    const gap = goal.key === 'cs' ? Math.ceil(Math.round(goal.target*10)*r.dur/600)-r.cs : r.d-goal.target;
    return {ok:gap<=0, gap:Math.max(0,gap), actual:value(r,goal.key)};
  }
  function settle(state,list) {
    const goal = state.goal;
    if (!validGoal(goal) || !Number.isFinite(goal.at) || state.off) return state;
    const unseen = list.filter(r => r.time > goal.at && r.gid !== goal.source &&
      !state.history.some(h=>h.row.gid===r.gid) && r.q===goal.q && (!r.lane || r.lane===goal.lane));
    let wait = '';
    for (const row of unseen.reverse()) {
      const result = evaluate(row,goal);
      if (!result) { wait = row.reason || '缺少这项统计'; continue; }
      const compare = list.find(r=>r.time < row.time && r.gid !== row.gid && r.cid && r.cid === row.cid &&
        Math.abs(r.dur-row.dur)<=300 && evaluate(r,goal));
      const entry = {goal,row,result,compare:compare || null};
      return {...state,goal:null,wait:'',history:[entry,...state.history].slice(0,5)};
    }
    return wait!==(state.wait || '') ? {...state,wait} : state;
  }
  function draft(goal,session,queueId,puuid) {
    if (!validGoal(goal) || !puuid || +queueId !== goal.q || !Array.isArray(session?.myTeam)) return false;
    const selectedQueue = Number(session.queueId || session.queue?.id || 0);
    if (selectedQueue && selectedQueue!==goal.q) return false;
    const me = session.myTeam.find(p=>p && (session.localPlayerCellId!=null
      ? p.cellId===session.localPlayerCellId : p.puuid===puuid));
    return !!me && (!me.puuid || me.puuid===puuid) && lane(me.assignedPosition)===goal.lane;
  }
  // 只用本人的时间线采样和有顺序的事件，不根据事后结果推断原因。
  function evidence(model,owner,key) {
    const p = owner && model.people.find(p=>p.player.puuid===owner);
    if (!p) return [];
    if (key === 'cs') {
      let best = null;
      // 比较 5 分钟左右的完整采样区间，避免用刚开局或尾帧的几秒钟下结论。
      for (let i=0;i<model.samples.length;i++) {
        const a=model.samples[i], x=a.stats[p.id]?.cs;
        if (x==null || a.t<120000) continue;
        const b=model.samples.find(s=>s.t-a.t>=290000 && s.t-a.t<=310000);
        const y=b?.stats[p.id]?.cs;
        if (y==null || y<x) continue;
        const rate=(y-x)/(b.t-a.t);
        if (!best || rate<best.rate) best={t:a.t,end:b.t,delta:y-x,rate};
      }
      return best ? [best] : [];
    }
    if (key!=='d') return [];
    return model.events.filter(e=>e.kind==='kill' && e.victim===p.id).map(e=>{
      const next = p.side && !e.approximate && model.events.find(o=>o.kind==='objective' &&
        !o.approximate && o.side===300-p.side && o.t>e.t && o.t-e.t<=60000);
      return {t:e.t,approximate:e.approximate,after:next ? Math.floor((next.t-e.t)/1000) : null,objective:next?.label};
    });
  }
  return {queues,lanes,rows,options,validGoal,evaluate,settle,draft,evidence,value,isId};
});
