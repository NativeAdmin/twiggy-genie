import { redact } from './questions.js'
import { stream } from '../events.js'
import { memory, changeMemory } from './memory.js'
import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { createHash, randomUUID } from 'node:crypto'
import { CompactEncrypt, compactDecrypt } from 'jose'
import type { PrismaClient } from '../generated/client.js'
import { ApiError, sessions } from '../auth/identity.js'
import { gemini, type Planner } from './provider.js'
import { run, stateSchema } from './turn.js'

const id=z.string().regex(/^[\w-]{1,100}$/)
const body=z.strictObject({
  conversationId:id.optional(), requestId:z.uuid(), previewRequestId:z.uuid().optional(),
  message:z.string().trim().min(1).max(1200).refine(s=>
    !/password|bearer\s|AIza[\w-]{20}|eyJ[\w-]+\.[\w-]+\.|[\w-]{43,}/i.test(s)),
})
const missing=()=>new ApiError(404,'conversation_not_found')
const digest=(...parts:string[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export function agentRoutes(db:PrismaClient,key:Uint8Array,now:()=>Date,planner:Planner=gemini(process.env)){
  const router=Router()
  const auth=sessions(db,key)
  router.use(async(req,res,next)=>{
    const started=performance.now()
    const user=await auth.resolve(req.headers.authorization)
    res.locals.authMs=Math.round(performance.now()-started)
    res.locals.uid=user.id
    next()
  })
  router.use(rateLimit({windowMs:60000,limit:24,keyGenerator:(_req,res)=>String(res.locals.uid),
    handler:(_req,_res,next)=>next(new ApiError(429,'rate_limited'))}))
  router.get('/memory',async(_req,res)=>{const info=await memory(db,String(res.locals.uid))
    res.json({...info,meals:info.meals.slice(0,5)})})
  router.patch('/memory',async(req,res)=>{
    const {enabled}=z.strictObject({enabled:z.boolean()}).parse(req.body)
    await changeMemory(db,String(res.locals.uid),enabled,now())
    res.json({enabled})
  })
  router.delete('/memory',async(_req,res)=>{
    await changeMemory(db,String(res.locals.uid),false,now())
    res.status(204).end()
  })
  const select={id:true,createdAt:true,updatedAt:true}
  router.post('/conversations',async(req,res)=>{
    z.strictObject({}).parse(req.body??{})
    res.status(201).json(await db.conversation.create({data:{userId:String(res.locals.uid)},select}))
  })
  router.get('/conversations',async(_req,res)=>{
    const rows=await db.conversation.findMany({where:{userId:String(res.locals.uid)},
      select:{...select,messages:{where:{role:'USER'},select:{content:true},orderBy:{sequence:'asc'},take:1}},
      orderBy:[{updatedAt:'desc'},{id:'desc'}],take:50})
    res.json({conversations:rows.map(({messages,...thread})=>({...thread,
      title:redact(messages[0]?.content??'').slice(0,50)}))})
  })
  router.get('/conversations/:id/messages',async(req,res)=>{
    const conversation=await db.conversation.findFirst({where:{id:id.parse(req.params.id),userId:String(res.locals.uid)},
      select:{messages:{where:{role:{in:['ASSISTANT','USER']}},orderBy:{sequence:'desc'},take:100,
        select:{role:true,content:true,sequence:true,createdAt:true}}}})
    if(!conversation)throw missing()
    res.json({messages:conversation.messages.reverse()})
  })
  router.post('/chat',async(req,res)=>{
    const started=performance.now()
    const {conversationId,requestId,message,previewRequestId}=body.parse(req.body)
    const userId=String(res.locals.uid)
    const cid=conversationId??digest('new',userId,requestId)
    const mid=digest('turn',userId,requestId)
    const lease=randomUUID()
    const where={id:cid,userId}
    // Reserve before I/O. Consume pending authority at admission so a crash fails closed.
    const admission=await db.$transaction(async tx=>{
      if(!conversationId)await tx.conversation.upsert({where:{id:cid},create:where,update:{}})
      // PostgreSQL holds this row lock through admission. Prisma qualifies the table
      // using the adapter schema even when the connection's search_path excludes it.
      const locked=await tx.conversation.updateMany({where,data:{updatedAt:now()}})
      if(locked.count!==1)throw missing()
      const row=await tx.conversation.findFirstOrThrow({where})
      const state=stateSchema.parse(row.constraints??{})
      if(state.busyUntil && state.busyUntil>Date.now())throw new ApiError(409,'turn_in_progress')
      const recent=await tx.message.findMany({where:{conversationId:cid},orderBy:{sequence:'desc'},take:16,select:{role:true,content:true,sequence:true}})
      const latest=recent[0]
      // A second tab must never authorize a different preview with an old button.
      if(previewRequestId){
        const before=await tx.message.findFirst({where:{conversationId:cid,role:'USER'},orderBy:{sequence:'desc'},select:{id:true}})
        if(!row.pendingConfirmationId || before?.id!==digest('turn',userId,previewRequestId))
          throw new ApiError(409,'stale_preview')
      }
      const sequence=(latest?.sequence??0)+1
      const created=await tx.message.createMany({data:[{id:mid,conversationId:cid,role:'USER',content:message,sequence}],
        skipDuplicates:true})
      if(!created.count)throw new ApiError(409,'duplicate_request')
      await tx.conversation.update({where,data:{pendingConfirmationId:null,
        constraints:{...state,lease,busyUntil:Date.now()+240000}}})
      return {recent,state,sealed:row.pendingConfirmationId}
    })
    const {recent,state,sealed}=admission
    const sequence=(recent[0]?.sequence??0)+1
    const emit=req.get('Accept')==='text/event-stream'?stream(res):undefined
    const wrapping=createHash('sha256').update(key).update(digest('genie-v1',userId,cid)).digest()
    const previous=sealed ? await compactDecrypt(sealed,wrapping).then(r=>Buffer.from(r.plaintext).toString())
      .catch(()=>undefined) : undefined
    const history=recent.reverse().flatMap(m=>{
      if(m.role==='USER')return ['User '+redact(m.content)]
      // Suppress address-bearing checkout summaries and arbitrary private identifiers.
      if(m.role==='ASSISTANT' && !/confirm|approval|address|₹.*min.*reply/i.test(m.content))
        return ['Genie '+redact(m.content)]
      return []
    })
    const contextMs=Math.round(performance.now()-started)
    const port=req.socket.localPort
    const endpoint=new URL('http://127.0.0.1:'+port+'/mcp')
    const result=await run({message,state,previous,history,
      latestOrder:async()=> (await db.order.findFirst({where:{userId},orderBy:[{createdAt:'desc'},{id:'desc'}],select:{id:true}}))?.id,
      endpoint,token:req.headers.authorization!.slice(7),planner,now,recall:()=>memory(db,userId),emit})
    const capability=result.secret ? await new CompactEncrypt(Buffer.from(result.secret))
      .setProtectedHeader({alg:'dir',enc:'A256GCM'}).encrypt(wrapping) : null
    await db.$transaction(async tx=>{
      const saved=await tx.conversation.updateMany({where:{...where,constraints:{path:['lease'],equals:lease}},
        data:{constraints:JSON.parse(JSON.stringify(result.state)),pendingConfirmationId:capability}})
      if(!saved.count)throw new ApiError(409,'turn_superseded')
      await tx.message.create({data:{conversationId:cid,role:'ASSISTANT',content:result.reply.message,sequence:sequence+1}})
    })
    Object.assign(result.reply.metrics.timing,{authMs:res.locals.authMs,contextMs})
    const final={conversationId:cid,requestId,...result.reply}
    if(emit){
      if(final.preview)emit('preview',final.preview)
      emit('final',final)
      res.end()
    }else res.json(final)
  })
  return router
}
