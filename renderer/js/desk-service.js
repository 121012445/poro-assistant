'use strict';
(function(root,create){
 if(typeof module==='object'&&module.exports)module.exports=create(require('./desk-model'),require('./desk-rewards'))
 else root.PoroDeskService=create(root.PoroDeskModel,root.PoroDeskRewards)
})(globalThis,(M,R)=>{
 const ME='/lol-summoner/v1/current-summoner',FRIENDS='/lol-chat/v1/friends',LOOT='/lol-loot/v1/player-loot-map'
 const EVENTS='/lol-event-hub/v1/events',MISSIONS='/lol-missions/v1/missions',GRANTS='/lol-rewards/v1/grants?status=PENDING_SELECTION'
 const delay=ms=>new Promise(done=>setTimeout(done,ms))
 const array=v=>{if(!Array.isArray(v))throw Error('客户端未返回有效列表');return v}
 const fail=msg=>{throw Error(msg)}
 function create(env){
   const {api,scope,active}=env
   const check=()=>{if(!active())fail('操作已停止，或当前账号、对局已变化')}
   async function get(path){
     check()
     const x=await api.lcuRequest('GET',path)
     check()
     if(x?.__error||x==null)fail(x?.httpStatus===429?'查询过于频繁，请稍后再试':'客户端暂未提供这项数据')
     return x
   }
   async function owner(){
     const s=await get(ME)
     if(!s?.puuid||s.puuid!==scope.me)fail('账号已变化，请重新打开工具')
     return s
   }
   async function write(method,url,body,beforeSend){
     check()
     if(!env.allowed())fail('当前是只读模式')
     const phase=await get('/lol-gameflow/v1/gameflow-phase')
     if(!['Lobby','None','EndOfGame'].includes(phase))fail('请在空闲大厅中操作')
     await owner()
     if(!env.allowed())fail('当前是只读模式')
     check()
     beforeSend?.()
     const out=await api.lcuRequest(method,url,body)
     if(out===undefined||out===false||out?.__error||out?.errorCode||out?.success===false){
       const refused=[400,401,403,404,405,422,429].includes(out?.httpStatus)
       throw Object.assign(Error(refused?'客户端拒绝了操作，请刷新后核对':'客户端未确认操作，请刷新后核对'),{refused})
     }
     return out
   }
   async function friendData(basic=false){
     if(basic){
       const list=array(await get(FRIENDS))
       await owner()
       return {list}
     }
     const [list,groups,dates]=await Promise.all([get(FRIENDS),get('/lol-chat/v1/friend-groups').catch(()=>null),get('/lol-store/v1/giftablefriends').catch(()=>null)])
     await owner()
     return {list:array(list),groups,dates}
   }
   async function latest(key){
     if(!M.id(key))return 0
     check()
     if(api.sgpMatchHistory&&scope.region&&env.useSgp){
       let res
       try{res=await api.sgpMatchHistory(scope.region,key,0,1)}catch(e){if(/429|限流/.test(e.message))fail('查询过于频繁，请稍后再试')}
       check()
       if(res?.httpStatus===429||/429|限流/.test(String(res?.__error||'')))fail('查询过于频繁，请稍后再试')
       const t=M.history(res)
       if(t)return t
     }
     return M.history(await get(`/lol-match-history/v1/products/lol/${key}/matches?begIndex=0&endIndex=1`))
   }
   async function removeFriend(item,days,current){
     const data=await friendData()
     const f=current(data).find(f=>f.key===item.key)
     if(!f||f.label!==item.label||f.fid!==item.fid||f.since!==item.since||!M.candidate({...f,last:item.last},days))fail('好友资料或保护状态已变化，请重新核对')
     const last=await latest(item.key)
     if(!last||last!==item.last||!M.candidate({...f,last},days))fail('最近对局已变动或无法确认，停止删除')
     const live=array(await get(FRIENDS)).find(r=>r.puuid===item.key&&r.id===item.fid)
     if(M.state(live)!=='离线')fail('好友状态已变化，停止删除')
     await write('DELETE',FRIENDS+'/'+item.fid)
     await delay(350)
     const after=array(await get(FRIENDS))
     await owner()
     if(after.some(r=>r.puuid===item.key||r.id===item.fid)||(data.list.length>1&&!after.length))fail('未确认好友已移除，请刷新核对')
   }
   async function invite(item){
     const lobby=await get('/lol-lobby/v2/lobby')
     if(!lobby.roomId)fail('请先创建房间')
     const f=array(await get(FRIENDS)).find(x=>x.puuid===item.key&&x.id===item.fid)
     if(!f?.summonerId||M.state(f)!=='在线')fail('好友暂时不可邀请')
     await write('POST','/lol-lobby/v2/lobby/invitations',[{summonerId:f.summonerId}])
   }
   async function eventRow(ev){
     const info=ev.eventInfo||ev,id=M.id(ev.eventId||ev.id)
     if(!id)return null
     const url=EVENTS+'/'+id+'/reward-track/'
     const un=await get(url+'unclaimed-rewards').catch(()=>null),count=un?.rewardsCount??info.unclaimedRewardCount
     if(!Number.isInteger(count)||count<0)fail('活动奖励数量未知')
     if(!count)return null
     const lists=await Promise.all(['items','bonus-items'].map(s=>get(url+s).catch(()=>null)))
     return {id,count,complete:lists.every(Array.isArray)&&un?.rewardsCount===count,tracks:lists.flatMap(M.arr),name:info.eventName||info.title||ev.name,end:info.endDate}
   }
   async function rewards(){
     const bad=[]
     const read=(url,key)=>get(url).then(array).catch(()=>{bad.push(key);return []})
     const [grants,missions,raw]=await Promise.all([read(GRANTS,'奖励组'),read(MISSIONS,'任务'),read(EVENTS,'活动中心')])
     const events=[]
     for(const ev of raw){
       check()
       try{const row=await eventRow(ev);if(row)events.push(row)}catch(e){if(!bad.includes('活动中心'))bad.push('活动中心')}
     }
     await owner()
     return {rows:R.rows({grants,missions,events,grantsUnavailable:bad.includes('奖励组')}),bad}
   }
   async function verify(r){
     const result=await get(r.type==='grant'?GRANTS:r.type==='mission'?MISSIONS:`${EVENTS}/${r.id}/reward-track/unclaimed-rewards`)
     await owner()
     if(r.type==='event')return result.rewardsCount===0
     const values=array(result)
     if(r.type==='grant')return values.every(x=>x?.info?.id)&&!values.some(x=>String(x.info.id)===r.id)
     const m=values.find(x=>String(x.id)===r.id)
     if(!m)return false
     return ['CLAIMED','REWARDED','COMPLETED'].includes(m.status)&&m.claimable!==true
   }
   async function claim(r,picked,submitted){
     const live=(await rewards()).rows.find(v=>v.key===r.key)
     if(!live||live.signature!==r.signature||live.kind!==r.kind||live.block)fail('奖励内容或状态已变动，请刷新后重新选择')
     const args=R.request(live,picked)
     // Persist the pending record immediately before dispatch. A lost reply is ambiguous.
     await write(args[0],args[1],args[2],submitted)
     await delay(500)
     for(let pass=0;pass<2;pass++){
       if(await verify(r).catch(()=>false))return true
       if(!pass)await delay(1150)
     }
     return false
   }
   async function recipe(i){
     return M.box(i,await get('/lol-loot/v1/recipes/initial-item/'+i.lootId).catch(()=>[]))
   }
   async function inventory(progress){
     const inv=M.stock(await get(LOOT))
     const boxes=[],chests=[...inv.values()].filter(r=>r.type==='CHEST')
     for(const item of chests){
       check()
       boxes.push(await recipe(item))
       progress?.(boxes.length,chests.length)
     }
     await owner()
     return {boxes,shards:M.shards(inv),keys:inv.get(M.KEY)?.count||0}
   }
   async function craft(plan,onBatch){
     let spent=0,returnedKeys=0
     const shard=plan.mode==='shard'
     if(shard){
       const cfg=await get('/lol-loot/v1/mass-disenchant/configuration')
       if(cfg.enabled!==true||!(cfg.maxLootItemsSizeMassCraft>0))fail('客户端没有开启批量分解')
     }
     for(const item of plan.items){
       let used=0
       while(used<item.n){
         check()
         const before=M.stock(await get(LOOT)),cur=before.get(item.id)
         if(!cur||cur.count!==item.count-used)fail('库存变化，请重新核对')
         const row=shard?M.shards(before).find(i=>i.id===item.id):await recipe(cur)
         if(!row||row.reason||row.recipe!==item.recipe||row.key!==item.key||row.loot!==item.loot||
           row.name!==item.name||row.value!==item.value||row.single!==item.single)fail('物品、归属或配方已变动')
         const keys=before.get(M.KEY)?.count||0
         if(keys<plan.cost-spent||item.key&&keys!==plan.keys-spent+returnedKeys||shard&&plan.keep&&cur.count-(item.n-used)<1)fail('钥匙或保留数量发生变化，请重新核对')
         const qty=Math.min(item.n-used,item.single?1:10)
         const response=shard?await write('POST','/lol-loot/v1/craft/mass',[{recipeName:row.recipe,lootNames:[row.loot],repeat:qty}]):
           await write('POST',`/lol-loot/v1/recipes/${row.recipe}/craft?repeat=${qty}`,row.key?[item.id,M.KEY]:[item.id])
         await delay(250)
         const updated=M.stock(await get(LOOT))
         await owner()
         const delta=cur.count-(updated.get(item.id)?.count||0)
         const removed=M.arr(response?.removed).filter(r=>r.playerLoot?.lootId===item.id).reduce((s,r)=>s+Math.abs(+r.deltaCount||0),0)
         if(delta!==qty||!updated.size&&(!removed||before.size>1)||removed&&removed!==qty)fail('库存变化未能核实，已停止，请先查看客户端')
         if(item.key){
           const keyDrops=M.arr(response?.added).filter(r=>r.playerLoot?.lootId===M.KEY).reduce((s,r)=>s+M.positive(r.deltaCount),0)
           if((updated.get(M.KEY)?.count||0)!==keys-qty+keyDrops)fail('钥匙变化未能核实，已停止，请先查看客户端')
           returnedKeys+=keyDrops
         }
         used+=qty;if(item.key)spent+=qty
         onBatch(item,qty,M.arr(response?.added),M.arr(response?.redeemed))
       }
     }
   }
   return {owner,friendData,latest,removeFriend,invite,rewards,verify,claim,inventory,craft}
 }
 return {create}
})
