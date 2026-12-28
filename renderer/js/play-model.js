'use strict';
// Presentation-only calculations. No client calls, persistence or timers.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.PoroPlayModel = make();
})(globalThis, function () {
  const valid = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  const id = v => Number.isSafeInteger(+v) && +v > 0 ? +v : 0;
  const cid = v => id(v) >= 60000 ? id(v) - 60000 : id(v);
  const uniq = a => [...new Set(a.filter(Boolean))];
  const key = (platform, gid) => JSON.stringify([String(platform || '').toUpperCase(),String(gid)]);
  // Missing fields are sometimes coerced to zero during legacy normalization.
  function measure(g, owner, perMinute) {
    const p = g?.participants?.find(v => owner && v?.puuid === owner);
    if (!p || !g.gid || g.pendingSettlement) return null;
    const dur = Number(g.dur);
    const short = !Number.isFinite(dur) || dur < 300 || !!g.remake || !!p.wasRemake;
    const stat = (q,k) => {
      if (!valid(q[k]) || q.compareMissing?.includes(k)) return null;
      if (!q.compareMissing && q[k] === 0 && (['dmgTaken','cs'].includes(k) ||
          (q.progressDataComplete === false && ['dmg','gold','d'].includes(k)))) return null;
      return q[k];
    };
    const team = g.participants.filter(v => p.teamId != null && v?.teamId === p.teamId);
    const teamKills = team.length >= 2 && team.every(v => stat(v,'k') != null)
      ? team.reduce((n,v) => n+v.k,0) : null;
    const k = stat(p,'k'), a = stat(p,'a'), deaths = stat(p,'d');
    const dmg = stat(p,'dmg'), gold = stat(p,'gold');
    const scale = v => v == null ? null : !perMinute ? v : short ? null : v*60/dur;
    const kp = teamKills && k != null && a != null && k+a <= teamKills ? 100*(k+a)/teamKills : null;
    return { g,p,short, values:[scale(dmg),scale(stat(p,'dmgTaken')),kp,deaths,
      gold && dmg != null ? dmg*100/gold : null,scale(stat(p,'cs'))], kda:[k,deaths,a] };
  }
  function similar(a,b,{anyLane=false,anyDuration=false}={}) {
    if (!a || !b || a.short || b.short || a.g.queueId == null || !cid(a.p.championId)) return false;
    if (+a.g.queueId !== +b.g.queueId || cid(a.p.championId)!==cid(b.p.championId)) return false;
    const byLane = [400,420,430,440,490].includes(+a.g.queueId);
    const laneMatch = !!a.p.position && a.p.position!=='INVALID' && a.p.position===b.p.position;
    return (anyLane || !byLane || laneMatch) && (anyDuration || Math.abs(a.g.dur-b.g.dur)<=300);
  }
  function choose(list,value) {
    return list.includes(value) ? list.filter(x=>x!==value) : list.slice(0,1).concat(value);
  }
  const roles = [['前排类',['Tank','Fighter']],['坦克',['Tank']],['战士',['Fighter']],
    ['法师',['Mage']],['射手',['Marksman']],['辅助',['Support']],['刺客',['Assassin']]];
  function formation(team,index,next,tags) {
    const current = team.map(cid), preview=current.slice();
    if (index>=0 && index<team.length && cid(next)) preview[index]=cid(next);
    const count = (list, group) => list.filter(h => group.some(t=>tags(h)?.includes(t))).length;
    return { current, preview, incomplete:current.concat(preview).some(h=>!tags(h)?.length),
      lines:roles.map(([label,group])=>[label,count(current,group),count(preview,group)]) };
  }
  function draft(session, bench, pickable, aram) {
    if (!Array.isArray(session?.myTeam) || session.localPlayerCellId == null) return null;
    const index = session.myTeam.findIndex(p=>p?.cellId===session.localPlayerCellId);
    if (index<0) return null;
    const team=session.myTeam.map(p=>cid(p?.championId)||cid(p?.championPickIntent));
    const banned = [session.bans?.myTeamBans,session.bans?.theirTeamBans].flat().map(cid);
    const blocked = new Set([...team,...banned,...(session.theirTeam||[]).map(p=>cid(p?.championId))]);
    const pool = aram ? (bench || []).map(v=>v?.id) : pickable || [];
    return {team,index,pool:uniq(pool.map(cid)).filter(h=>!blocked.has(h)),aram};
  }
  function sample(row,data,stage) {
    const map = stage==='all' ? data?.augments : data?.augmentStages?.[stage];
    const stat=(row?.sourceIds || [row?.id]).map(i=>map?.[i])
      .filter(x=>valid(x?.winRate)&&x.winRate<=1&&x.games>0).sort((a,b)=>b.games-a.games)[0];
    if (!stat) return {n:0,wr:null,delta:null};
    const delta=stat.games>=500 && valid(data.baseline) && data.baseline<=1 && !data.stale
      ? (stat.winRate-data.baseline)*100 : null;
    return {n:stat.games,wr:stat.winRate*100,delta};
  }
  // Version-scoped editorial alternatives. They are never used as statistical estimates.
  const patch='16.24';
  const rules = [
    [[30,893,13],/炼狱导管|魔法飞弹|加速巫术|循环往复/,'持续消耗',[6653,3135,3089,4629],'多轮施法时优先灼烧和法穿，爆发装备后移。'],
    [[893,30,13],/珠光护手|巫师式思考|超凡邪恶|尤里卡|回归基本功/,'法强爆发',[3089,4645,3135,4629],'先堆法强再补穿透，防御装备会较晚成型。'],
    [[30],/奥术公理|终极刷新|终极循环往复/,'大招输出',[3118,3089,3135,4645],'围绕大招补充法强与穿透，注意已有的法力装备。'],
    [[893],/虚幻武器|升级：风暴狂涌/,'短程爆发',[4646,3100,3089,3135],'偏向短时间爆发，换取伤害的代价是生存空间。'],
    [[13],/溢流|蓝色屏障|超负荷|巫妖大脑/,'法力成长',[6657,3003,3089,3135],'越早叠层越好，拖到后期可手动跳过时光之杖。'],
    [[13],/由心及物|翻倍时间/,'持续作战',[3003,3110,3089,3135],'面对普攻压力可提早补护甲，输出成型放缓。'],
    [[11,157,236,107],/珠光|暴击|灵魂虹吸|会心防御|无尽之刃|收集者/,'暴击输出',[3031,3036,3072,3046],'围绕暴击和穿甲成型，遇到强开可换入保命装。'],
    [[11,157,236],/虚幻武器|双刀流|秘术冲拳|急速之追求|将他们放倒|全凭身法|闪电打击/,'持续普攻',[3153,6672,3091,3072],'优先攻速和普攻收益，需要较长输出窗口。'],
    [[11,157,107,266,238],/死亡之舞|屹立不倒|贪欲束缚|坦克引擎|渴血|歌利亚巨人/,'近身续战',[6333,3071,3053,3156],'先提高近身生存，放弃一部分爆发。'],
    [[238,107,266,236],/公理|小丑学院|大力|大腕|单曲红人|牙仙子|珠光|穿针引线/,'穿甲爆发',[6696,6694,3814,6333],'侧重切入和技能爆发，前排较多时可手动换装。']
  ];
  function route({champ,row,data,items,owned=[],defend=false,version}) {
    const release = n=>String(n||'').split('.').slice(0,2).join('.');
    const versionOk = release(version)===patch && (!data?.version || release(data.version)===patch) && !data?.stale;
    const rule = versionOk && rules.find(([who,re])=>who.includes(cid(champ)) && re.test(row?.name || ''));
    const base = data?.builds?.filtered?.find(v=>v?.itemIds?.length)?.itemIds || [];
    const pool = [...(rule?.[3]||[]),...base,...(data?.items?.filtered?.all||[]).map(v=>v.id)];
    const have = new Set(owned.map(id));
    if (have.has(3040)) have.add(3003);
    const ok = n=>!have.has(n) && items?.[n]?.name && items[n].maps?.[12]!==false && items[n].gold?.purchasable!==false;
    const choices=uniq(pool.map(id)).filter(ok);
    const magic = [30,13,893].includes(+champ) || data?.builds?.filtered?.[0]?.key==='ap';
    const alt = (rule ? (magic?[3157,3102]:[6333,3814]) : (data?.items?.filtered?.all||[])
      .map(x=>id(x.id)).filter(i=>items?.[i]?.tags?.some(t=>['Armor','SpellBlock'].includes(t)))).find(ok);
    if (defend && alt) {
      const i=choices.indexOf(alt);
      if (i>=0) choices.splice(i,1);
      choices.splice(Math.min(choices.length,1),0,alt);
    }
    const chosen=[];
    for (const n of choices) {
      if ([[3053,3156],[3036,6694],[3003,3040],[3135,3137]].some(group=>group.includes(n)&&group.some(k=>have.has(k)||chosen.includes(k)))) continue;
      chosen.push(n);
      if(chosen.length===3)break;
    }
    return {ids:chosen,title:rule?.[2] || (chosen.length?'英雄常规出装':'手动搭配'),
      note:rule?.[4] || (chosen.length?'仅参考该英雄已有流派和装备数据，未核实与此强化的联动。':'暂无适用路线，可自行选择装备。'),
      rule:!!rule,alt:defend && chosen.includes(alt) ? alt : null };
  }
  return {id,cid,key,uniq,measure,similar,choose,formation,draft,sample,route,patch};
});
