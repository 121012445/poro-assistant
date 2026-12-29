'use strict';
// 离线模拟渲染进程，所有配置、好友与战绩均只存在内存中。
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const read = name => fs.readFileSync(__dirname + '/renderer/js/' + name + '.js', 'utf8');
const store = new Map([['gameLedger','legacy'], ['aiReview:1.tcoach.p4','{"text":"unknown"}']]);
const c = vm.createContext({console, escapeHtml:String, profileOverride:null, homeGamesOwnerIsSelf:true,
  storeGet:k=>store.get(k), storeSet:(k,v)=>{assert.ok(k);store.set(k,v)}, storeKeys:()=>[...store.keys()],
  PoroGrowth:require('./renderer/js/growth-model')});
c.window=c; c.addEventListener=()=>{};
const run = src => vm.runInContext(src,c);
run(read('session-state'));
const src=read('persist');
run(src.slice(src.indexOf('function currentAccountScope()'),src.indexOf('async function loadStore()')));
for(const name of ['repeat-mistakes','growth','review','replay-marks']) run(read(name));
const login = (id,region='HN1')=>{
  c.poroSession.setAccount(id,region);
  c._myPuuid=c.homeGamesOwner=id;
  c.cachedSummoner={puuid:id};
};
const game = (gid,d,puuid='A',queueId=420)=>({gid,queueId,time:Date.now()-50000+gid*1000,dur:1800,
  platformId:'HN1',participants:[{puuid,championId:1,teamId:100,win:false,k:2,a:3,d,cs:180,position:'MIDDLE'}]});
async function records(){
  const M=c.PoroMistakes, G=c.PoroGrowth;
  login('A','');
  c.growthRecordGames([game(1,9)],'A');
  assert.equal(store.size,2);
  login('A');
  const b=game(1,9,'B'),g=game(1,9);
  assert.equal(c.buildMistakeCard(b,1),'');
  b.participants.push(g.participants[0]);
  c.profileOverride={puuid:'B'};
  assert.equal(c.buildMistakeCard(b,1),'');
  assert.equal(M.readLedger().length,0);
  c.profileOverride=null;
  assert.equal(c.buildMistakeCard({...g,platformId:'JP1'},1),'');
  assert.match(c.buildMistakeCard(g,1),/高阵亡/);
  c.buildMistakeCard(g,1);
  assert.equal(M.readLedger().length,1);
  const old=c.reviewViewCurrent();
  login('B');login('A');
  assert.equal(old(),false);
  const games=Array.from({length:13},(_,i)=>game(i+1,i<3?9:1));
  c.growthRecordGames(games.slice(0,3),'A');
  c.growthRecordGames(games.slice(3).map(x=>({...x,queueId:450})),'A');
  const deaths=()=>M.summarize(M.readLedger(),{mode:'rift'}).find(r=>r.key==='deaths');
  assert.equal(deaths().count,3);
  assert.equal(deaths().window,3);
  c.growthRecordGames(games,'A');
  assert.equal(deaths().count,0);
  assert.equal(deaths().clean,10);
  assert.equal(deaths().window,10);
  assert.equal(c.growthLedger().length,13);
  for(const id of [1,2,3]) c.storeSet(c.aiReviewCacheKey(id,'coach'),JSON.stringify({text:'早期复盘'}));
  const plan = () => G.buildTrainingPlan({games:[...games,...games],puuid:'A',reviews:c.growthReadReviews()});
  assert.equal(plan().reviewed,0);
  assert.equal(c.growthReadReviews().length,3);
  c.storeSet(c.aiReviewCacheKey(12,'coach'),JSON.stringify({text:'(空响应: 模型未返回文本)'}));
  for(const style of ['coach','formal']) c.storeSet(c.aiReviewCacheKey(13,style),JSON.stringify({text:'新复盘'}));
  assert.equal(plan().reviewed,1);
  assert.equal(plan().windowSize,10);
  const extra=game(14,10);
  c.growthRecordGames([{...extra,pendingSettlement:true},{...extra,remake:true},game(14,null)],'A');
  assert.equal(c.growthLedger().length,13);
  c.growthRecordGames([extra,extra],'A');
  assert.equal(c.growthLedger().length,14);
  const out={querySelector:()=>null},btn={parentElement:{querySelector:()=>out}};
  let send;
  c.lolAPI={aiChat:()=>new Promise(resolve=>send=resolve)};
  const pending=c.runAiReview(btn,g,{diffs:[]},1);
  login('B');
  send({choices:[{message:{content:'旧请求'}}]});
  await pending;
  assert.equal(c.growthReadReviews().length,0);
  assert.equal(c.growthLedger().length,0);
  assert.equal(M.readLedger().length,0);
  login('A');
  assert.equal(c.readAiReviewCache(1,'coach').text,'早期复盘');
  assert.equal(c.growthLedger().length,14);
  assert.equal(store.get('gameLedger'),'legacy');
  const marks=c.PoroReplayMarks;
  for(const m of [0,5,15,25]){marks.add(1,'HN1',m,'备注'+m);marks.add(1,'HN1',m,'')}
  assert.equal(marks.read().length,4);
  assert.match(marks.html(),/00:00/);
  assert.equal(marks.find(1,'HN1',0).note,'备注0');
  marks.note(1,0,'','HN1');
  assert.equal(marks.find(1,'HN1',0).note,'');
}
async function friends(){
  const elements={}, calls=[];
  const node=()=>({classList:{remove(){},toggle(){}},querySelector:k=>elements[k]??=node(),querySelectorAll:()=>[],
    setAttribute(){},addEventListener(){},showModal(){this.open=true},close(){this.open=false}});
  let tick, now=Date.now(), dialog;
  Object.assign(c,{PoroDeskModel:require('./renderer/js/desk-model'),PoroDeskService:require('./renderer/js/desk-service'),
    PoroFriends:{portrait:()=>''},document:{body:{append(el){dialog=el}},createElement:node,addEventListener(){},querySelector:()=>null},
    setInterval(fn,ms){if(ms===600)tick=fn},clearInterval(){},addEventListener(){},Date:{now:()=>now},
    localStorage:{getItem(){return null}},lolAPI:{async lcuRequest(method,path){
      calls.push(method);
      if(path.endsWith('current-summoner'))return {puuid:'A',gameName:'玩家'};
      if(path.endsWith('/friends'))return [{puuid:'B',gameName:'朋友',availability:'chat'}];
      return [];
    }}});
  c.poroSession.clearAccount();login('A','');
  run(read('desk'));
  await c.PoroDesk.open('friends');
  assert.match(elements['#dk-list'].innerHTML,/朋友/);
  assert.match(elements['#dk-status'].textContent,/正在同步大区/);
  now+=21000;
  await tick();
  assert.match(elements['#dk-bottom'].innerHTML,/重新读取/);
  login('A');
  await tick();
  assert.equal(dialog.open,true);
  assert.match(elements['#dk-list'].innerHTML,/私人备注/);
  assert.equal(calls.every(m=>m==='GET'),true);
  login('B');
  await tick();
  assert.equal(dialog.open,false);
}
records().then(friends).then(()=>console.log('PASS 记录归属、跨局窗口、迟到回复、书签、好友同步')).catch(e=>{console.error(e);process.exitCode=1});

