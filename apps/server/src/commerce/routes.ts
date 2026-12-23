import { Router, type Request, type RequestHandler } from 'express'
import { sessions, type Identity } from '../auth/identity.js'
import { details, getMenu, searchRestaurants } from './catalog.js'
import { mutateCart, placeOrder, previewOrder, viewCart } from './cart.js'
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
    return previewOrder(ctx,user,input.addressId,input.budget)
  }))
  api.post('/orders', route((user,req) => placeOrder(ctx,user,schema.place.parse(req.body).confirmationId), 201))
  api.get('/orders', route((user,req) => {
    const {limit,offset} = schema.pagination.parse(req.query)
    return history(ctx,user,limit,offset)
  }))
  api.get('/orders/:id', route((user,req) => trackOrder(ctx,user,schema.id.parse(req.params.id))))
  api.post('/orders/:id/cancel', route((user,req) => {
    schema.empty.parse(req.body ?? {})
    return cancelOrder(ctx,user,schema.id.parse(req.params.id))
  }))
  return api
}
