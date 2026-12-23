import { createHash, randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Cart, Dish, Prisma } from '../generated/client.js'
import { owner, ApiError, type Identity } from '../auth/identity.js'
import { atomic, compatible, destination, etaMinutes, inr, policy, type Context, type Tx } from './core.js'
import { restaurantInfo } from './catalog.js'
import { readOrder } from './orders.js'
import { storedCart } from './input.js'

const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const graph = { items: { orderBy: { dishId: 'asc' }, include: {
  dish: { include: { restaurant: true } },
} } } as const
type Basket = Prisma.CartGetPayload<{ include: typeof graph }>
type Change =
  | { kind: 'add', dishId: string, quantity: number, restaurantId?: string | undefined }
  | { kind: 'set', dishId: string, quantity: number }
  | { kind: 'remove', dishId: string }
  | { kind: 'clear' }
  | { kind: 'address', addressId: string }

function selected(cart: Cart) {
  return storedCart.parse(cart.constraints ?? {}).addressId
}
function load(tx: Tx, user: Identity) {
  return tx.cart.upsert({ where: owner(user), create: owner(user), update: {}, include: graph })
}
async function invalidate(tx: Tx, cart: Cart, now: Date) {
  await tx.orderConfirmation.updateMany({
    where: { userId: cart.userId, cartId: cart.id, consumedAt: null, invalidatedAt: null },
    data: { invalidatedAt: now },
  })
}
async function bump(tx: Tx, cart: Cart, now: Date, addressId?: string) {
  await invalidate(tx,cart,now)
  await tx.cart.update({
    where: { id: cart.id, userId: cart.userId, version: cart.version },
    data: { version: { increment: 1 }, ...(addressId && { constraints: { addressId } }) },
  })
}
function checkQuantity(q: number) {
  if (!Number.isInteger(q) || q < 1 || q > 99) throw new ApiError(400, 'invalid_quantity')
}
function line(dish: Dish, quantity: number) {
  checkQuantity(quantity)
  return { dishId: dish.id, restaurantId: dish.restaurantId, name: dish.name, quantity,
    unitPricePaise: dish.pricePaise, subtotalPaise: dish.pricePaise * quantity }
}

async function summary(tx: Tx, ctx: Context, user: Identity, cart: Basket, addressId?: string) {
  // Keep a cart editable after deleting a selection. Never silently switch destinations.
  const address = await destination(tx,user,addressId ?? selected(cart), addressId === undefined)
  const restaurant = cart.items[0]?.dish.restaurant
  const items = cart.items.map(i => line(i.dish,i.quantity))
  const total = items.reduce((sum,i) => sum + i.subtotalPaise, 0)
  if (!Number.isSafeInteger(total) || total > 2147483647) throw new ApiError(409, 'amount_out_of_range')
  const eta = restaurant && address && restaurant.city === address.city
    ? etaMinutes(restaurant,address,Math.max(...cart.items.map(i => i.dish.prepMinutes)),ctx.speed) : null
  return {
    address, restaurant, items, total, eta,
    view: { version: cart.version, address, restaurant: restaurant ? restaurantInfo(restaurant) : null,
      items: items.map(({unitPricePaise,subtotalPaise,...rest}) => ({
        ...rest, unitPrice: inr(unitPricePaise), subtotal: inr(subtotalPaise),
      })), total: inr(total), deliveryFee: 0, etaMinutes: eta },
  }
}

function safeItems(cart: Basket, p: Awaited<ReturnType<typeof policy>>) {
  for (const { dish } of cart.items) {
    if (dish.restaurantId !== cart.items[0]?.dish.restaurantId) throw new ApiError(409,'mixed_restaurants')
    if (!dish.restaurant.isOpen) throw new ApiError(409,'restaurant_closed')
    if (!compatible(p,dish)) throw new ApiError(409,'diet_or_allergen_conflict')
  }
}

export function viewCart(ctx: Context, user: Identity) {
  return atomic(ctx, async tx => (await summary(tx,ctx,user,await load(tx,user))).view)
}

