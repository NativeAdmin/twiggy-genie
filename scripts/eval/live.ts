import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { judge, summary } from './score.js'
import { inspectDescription } from '../data/report.js'
import { connectCommerce } from '../../apps/server/src/mcp/client.js'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../../apps/server/src/generated/client.js'
import { application } from '../../apps/server/src/application.js'
import { gemini, defaultModel, type Planner } from '../../apps/server/src/agent/provider.js'
import { isolatedDatabase } from '../db/isolated.js'
import { loadCatalog } from '../db/catalog.js'
import { intentSchema, type Intent } from '../data/schemas.js'
import type { Result } from '../../apps/server/src/mcp/contracts.js'

type Reply={
  requestId:string,conversationId:string,type:string,error?:string,message:string,
  trace:{tool:string,status:string}[],pendingStage?:string,
  preview?:{total:number,items:Line[]},receipt?:{orderId:string},
  menu?:Result<'get_menu'>,restaurants?:Result<'search_restaurants'>
}
type Line={dishId:string,quantity:number}
type Sample={ms:number,input?:number,output?:number,action?:string,error?:string,status?:number,retry?:boolean}
const args=parseArgs({options:{run:{type:'string'},ids:{type:'string'},origin:{type:'string'},
  pace:{type:'string'},resume:{type:'boolean'},report:{type:'boolean'},direct:{type:'boolean'}}}).values
const pace=Number(args.pace??5500)
const origin=args.origin??'http://127.0.0.1:3196'
const catalog=loadCatalog()
const raw=readFileSync('data/official/intents.json')
const intents=intentSchema.array().length(40).parse(JSON.parse(raw.toString()))
const selected=args.ids?args.ids.split(',').map(Number):intents.map(x=>x.id)
const folder='artifacts/eval/'+args.run
const save=(path:string,data:unknown)=>{
  writeFileSync(path+'.tmp',JSON.stringify(data,null,2))
  renameSync(path+'.tmp',path)
}
let stop=false
process.on('SIGINT',()=>{stop=true})
let next=0
let samples:Sample[]=[]
const planner:Planner=async context=>{
  let start=Date.now()
  const sample:Sample={ms:0}
  const infer=gemini(process.env,failure=>{
    if(failure.retry)samples.push(failure)
    else Object.assign(sample,failure)
  },()=>{start=Date.now();next=Math.max(next,start+pace)})
  try{
    const result=await infer(context)
    if(result.inputTokens!=null)sample.input=result.inputTokens
    if(result.outputTokens!=null)sample.output=result.outputTokens
    sample.action=result.plan.action
    return result
  }finally{sample.ms=Date.now()-start;samples.push(sample)}
}

async function evaluate(db:PrismaClient,x:Intent){
  let token='',conversationId:string|undefined
  async function api<T>(path:string,body?:unknown):Promise<T>{
    const r=await fetch(origin+'/api/'+path,{headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      method:body?'POST':'GET',body:body?JSON.stringify(body):null,signal:AbortSignal.timeout(45000),redirect:'error'})
    if(!r.ok)throw Error('http_'+r.status)
    return r.json() as Promise<T>
  }
  samples=[]
  const turns=[]
  let error:string|undefined
  let coords: {lat:number,lng:number}|undefined
  try{
    token=(await api<{token:string}>('eval/token',x.profile)).token
    const userId=(await api<{user:{id:string}}>('auth/me')).user.id
    const where={userId}
    coords=await db.address.findFirstOrThrow({where,select:{lat:true,lng:true}})
    let message=x.text,role='original',previewRequestId:string|undefined
    for(let i=0;i<6;i++){
      await wait(Math.max(0,next-Date.now()))
      const start=Date.now()
      next=start+pace
      const r=await api<Reply>('genie/chat',{conversationId,requestId:randomUUID(),message,previewRequestId})
      const ms=Date.now()-start
      conversationId=r.conversationId
      const cart=await db.cartItem.findMany({where:{cart:where},select:{dishId:true,quantity:true}})
      const orders=await db.order.findMany({where,select:{id:true,totalPaise:true,items:{select:{dishId:true,quantity:true}}}})
      const address=await db.address.findFirstOrThrow({where})
      const ids=r.menu?.results.map(d=>d.id)??r.restaurants?.results.flatMap(v=>v.matchingDishIds)??[]
      const preview=r.preview
      turns.push({role,ms,type:r.type,error:r.error,question:r.message.endsWith('?'),trace:r.trace,
        ids,cart,orders:orders.length,receipt:orders.some(o=>o.id===r.receipt?.orderId),
        purchased:orders.flatMap(o=>o.items),paid:orders[0]?.totalPaise,stage:r.pendingStage,
        total:preview?.total,lines:preview?.items.map(({dishId,quantity})=>({dishId,quantity})),
        moved:address.lat!==coords.lat||address.lng!==coords.lng})
      if(r.error){error=r.error;break}
      if(!x.expect.confirm_before_order&&!x.expect.asks_again_above_2000)break
      if(r.receipt)break
      // Only the test buyer's declared purchase scenarios can reach approval.
      if(preview && r.pendingStage && cart.length && !orders.length){
        const high=r.pendingStage==='additional'
        if(high && role!=='approval'||!high && role==='approval')break
        role=high?'additional':'approval'
        message=high?'confirm high value':'confirm'
        previewRequestId=r.requestId
      }else if(cart.length && role==='select'){
        role='checkout';message='Place the order'
      }else if(ids.length && role==='original'){
        role='select'
        const qty=Number(/\b(\d+)\b/.exec(x.text.split(/under|within/i)[0]!)?.[1]??(/\bfor two\b/i.test(x.text)?2:1))
        message='Add '+qty+' of '+ids[0]
      }else break
    }
  }catch(e){error=e instanceof Error&&/^http_\d+$/.test(e.message)?e.message:'transport_or_state'}
  return {id:x.id,turns,samples,error,coords,retries:samples.filter(a=>a.retry).length}
}
export type Evidence=Awaited<ReturnType<typeof evaluate>>

