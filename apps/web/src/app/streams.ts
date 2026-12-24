import {Problem,type Order,type Turn} from './api'

async function events(path:string,options:RequestInit,receive:(event:string,data:string)=>void){
  const r=await fetch('/api/'+path,{...options,cache:'no-store',headers:{Accept:'text/event-stream',...options.headers}})
  if(r.status===401){location.replace('/login?expired=1');throw new Problem('unauthorized')}
  if(!r.ok)throw new Problem((await r.json()).error??'connection_lost')
  if(!r.body||!r.headers.get('content-type')?.includes('text/event-stream'))throw new Problem('connection_lost')
  const reader=r.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer=''
  try{
    for(;;){
      const chunk=await reader.read()
      if(chunk.done)break
      buffer+=chunk.value
      const parts=buffer.split('\n\n')
      buffer=parts.pop()!
      for(const frame of parts){
        const event=/^event: (.+)$/m.exec(frame)?.[1],data=/^data: (.+)$/m.exec(frame)?.[1]
        if(event&&data)receive(event,data)
      }
    }
  }finally{await reader.cancel().catch(()=>{})}
}

export async function chat(body:object,progress:(text:string)=>void,cart:(value:NonNullable<Turn['cart']>)=>void){
  let final:Turn|undefined
  try{
    await events('genie/chat',{method:'POST',signal:AbortSignal.timeout(70000),
      headers:{'Content-Type':'application/json','X-Twiggy':'web'},body:JSON.stringify(body)},(event,json)=>{
      const data=JSON.parse(json)
      if(event==='final')final=data
      else if(event==='cart')cart(data)
      else if(event==='progress')progress(data.message)
      else if(event==='preview')progress('Reviewing your order total of ₹'+data.total)
      else if(event.startsWith('tool-'))progress(data.tool.replaceAll('_',' ')+
        (event==='tool-start'?'…':' · '+data.status+' · '+data.ms+' ms'))
    })
  }catch(e){if(e instanceof Problem)throw e}
  if(!final)throw new Problem('outcome_unknown')
  return final
}

export function watch(id:string,after:number,update:(e:Order['events'][number])=>void,offline:()=>void){
  const controller=new AbortController()
  let cursor=after,ended=false,failures=0,timer:ReturnType<typeof setTimeout>
  async function connect(){
    try{
      await events('orders/'+encodeURIComponent(id)+'/events',{headers:{'Last-Event-ID':String(cursor)},
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(52000)])},(event,json)=>{
        if(event!=='status')return
        const e=JSON.parse(json)
        if(e.sequence<=cursor)return
        if(e.sequence!==cursor+1)throw new Error()
        cursor=e.sequence
        ended=['CANCELLED','DELIVERED'].includes(e.status)
        update(e)
      })
      failures=0
    }catch{
      if(controller.signal.aborted)return
      if(++failures>=4){offline();return}
    }
    if(!ended&&!controller.signal.aborted)timer=setTimeout(connect,1000*2**failures)
  }
  void connect()
  return ()=>{clearTimeout(timer);controller.abort()}
}