export function mutateCart(ctx: Context, user: Identity, change: Change) {
  return atomic(ctx, async tx => {
    const cart = await load(tx,user)
    const cartId = cart.id
    let addressId: string | undefined
    if (change.kind === 'clear') {
      await tx.cartItem.deleteMany({ where: { cartId } })
    } else if (change.kind === 'address') {
      await destination(tx,user,change.addressId)
      addressId = change.addressId
    } else {
      const dishId = change.dishId
      const existing = cart.items.find(i => i.dishId === dishId)
      const where = { cartId_dishId: { cartId, dishId } }
      if (change.kind !== 'add' && !existing) throw new ApiError(404,'item_not_found')
      if (change.kind === 'remove') {
        await tx.cartItem.delete({ where })
      } else {
        checkQuantity(change.quantity)
        if (change.kind === 'add') {
          const dish = await tx.dish.findUnique({ where: { id: dishId } })
          if (!dish || (change.restaurantId && change.restaurantId !== dish.restaurantId))
            throw new ApiError(404,'dish_not_found')
        }
        const quantity = change.quantity + (change.kind === 'add' ? existing?.quantity ?? 0 : 0)
        checkQuantity(quantity)
        await tx.cartItem.upsert({ where, create: { cartId, dishId, quantity }, update: { quantity } })
      }
    }
    await bump(tx,cart,ctx.now(),addressId)
    const updated = await load(tx,user)
    if (change.kind === 'add' || change.kind === 'set') safeItems(updated,await policy(tx,user))
    return (await summary(tx,ctx,user,updated)).view
  })
}

async function checkout(tx: Tx, ctx: Context, user: Identity, cart: Basket, addressId?: string) {
  if (!cart.items.length) throw new ApiError(409,'empty_cart')
  const p = await policy(tx,user)
  safeItems(cart,p)
  const result = await summary(tx,ctx,user,cart,addressId)
  if (!result.address) throw new ApiError(409,'delivery_address_required')
  if (!result.restaurant || result.eta === null) throw new ApiError(409,'outside_delivery_city')
  return { ...result, address: result.address, restaurant: result.restaurant, eta: result.eta, policyRevision: p.policyRevision }
}

export function previewOrder(ctx: Context, user: Identity, addressId?: string, budgetPaise?: number) {
  return atomic(ctx, async tx => {
    const cart = await load(tx,user)
    const order = await checkout(tx,ctx,user,cart,addressId)
    if (budgetPaise !== undefined && order.total > budgetPaise) throw new ApiError(409,'budget_exceeded')
    const confirmationId = randomBytes(32).toString('base64url')
    const now = ctx.now()
    const expiresAt = new Date(now.getTime() + 300000)
    await invalidate(tx,cart,now)
    await tx.orderConfirmation.create({ data: {
      ...owner(user), cartId: cart.id, cartVersion: cart.version, channel: 'WEB',
      digest: digest(confirmationId), addressId: order.address.id, addressRevision: order.address.revision,
      destination: order.address, items: order.items, policyRevision: order.policyRevision,
      totalPaise: order.total, createdAt: now, expiresAt,
      constraints: { budgetPaise: budgetPaise ?? null, eta: order.eta },
    } })
    return { ...order.view, confirmationId, expiresAt, additionalConfirmationRequired: order.total > 200000 }
  })
}

export function placeOrder(ctx: Context, user: Identity, confirmationId: string) {
  return atomic(ctx, async tx => {
    const invalid = new ApiError(409, 'invalid_confirmation')
    const where = { ...owner(user), digest: digest(confirmationId), channel: 'WEB' as const,
      invalidatedAt: null, consumedAt: null }
    const conf = await tx.orderConfirmation.findFirst({ where })
    if (!conf || conf.expiresAt <= ctx.now()) throw invalid
    const cart = await load(tx,user)
    if (conf.cartId !== cart.id || conf.cartVersion !== cart.version) throw invalid
    const order = await checkout(tx,ctx,user,cart,conf.addressId)
    if (conf.policyRevision !== order.policyRevision || conf.addressRevision !== order.address.revision
      || conf.totalPaise !== order.total || !isDeepStrictEqual(conf.destination, order.address)
      || !isDeepStrictEqual(conf.items, order.items)) throw invalid
    if (order.total > 200000) throw new ApiError(409,'additional_confirmation_required')
    const now = ctx.now()
    const consumed = await tx.orderConfirmation.updateMany({
      where: { ...where, expiresAt: { gt: now } }, data: { consumedAt: now },
    })
    if (consumed.count !== 1) throw invalid
    const placed = await tx.order.create({ data: {
      ...owner(user), confirmationId: conf.id, cartId: cart.id, cartVersion: cart.version,
      totalPaise: order.total, destination: order.address, etaMinutes: order.eta,
      createdAt: now, nextDueAt: new Date(now.getTime()+ctx.stepMs),
      items: { create: order.items.map(i => ({
        dishId: i.dishId, dishName: i.name, restaurantName: order.restaurant.name,
        quantity: i.quantity, unitPricePaise: i.unitPricePaise, snapshot: i,
      })) },
      events: { create: { status: 'PLACED', sequence: 1, createdAt: now } },
    } })
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } })
    await bump(tx,cart,now)
    return readOrder(tx,user,placed.id)
  })
}
