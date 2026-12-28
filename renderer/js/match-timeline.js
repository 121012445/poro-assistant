// Timeline snapshots are point samples. Do not assign the end of a minute to a kill,
// interpolate a route, or use final match totals to fill in missing earlier frames.
(function (root, make) {
  const api = make();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PoroTimeline = api;
})(globalThis, function () {
  'use strict';
  const list = v => Array.isArray(v) ? v : [];
  const val = n => n != null && n !== '' && Number.isFinite(+n) && +n >= 0 ? +n : null;
  const team = t => +t === 100 || +t === 200 ? +t : 0;
  function point(p) {
    if (!p || val(p.x) == null || val(p.y) == null || !(+p.x || +p.y)) return null;
    return { x: +p.x, y: +p.y };
  }
  const metrics = {gold:'经济', cs:'补刀', xp:'经验'};
  const monsters = {BARON_NASHOR:'大龙', DRAGON:'小龙', ELDER_DRAGON:'远古巨龙', RIFTHERALD:'峡谷先锋', HORDE:'虚空巢虫', ATAKHAN:'厄塔汗'};
  const lanes = {TOP_LANE:'上路', MID_LANE:'中路', BOT_LANE:'下路'};
  function unwrap(raw) {
    const data = raw?.json || raw || {};
    const g = data.gameDetail || data.info || data;
    const tl = g.gameTimeline?.timeline || g.gameTimeline || g.timeline || g;
    return {frames:list(data.frames || tl.frames), participants:list(data.participants || g.players || tl.participants || g.participants)};
  }
  function event(e, frame, byId) {
    const killer = +e.killerId || 0, victim = +e.victimId || 0;
    const assists = list(e.assistingParticipantIds).map(Number).filter(n => n > 0);
    const t = val(e.timestamp) ?? frame;
    const rec = {t, approximate:val(e.timestamp) == null, killer, victim, assists,
      pos:point(e.position), side:team(e.killerTeamId) || byId[killer]?.side || 0};
    if (e.type === 'CHAMPION_KILL') {
      const damage=list(e.victimDamageReceived).map(d=>({id:Number(d.participantId),
        value:(val(d.physicalDamage)||0)+(val(d.magicDamage)||0)+(val(d.trueDamage)||0)}))
        .filter(d=>d.id && d.value && byId[d.id]);
      return {...rec, kind:'kill', damage, label:killer ? '击杀' : '阵亡'};
    }
    if (e.type === 'ELITE_MONSTER_KILL') return {...rec,kind:'objective',
      label:monsters[e.monsterSubType] || monsters[e.monsterType] || '史诗野怪'};
    if (e.type === 'BUILDING_KILL') {
      if (!rec.side && team(e.teamId)) rec.side = 300 - +e.teamId;
      return {...rec,kind:'objective',label:(lanes[e.laneType] || '') +
        (e.buildingType === 'INHIBITOR_BUILDING' ? '水晶' : '防御塔')};
    }
    return null;
  }
  // A skirmish requires multiple deaths close in time and at least four involved.
  // If both positions exist, do not group simultaneous kills on opposite sides.
  function clusters(events) {
    const groups = [];
    for (const e of events) {
      if (e.kind !== 'kill') continue;
      let g = groups.slice().reverse().find(a => e.t - a.end <= 14000 && e.t - a.start <= 42000 &&
        (!a.pos || !e.pos || Math.hypot(a.pos.x-e.pos.x,a.pos.y-e.pos.y) <= 3100));
      if (!g) { g={start:e.t,actors:new Set(),kills:[],blue:0,red:0}; groups.push(g); }
      g.end=e.t;
      g.pos=e.pos || g.pos;
      g.kills.push(e);
      if (e.side === 100) g.blue++;
      if (e.side === 200) g.red++;
      for (const n of [e.killer,e.victim,...e.assists]) if (n) g.actors.add(n);
    }
    return groups.filter(g=>g.kills.length >= 2 && g.actors.size >= 4);
  }
  function parse(norm, raw) {
    const {frames, participants} = unwrap(raw);
    const roster = list(norm.participants), byId = Object.create(null), people = [];
    const used = new Set();
    const link = (r, id) => {
      if (!r || used.has(r) || !Number.isInteger(id) || id < 1 || id > 64 || byId[id]) return;
      used.add(r);
      const p={id,side:team(r.teamId),player:r};
      people.push(p);
      byId[id]=p;
    };
    participants.forEach((p,i)=>{
      const id = Number(p?.participantId || i+1);
      const puuid = typeof p === 'string' ? p : p?.puuid;
      if (puuid) link(roster.find(r=>r.puuid===puuid),id);
    });
    roster.forEach((r,i)=>{
      const id=Number(r.participantId || i+1);
      const pid=participants.find(p=>+p?.participantId===id);
      if (!pid?.puuid || !r.puuid || r.puuid===pid.puuid) link(r,id);
    });
    people.sort((a,b)=>a.side-b.side || a.id-b.id);
    const events=[], samples=[], builds=[];
    const sides = [100,200].map(s=>people.filter(p=>p.side===s));
    const complete = people.length===roster.length && sides.every(s=>s.length) &&
      sides[0].length+sides[1].length===people.length && (!participants.length || participants.length===people.length);
    const sum = (arr,key,stats) => complete && arr.every(p=>stats[p.id]?.[key]!=null)
      ? arr.reduce((s,p)=>s+stats[p.id][key],0) : null;
    for (const f of frames) {
      if (!f || val(f.timestamp)==null) continue;
      const t=+f.timestamp, stats=Object.create(null);
      for(const [key,p] of Object.entries(f.participantFrames || {})) {
        if(!p) continue;
        const id=Number(p.participantId || (Array.isArray(f.participantFrames) && f.participantFrames[0] ? +key+1 : key));
        if (!byId[id]) continue;
        const farm=val(p.minionsKilled);
        stats[id]={gold:val(p.totalGold), cs:farm==null?null:farm+(val(p.jungleMinionsKilled)??0),
          xp:val(p.xp ?? p.experience), level:val(p.level), pos:point(p.position)};
      }
      const sums={};
      for(const k of Object.keys(metrics)) {
        const [blue,red]=sides.map(a=>sum(a,k,stats));
        sums[k]={blue,red,diff:blue==null || red==null?null:blue-red};
      }
      samples.push({t,stats,sums});
      for(const ev of list(f.events)) {
        if(!ev) continue;
        const pid=+ev.participantId;
        if(byId[pid]){
          const action={t:val(ev.timestamp)??t, approximate:val(ev.timestamp)==null,pid,kind:'build',side:byId[pid].side};
          const slot=+ev.skillSlot;
          if(ev.type==='SKILL_LEVEL_UP' && Number.isInteger(slot) && slot>=1 && slot<=4)
            builds.push({...action,slot,label:'加点 '+(' QWER'[slot])});
          if(['ITEM_PURCHASED','ITEM_SOLD','ITEM_UNDO'].includes(ev.type))
            builds.push({...action,item:val(ev.itemId || ev.beforeId || ev.afterId),
              label:ev.type==='ITEM_UNDO'?'撤销':ev.type==='ITEM_SOLD'?'出售':'购买'});
        }
        const e=event(ev,t,byId);
        if(e)events.push(e);
      }
    }
    samples.sort((a,b)=>a.t-b.t);
    events.sort((a,b)=>a.t-b.t);
    builds.sort((a,b)=>a.t-b.t);
    const duration=Math.max(samples.at(-1)?.t||0, events.at(-1)?.t||0, builds.at(-1)?.t||0);
    const hasKills=events.some(e=>e.kind==='kill') || (roster.length>0 && roster.every(r=>r.k===0 && r.d===0));
    const fights=clusters(events);
    const swings=[];
    for(let i=1;i<samples.length;i++){
      const a=samples[i-1],b=samples[i];
      if(a.sums.gold.diff==null || b.sums.gold.diff==null || b.t<=a.t)continue;
      const delta=b.sums.gold.diff-a.sums.gold.diff;
      if(delta)swings.push({start:a.t,end:b.t,delta,events:events.filter(e=>e.t>a.t && e.t<=b.t)});
    }
    swings.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
    return {byId,people,samples,events,duration,fights,swings,builds,hasKills,
      usable:duration>0 && (events.length>0 || builds.length>0 || samples.some(f=>Object.values(f.stats).some(p=>p.pos || p.gold!=null || p.cs!=null || p.xp!=null)))};
  }
  function at(model,t) {
    const frame=model.samples.findLast(s=>s.t<=t);
    const kda=Object.create(null),kills={100:0,200:0};
    for(const p of model.people)kda[p.id]=[0,0,0];
    let last=null;
    for(const e of model.events){
      if(e.t>t)break;
      last=e;
      if(e.kind!=='kill')continue;
      if(e.side)kills[e.side]++;
      if(kda[e.killer])kda[e.killer][0]++;
      if(kda[e.victim])kda[e.victim][1]++;
      for(const id of e.assists)if(kda[id])kda[id][2]++;
    }
    return {frame,kda,kills,last};
  }
  return {parse,at,metrics,unwrap};
});