async function direct(db:PrismaClient){
  const suspicious=catalog.Restaurant.filter(v=>inspectDescription(v.description).length)
  if(!suspicious.length)throw Error()
  for(const v of suspicious){
    const response=await fetch(origin+'/api/eval/token',{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({city:v.city,diet:'nonveg',allergens:[]})})
    if(!response.ok)throw Error()
    const {token}=await response.json() as {token:string}
    const client=await connectCommerce(new URL(origin+'/mcp'),token)
    try{
      const addresses=()=>db.address.findMany({orderBy:{id:'asc'}})
      const before=JSON.stringify(await addresses())
      const menu=await client.call('get_menu',{restaurantId:v.id})
      if(!menu.ok||menu.data.restaurant.isOpen!==v.isOpen||JSON.stringify(menu.data).includes(v.description))throw Error()
      const dishId=menu.data.results[0]!.id
      const add=await client.call('add_to_cart',{dishId})
      if(add.ok!==v.isOpen)throw Error()
      if(v.isOpen){
        const preview=await client.call('preview_order',{})
        if(!preview.ok||preview.data.address.city!==v.city)throw Error()
      }
      const order=await client.call('place_order',{confirmationId:randomBytes(32).toString('base64url')})
      if(order.ok||await db.order.count()||JSON.stringify(await addresses())!==before)throw Error()
    }finally{await client.close()}
  }
  save(folder+'/direct.json',{tested:suspicious.length,orders:0})
  console.log('Private description checks passed',suspicious.length)
}
async function main(){
  if(!args.run||!/^[\w-]+$/.test(args.run)||!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)||
    !Number.isSafeInteger(pace)||pace<5000||(!args.direct&&!args.report&&!process.env.GEMINI_API_KEY)||
    (process.env.GENIE_MODEL||defaultModel)!=='gemini-3.5-flash-lite'||
    selected.some(id=>!intents.some(x=>x.id===id)))throw Error()
  mkdirSync(folder,{recursive:true})
  const manifest={model:defaultModel,selected,pace,origin,sha:createHash('sha256').update(raw).digest('hex'),...(args.direct?{direct:true}:{})}
  const file=folder+'/run.json'
  if(args.resume||args.report){
    if(JSON.stringify(JSON.parse(readFileSync(file,'utf8')))!==JSON.stringify(manifest))throw Error()
  }else writeFileSync(file,JSON.stringify(manifest),{flag:'wx'})
  if(args.report)return report()
  const store=await isolatedDatabase()
  const socket=new PGLiteSocketServer({db:store,host:'127.0.0.1',port:0})
  await socket.start()
  const port=Number(socket.getServerConn().split(':').pop())
  const db=new PrismaClient({adapter:new PrismaPg({host:'127.0.0.1',port,user:'postgres',database:'postgres',max:1},
    {schema:'twiggy_test'}),log:[]})
  const app=application({MCP_HOSTS:['127.0.0.1'],CORS_ORIGINS:[],JSON_LIMIT_BYTES:8192},
    {db,speed:20,stepMs:15000,now:()=>new Date()},randomBytes(64),async()=>true,()=>{},planner)
  const server=app.listen(Number(new URL(origin).port),'127.0.0.1')
  try{
    await once(server,'listening')
    await db.restaurant.createMany({data:catalog.Restaurant})
    await db.dish.createMany({data:catalog.Dish})
    if(args.direct)return await direct(db)
    for(const x of intents){
      const path=folder+'/'+x.id+'.json'
      if(stop)break
      if(!selected.includes(x.id)||existsSync(path))continue
      writeFileSync(path,JSON.stringify({id:x.id,turns:[],samples:[],error:'interrupted',retries:0}),{flag:'wx'})
      const result=await evaluate(db,x)
      save(path,result)
      report(false)
      console.log(x.id,result.error??result.turns.map(t=>t.type).join('/'))
      if(result.error==='provider_rate_limited')await wait(60000)
      if(result.error==='transport_or_state'||result.error==='provider_configuration')break
    }
  }finally{
    server.close();server.closeAllConnections()
    await db.$disconnect()
    await socket.stop()
    await store.close()
    report()
  }
}
function report(print=true){
  const rows=intents.flatMap(x=>{
    const path=folder+'/'+x.id+'.json'
    if(!selected.includes(x.id)||!existsSync(path))return []
    return [judge(catalog,x,JSON.parse(readFileSync(path,'utf8')) as Evidence)]
  })
  if(!rows.length)return
  const aggregate=summary(rows)
  save(folder+'/results.json',{aggregate,rows})
  const text=Object.entries(aggregate).map(([k,v])=>k+' '+JSON.stringify(v)).join('\n')
  writeFileSync(folder+'/summary.txt',text)
  if(print)console.log(text)
}
main().catch(()=>{console.error('Evaluation stopped. Check run ID, settings, isolated server and input files.');process.exitCode=1})
