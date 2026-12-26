import {expect,it,vi} from 'vitest'
import {randomBytes} from 'node:crypto'
import type {Request,Response} from 'express'
import request from 'supertest'
import {createApp,railwayIngress} from '../apps/server/src/app.js'
import {productionTarget,settings} from '../apps/server/src/config.js'
import {startSimulator} from '../apps/server/src/commerce/orders.js'
import type {Context} from '../apps/server/src/commerce/core.js'

const host='ep-example-fake.region.aws.neon.tech'
const env={
  NODE_ENV:'production',PORT:'45123',MCP_HOSTS:'api.example.org,127.0.0.1',
  CORS_ORIGINS:'https://web.example.org',PROD_DATABASE_HOST:host,PROD_DATABASE_NAME:'twiggy_prod',
  GEMINI_API_KEY:randomBytes(8).toString('hex'),
  DATABASE_URL:['postgresql:', '//twiggy_runtime:example@',host,'/twiggy_prod?sslmode=require'].join(''),
}
it('uses Railway port, direct TLS and the bounded pool',()=>{
  expect(settings(env).PORT).toBe(45123)
  expect(productionTarget(env.DATABASE_URL,env)).toMatchObject({ssl:{rejectUnauthorized:true},max:5})
})
it('rejects invalid hosted configuration before connecting',()=>{
  for(const change of [
    {PORT:''},{GEMINI_API_KEY:''},{MCP_HOSTS:'api.example.org'},{MCP_HOSTS:'127.0.0.1'},
    {CORS_ORIGINS:'http://web.example.org'},{CORS_ORIGINS:'https://web.example.org/'},
    {CORS_ORIGINS:'https://web.example.org,https://other.example.org'},
    {DEV_DATABASE_HOST:host},{PROD_DATABASE_HOST:'other'},{PROD_DATABASE_NAME:'twiggy_dev'},
    {NODE_ENV:'development',RAILWAY_ENVIRONMENT_ID:'test'},
    {DATABASE_URL:env.DATABASE_URL.replace('require','disable')},
    {DATABASE_URL:env.DATABASE_URL.replace('twiggy_runtime','owner')},
    {DATABASE_URL:env.DATABASE_URL.replace('fake.','fake-pooler.'),PROD_DATABASE_HOST:host.replace('fake.','fake-pooler.')},
  ])expect(()=>settings({...env,...change})).toThrow()
})
it('discards forwarded chains and requires a single edge IP and HTTPS',()=>{
  for(const [ip,proto,ok] of [['192.0.2.5','https',true],['2001:db8::1','https',true],
    ['192.0.2.5,10.0.0.1','https',false],['','https',false],['192.0.2.5','http',false]] as const){
    const headers:Record<string,string>={'x-real-ip':ip,'x-forwarded-proto':proto,'x-forwarded-for':'10.0.0.1'}
    const req={socket:{remoteAddress:'10.1.1.1'},headers,get:(k:string)=>headers[k]} as unknown as Request
    const next=vi.fn()
    railwayIngress(req,{status:()=>({end:()=>{}})} as unknown as Response,next)
    expect(next).toHaveBeenCalledTimes(ok?1:0)
    expect(headers['x-forwarded-for']).toBe(ok?ip:undefined)
  }
})
it('lets the database sleep between orders and stops scheduled work',async()=>{
  vi.useFakeTimers()
  try{
    const order={findMany:vi.fn(async()=>[]),findFirst:vi.fn(async()=>null)}
    const simulator=startSimulator({db:{order},now:()=>new Date()} as unknown as Context,vi.fn())
    await vi.advanceTimersByTimeAsync(600000)
    expect(order.findMany).toHaveBeenCalledTimes(1)
    simulator.wake()
    await simulator.stop()
    simulator.wake()
    expect(order.findMany).toHaveBeenCalledTimes(2)
  }finally{vi.useRealTimers()}
})

it('requires the exact browser origin while preserving native clients',async()=>{
  const app=createApp(settings(env),async()=>true,vi.fn())
  await request(app).get('/api/probe').set('Origin','https://web.example.org.evil.invalid').expect(403)
  await request(app).get('/api/probe').set('Origin','https://web.example.org')
    .expect('Access-Control-Allow-Origin','https://web.example.org').expect(404)
  await request(app).get('/api/probe').expect(404)
})
