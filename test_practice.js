'use strict';
// 个人练习的判断只依赖已读取的本人战绩和选人快照。
const assert=require('node:assert/strict');
const M=require('./renderer/js/practice-model');
const T=require('./renderer/js/match-timeline');
const scope={platformId:'HN1',puuid:'A'};
function game(gid=1, stats={}, meta={}) {
  return {gid,platformId:'HN1',time:1000*gid,dur:1800,queueId:420,
    participants:[{puuid:'A',participantId:1,teamId:100,championId:1,position:'MIDDLE',
      win:false,cs:156,d:3,compareMissing:[],...stats}],...meta};
}
const list=(...games)=>M.rows(games,scope);
const [farm,death]=M.options(list(game()));
assert.equal(farm.base,5.2);
assert.equal(death.target,2);
assert.deepEqual(M.options(list(game(2,{position:'SUPPORT'}))).map(x=>x.key),['d']);
assert.equal(list(game(3,{puuid:'B'}),game(4,{}, {platformId:'JP1'})).length,0);
assert.equal(M.rows([game()],{...scope,platformId:''}).length,0);
assert.equal(list(game(),game()).length,1);
assert.equal(list(game(3,{}, {participants:[...game().participants,...game().participants]})).length,0);
for (const queueId of [430,480]) {
  assert.deepEqual(M.options(list(game(1,{}, {queueId}))),[]);
  assert.equal(M.validGoal({...farm,q:queueId}),false);
}
assert.deepEqual(M.options(list(game(1,{}, {gameType:'CUSTOM_GAME'}))),[]);
const goal={...farm,target:6,at:1200}, state={goal,history:[]};
const settle=(...games)=>M.settle(state,list(...games));
const disputed = game(2,{teamPosition:'MID',individualPosition:'UTILITY',cs:180});
assert.deepEqual(M.options(list(disputed)),[]);
const pendingLane = settle(disputed);
assert.equal(pendingLane.goal,goal);
assert.equal(pendingLane.wait,'分路未确认');
assert.equal(pendingLane.history.length,0);
const corrected = game(2,{teamPosition:'MID',individualPosition:'MIDDLE',cs:180});
assert.equal(M.settle(pendingLane,list(corrected)).history[0].result.ok,true);
for(const g of [game(1),game(2,{position:'UTILITY'}),game(3,{}, {queueId:440}),game(4,{}, {queueId:450})]) assert.equal(settle(g),state);
for(const g of [game(2,{winKnown:false}), game(2,{win:null}), game(2,{compareMissing:['cs']}),game(2,{position:''}),
  game(2,{}, {pendingSettlement:true}),game(2,{wasRemake:true}),game(2,{}, {dur:599})]) {
  const wait=settle(g); assert.equal(wait.goal,goal);assert(wait.wait);
  assert.equal(M.settle(wait,list(g,game(2,{cs:180}))).history[0].result.ok,true);
}
for(const [cs,dur,gap] of [[179,1800,1],[180,1800,0],[180,1801,1],[192,1800,0]]) {
  const after=settle(game(2,{cs},{dur}),game());
  const h=after.history[0];assert.equal(h.result.ok,gap===0);assert.equal(h.result.gap,gap);
  assert.equal(h.compare.gid,'1');assert.equal(after.goal,null);
  assert.equal(M.settle(after,list(game(2,{cs},{dur}))),after);
}
assert.equal(settle(game(3),game(2),game()).history[0].row.gid,'2');
assert.equal(M.settle(settle(game(2,{position:''})),list(game(2,{position:'UTILITY'}))).wait,'');
assert.equal(settle(game(3),game(2,{championId:2}),game(1,{}, {dur:1499})).history[0].compare,null);
assert.equal(M.evaluate(list(game(2,{d:0}))[0],death).ok,true);
assert.equal(M.evaluate(list(game(2,{d:0,compareMissing:['d']}))[0],death),null);
const session={localPlayerCellId:1,myTeam:[{puuid:'A',cellId:1,assignedPosition:'middle'}]};
assert(M.draft(goal,session,420,'A'));assert(!M.draft(goal,session,440,'A'));assert(!M.draft(goal,session,420,'B'));
assert(!M.draft(goal,{...session,queue:{id:440}},420,'A'));
const timeline=T.parse(game(),{frames:[
  {timestamp:120000,participantFrames:{1:{minionsKilled:14}}},
  {timestamp:420000,participantFrames:{1:{minionsKilled:39}}},
  {timestamp:720000,participantFrames:{1:{minionsKilled:47}}},
  {timestamp:1200000,events:[{type:'CHAMPION_KILL',victimId:1,timestamp:1122000},
   {type:'ELITE_MONSTER_KILL',monsterType:'DRAGON',killerTeamId:200,timestamp:1148000},
   {type:'CHAMPION_KILL',victimId:1}]}]});
const evidence=M.evidence(timeline,'A','d');
assert.equal(evidence[0].after,26);assert.equal(evidence[0].objective,'小龙');
assert(evidence[1].approximate);assert.equal(evidence[1].after,null);
assert.equal(M.evidence(timeline,'A','cs')[0].t,420000);
assert.equal(M.evidence(timeline,'A','cs')[0].delta,8);
assert.deepEqual(M.evidence(timeline,'B','cs'),[]);
console.log('个人练习通过：归属、队列、分路、重开、缺字段、去重、精确阈值、对照局、选人、时间线。');
