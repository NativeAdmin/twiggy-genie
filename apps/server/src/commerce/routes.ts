import { setTimeout as pause } from 'node:timers/promises'
import { stream } from '../events.js'
import { z } from 'zod'
import { ApiError } from '../auth/identity.js'
import { Router, type Request, type RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import { sessions, type Identity } from '../auth/identity.js'
import { details, getMenu, searchRestaurants } from './catalog.js'
import { mutateCart, placeOrder, previewOrder, viewCart, tightenLimits, resetLimits } from './cart.js'
import { cancelOrder, history, trackOrder } from './orders.js'
import type { Context } from './core.js'
import * as schema from './input.js'

export function commerceRoutes(ctx: Context, key: Uint8Array) {
  const auth = sessions(ctx.db, key)
  const route = (handler: (user: Identity, req: Request) => Promise<unknown>, status = 200): RequestHandler =>
    async (req, res) => {
      const user = await auth.resolve(req.headers.authorization)
      res.status(status).json(await handler(user, req))
    }
  const api = Router()
  api.get('/restaurants', route((user,req) => searchRestaurants(ctx,user,schema.filters.parse(req.query))))
  api.get('/restaurants/:id', route((_user,req) => details(ctx,schema.restaurantId.parse(req.params.id))))
  api.get('/restaurants/:id/menu', route((user,req) =>
    getMenu(ctx,user,schema.restaurantId.parse(req.params.id),schema.filters.parse(req.query))))
  api.get('/cart', route(user => viewCart(ctx,user)))
  api.patch('/cart/constraints', route((user,req) => tightenLimits(ctx,user,schema.tighten.parse(req.body))))
  api.post('/cart/constraints/reset', rateLimit({
    windowMs:60000, limit:5, legacyHeaders:false, standardHeaders:'draft-7',
    handler:(_req,res) => { res.status(429).json({error:'rate_limited',requestId:res.locals.requestId}) },
  }), route((user,req) => {
    const {version,password} = schema.reset.parse(req.body)
    return resetLimits(ctx,user,version,password)
  }))
  api.patch('/cart', route((user,req) => mutateCart(ctx,user,{kind:'address', ...schema.select.parse(req.body)})))
  api.post('/cart/items', route((user,req) => mutateCart(ctx,user,{kind:'add', ...schema.add.parse(req.body)})))
  api.patch('/cart/items/:id', route((user,req) => mutateCart(ctx,user,{
    kind:'set', dishId:schema.dishId.parse(req.params.id), ...schema.update.parse(req.body),
  })))
  api.delete('/cart/items/:id', route((user,req) =>
    mutateCart(ctx,user,{kind:'remove', dishId:schema.dishId.parse(req.params.id)})))
  api.delete('/cart', route(user => mutateCart(ctx,user,{kind:'clear'})))
  api.post('/orders/preview', route((user,req) => {
    const input = schema.preview.parse(req.body ?? {})
    return previewOrder(ctx,user,input)
  }))
  api.post('/orders', async (req,res) => {
    const user = await auth.resolve(req.headers.authorization)
    const result = await placeOrder(ctx,user,schema.place.parse(req.body).confirmationId)
    res.status('code' in result ? 202 : 201).json(result)
  })
  api.get('/orders', route((user,req) => {
    const {limit,offset} = schema.pagination.parse(req.query)
    return history(ctx,user,limit,offset)
  }))
  api.get('/orders/:id/events',async(req,res)=>{
    const id=schema.id.parse(req.params.id)
    let cursor=z.coerce.number().int().nonnegative().parse(req.get('Last-Event-ID')??0)
    const user=await auth.resolve(req.headers.authorization)
    if(!await ctx.db.order.findFirst({where:{id,userId:user.id},select:{id:true}}))
      throw new ApiError(404,'order_not_found')
    // A subscription can reach the new replica before the old one has drained.
    ctx.wakeOrders?.()
    const closed=new AbortController()
    res.once('close',()=>closed.abort())
    const send=stream(res)
    const until=Date.now()+40000
    while(!res.destroyed && Date.now()<until){
      const events=await ctx.db.orderStatusEvent.findMany({
        where:{orderId:id,order:{userId:user.id,user:{sessionRevision:user.sessionRevision}}},orderBy:{sequence:'asc'},
        select:{sequence:true,status:true,createdAt:true},
      })
      // Check expiry and revocation before releasing a new batch on an open socket.
      if(events.some(e=>e.sequence>cursor))await auth.resolve(req.headers.authorization)
      for(const e of events)if(e.sequence>cursor){
        cursor=e.sequence
        send('status',{sequence:cursor,status:e.status,at:e.createdAt},cursor)
      }
      if(['DELIVERED','CANCELLED'].includes(events.at(-1)?.status??''))break
      if(!events.length || cursor>events.at(-1)!.sequence)break
      if(!res.destroyed)res.write(': connected\n\n')
      await pause(2500,undefined,{signal:closed.signal}).catch(()=>{})
    }
    res.end()
  })
  api.get('/orders/:id', route((user,req) => trackOrder(ctx,user,schema.id.parse(req.params.id))))
  api.post('/orders/:id/cancel', route((user,req) => {
    schema.empty.parse(req.body ?? {})
    return cancelOrder(ctx,user,schema.id.parse(req.params.id))
  }))
  return api
}
