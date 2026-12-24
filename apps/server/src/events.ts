import type { Response } from 'express'

export function stream(res:Response){
  res.set({'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'private, no-store, no-transform',
    'X-Accel-Buffering':'no'})
  res.flushHeaders()
  return (event:string,data:unknown,id?:number)=>{
    if(res.destroyed || res.writableEnded)return
    res.write((id==null?'':'id: '+id+'\n')+'event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n')
  }
}
