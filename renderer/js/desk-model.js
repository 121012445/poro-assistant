'use strict';
// Display only what the client supplied. An incomplete record must not become an action.
(function(root,factory){
 const model=factory()
 if(typeof module==='object'&&module.exports)module.exports=model
 else root.PoroDeskModel=model
})(globalThis,()=>{
 const arr=x=>Array.isArray(x)?x:[]
 const str=x=>typeof x==='string'||typeof x==='number'?String(x).trim():''
 const positive=n=>Number.isSafeInteger(+n)&&+n>0?+n:0
 const id=x=>/^[a-z0-9_:-]{1,160}$/i.test(str(x))?str(x):''
 const time=x=>{
   const v=Number(x),n=Number.isFinite(v)?v*(v<1e11?1000:1):Date.parse(x)
   return Number.isFinite(n)&&n>946684800000&&n<4102444800000?n:0
 }
 const DAY=86400000
 function history(raw){
   return Math.max(0,...arr(raw?.games?.games||raw?.games||raw).map(row=>{
     const g=row?.json||row,t=time(g?.gameCreation||g?.gameCreationDate||g?.gameStartTimestamp)
     return t<=Date.now()?t:0
   }))
 }
 function shared(games,me){
   const result=new Map(),seen=new Set()
   for(const g of arr(games)){
     const mine=arr(g?.participants).find(p=>p?.puuid===me)
     if(!mine||!mine.teamId||!g.gid||seen.has(String(g.gid)))continue
     seen.add(String(g.gid))
     const handled=new Set()
     for(const p of g.participants){
       if(!p?.puuid||p.puuid===me||p.teamId!==mine.teamId||handled.has(p.puuid))continue
       handled.add(p.puuid)
       const r=result.get(p.puuid)||{n:0,w:0,known:0,last:0}
       r.n++
       if(time(g.time)>r.last){
         r.last=time(g.time);r.gid=String(g.gid);r.server=str(g.platformId).toUpperCase()
         r.mode=str(g.mode);r.pending=!!g.pendingSettlement;r.win=mine.win
       }
       if(typeof mine.win==='boolean'){r.known++;if(mine.win)r.w++}
       result.set(p.puuid,r)
     }
   }
   return result
 }
 function state(f){
   const game=str(f?.lol?.gameStatus||f?.gameStatus).toLowerCase(),a=str(f?.availability).toLowerCase()
   if(['ingame','in_game','inprogress'].includes(game)||a==='ingame')return '对局中'
   if(['championselect','champselect','inqueue','inmatchmaking','hosting','inlobby','spectating'].includes(game))return '忙碌'
   return ({offline:'离线',away:'离开',dnd:'勿扰',mobile:'手机',chat:'在线',online:'在线'})[a]||'未知'
 }
 function friends(list,groups,dates,sharedGames,memory,last,readIcon){
   const group=new Map(arr(groups).map(g=>[String(g.id),str(g.name)]))
   const bySummoner=new Map(arr(dates).filter(d=>d?.summonerId&&String(d.summonerId)!=='0').map(d=>[String(d.summonerId),d]))
   const seen=new Set(),rows=[]
   for(const f of arr(list)){
     const key=id(f?.puuid),fid=id(f?.id)
     if(!key||seen.has(key))continue
     seen.add(key)
     const info=memory.get(key)||{},duo=sharedGames.get(key)
     const name=str(f.gameName||f.name||f.displayName),tag=str(f.gameTag||f.tagLine||f.gameTagLine)
     const g=group.get(String(f.groupId))||str(f.groupName)
     const extra=bySummoner.get(String(f.summonerId))
     const profileIconId=readIcon?.(f)??readIcon?.(extra)??null
     rows.push({key,fid,name:name||'未知好友',label:(name||'未知好友')+(tag?'#'+tag:''),tag,canIdentify:!!name,
       profileIconId,group:g&&g!=='**Default'?g:'综合',state:state(f),since:time(extra?.friendsSince)||time(f.friendsSince),
       last:last.get(key)||0,duo,note:str(info.note),pin:!!info.pin,protect:!!info.protect})
   }
   return rows
 }
 function candidate(f,days,now=Date.now()){
   const cutoff=now-days*DAY
   return !!(f?.fid&&f.canIdentify&&f.state==='离线'&&!f.pin&&!f.protect&&f.last&&f.last<=cutoff&&
     (!f.since||f.since<=cutoff)&&(!f.duo||f.duo.last&&f.duo.last<=cutoff))
 }
 const KEY='MATERIAL_key'
 function stock(raw){
   if(!raw||typeof raw!=='object'||Array.isArray(raw)||raw.__error)throw Error('战利品库存暂不可用')
   const out=new Map()
   for(const [name,item] of Object.entries(raw)){
     const k=id(item?.lootId||name)
     if(k&&positive(item?.count))out.set(k,{...item,lootId:k,count:+item.count})
   }
   if(Object.keys(raw).length&&!Object.values(raw).some(r=>r?.lootId&&r.count!=null))throw Error('暂不支持该库存格式')
   return out
 }
 const lootName=i=>str(i?.localizedName||i?.itemDesc||i?.lootName||i?.lootId)||'未命名物品'
 function box(item,recipes){
   const r=arr(recipes)[0],slots=arr(r?.slots),self=slots.find(s=>s.slotNumber===0),key=slots.find(s=>s.slotNumber===1)
   const row={id:item.lootId,count:item.count,name:lootName(item),reason:'请到客户端确认开启方式'}
   if(item.type!=='CHEST'||!id(row.id)||arr(recipes).length!==1||r?.type!=='OPEN'||!id(r.recipeName)||
      ![1,2].includes(slots.length)||self?.quantity!==1||!arr(self.lootIds).includes(row.id))return row
   if(slots.length===2&&(key?.quantity!==1||!arr(key.lootIds).includes(KEY)))return {...row,reason:'材料不足或需要其他材料'}
   return {...row,name:str(item.localizedName||item.itemDesc||r.contextMenuText)||row.name,reason:'',key:slots.length===2,recipe:r.recipeName,single:r.singleOpen!==false}
 }
 function shards(items){
   return [...items.values()].filter(i=>i.type==='CHAMPION_RENTAL').map(i=>{
     const owned=i.itemStatus==='OWNED',value=positive(i.disenchantValue),recipe=id(i.disenchantRecipeName),loot=id(i.lootName)
     const safe=owned&&value&&recipe&&loot&&i.disenchantLootName==='CURRENCY_champion'&&!/nodisenchant/i.test(str(i.tags))
     return {id:i.lootId,name:str(i.itemDesc)||lootName(i),count:i.count,owned,value,recipe,loot,reason:safe?'':owned?'客户端未提供可用分解配方':'未确认拥有，已跳过'}
   })
 }
 function plan(rows,picks,mode,keys,keep){
   const items=[];let total=0,cost=0,essence=0
   for(const row of rows){
     const n=positive(picks.get(row.id));if(!n)continue
     if(row.reason||!row.recipe||n>row.count-(mode==='shard'&&keep?1:0))throw Error('数量或材料变化，请重新选择')
     if(mode==='shard'&&(!row.owned||!row.loot||!row.value))throw Error('不支持该碎片')
     items.push({...row,n});total+=n
     if(row.key)cost+=n
     if(mode==='shard')essence+=n*row.value
   }
   if(cost>keys)throw Error('所有宝箱共用钥匙，请减少开启数量')
   return {mode,items,total,cost,essence,keys,keep}
 }
 return {id,str,time,arr,positive,history,shared,friends,state,candidate,KEY,stock,box,shards,lootName,plan,DAY}
})
