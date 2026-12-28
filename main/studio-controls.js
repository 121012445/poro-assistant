'use strict';
// Position is a fraction of the available travel on the game display.
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))
function settings(raw){
  const n=(key,lo,hi,def)=>Number.isFinite(raw?.[key])?clamp(raw[key],lo,hi):def
  return {zoom:Math.round(n('zoom',75,150,100)),opacity:Math.round(n('opacity',45,100,100)),
    x:n('x',0,1,null),y:n('y',0,1,null),...(raw?.compact===true?{compact:true}:{})}
}
function measure(area,game,dpi,raw){
  const cfg=settings(raw)
  const factor=(game?.height?game.height/1440:area.height/1080)*Math.min(1.12,Math.sqrt(Math.max(1,dpi||1)))
  const scale=Math.min(area.width/400,area.height/560,clamp(factor,.70,1.30)*cfg.zoom/100)
  const width=Math.round(400*scale),height=Math.round((cfg.compact?184:560)*scale)
  const frame=game||area,dx=area.width-width,dy=area.height-height
  const x=cfg.x==null?frame.x+frame.width-width-16:area.x+dx*cfg.x
  const y=cfg.y==null?frame.y+(frame.height-height)/2:area.y+dy*cfg.y
  return {area,scale,bounds:{x:clamp(Math.round(x),area.x,area.x+dx),y:clamp(Math.round(y),area.y,area.y+dy),width,height}}
}
function moved(cfg,area,b){
  return settings({...cfg,x:(b.x-area.x)/Math.max(1,area.width-b.width),y:(b.y-area.y)/Math.max(1,area.height-b.height)})
}
// Only the local replay player's playback endpoint is exposed. No arbitrary URL or body.
function player(method,body) {
  return new Promise((resolve,reject)=>{
    const payload=body?JSON.stringify(body):''
    const req=require('https').request({
      hostname:'127.0.0.1',port:2999,path:'/replay/playback',method,agent:false,rejectUnauthorized:false,
      headers:payload?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}:{}
    },res=>{
      let text=''
      res.setEncoding('utf8')
      res.on('data',chunk=>{text+=chunk;if(text.length>16384)req.destroy(Error('size'))})
      res.on('error',reject)
      res.on('end',()=>{
        if(res.statusCode!==200)return reject(Error('unavailable'))
        try{resolve(JSON.parse(text))}catch(e){reject(e)}
      })
    })
    req.on('error',reject);req.setTimeout(1800,()=>req.destroy(Error('timeout')));req.end(payload)
  })
}
async function control(cmd,sec,expected,call=player){
  if(!['read','seek','pause','resume'].includes(cmd))return {error:'input'}
  if(cmd==='seek'&&(!Number.isFinite(sec)||sec<0||sec>86400))return {error:'input'}
  const read=async()=>{
    const v=await call('GET')
    if(typeof v?.paused!=='boolean'||!Number.isFinite(v.time)||!Number.isFinite(v.length)||v.length<=0)throw Error('invalid')
    return {time:v.time,length:v.length,paused:v.paused}
  }
  try{
    let state=await read()
    if(cmd==='read')return state
    if(!Number.isFinite(expected)||Math.abs(state.length-expected)>.5)return {error:'changed'}
    if(cmd==='seek'&&sec>state.length)return {error:'outside'}
    let body=cmd==='seek'?{time:sec,paused:false}:{paused:cmd==='pause'}
    await call('POST',body)
    for(let i=0;i<4;i++){
      if(i)await new Promise(r=>setTimeout(r,220))
      state=await read()
      if(Math.abs(state.length-expected)>.5)return {error:'changed'}
      if(state.paused===body.paused&&(cmd!=='seek'||Math.abs(state.time-sec)<3))return state
    }
    return {error:'unverified'}
  }catch{return {error:'offline'}}
}
module.exports={settings,measure,moved,control}

