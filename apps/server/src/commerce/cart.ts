import { createHash, randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Cart, Dish, Prisma } from '../generated/client.js'
import { owner, ApiError, type Identity } from '../auth/identity.js'
import { atomic, destination, etaMinutes, inr, type Context, type Tx } from './core.js'
import { restaurantInfo } from './catalog.js'
import { readOrder, schedule } from './orders.js'
import { storedCart, type Limits } from './input.js'
import { evaluate, intersect } from './policy.js'
import bcrypt from 'bcrypt'

const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const graph = { items: { orderBy: { dishId: 'asc' }, include: {
  dish: { include: { restaurant: true } },
} } } as const
type Basket = Prisma.CartGetPayload<{ include: typeof graph }>
type Change =
  | { kind: 'add', dishId: string, quantity: number, restaurantId?: string | undefined }
  | { kind: 'set', dishId: string, quantity: number }
  | { kind: 'replace', dishId: string, replacementId: string }
  | { kind: 'remove', dishId: string }
  | { kind: 'clear' }
  | { kind: 'address', addressId: string }

function load(tx: Tx, user: Identity) {
  return tx.cart.upsert({ where: owner(user), create: owner(user), update: {}, include: graph })
}
async function invalidate(tx: Tx, cart: Cart, now: Date) {
  await tx.orderConfirmation.updateMany({
    where: { userId: cart.userId, cartId: cart.id, consumedAt: null, invalidatedAt: null },
    data: { invalidatedAt: now },
  })
}
async function bump(tx: Tx, cart: Cart, now: Date, constraints?: Limits) {
  await invalidate(tx,cart,now)
  await tx.cart.update({
    where: { id: cart.id, userId: cart.userId, version: cart.version },
    data: { version: { increment: 1 }, ...(constraints && { constraints }) },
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

async function summary(tx: Tx, ctx: Context, user: Identity, cart: Pick<Basket,'version'|'constraints'|'items'>, addressId?: string) {
  // Keep a cart editable after deleting a selection. Never silently switch destinations.
  const limits = storedCart.parse(cart.constraints ?? {})
  const profile = await tx.userProfile.findUnique({ where: owner(user) })
  const address = await destination(tx,user,addressId ?? limits.addressId, addressId === undefined)
  const restaurant = cart.items[0]?.dish.restaurant
  const items = cart.items.map(i => line(i.dish,i.quantity))
  const total = items.reduce((sum,i) => sum + i.subtotalPaise, 0)
  if (!Number.isSafeInteger(total) || total > 2147483647) throw new ApiError(409, 'amount_out_of_range')
  const eta = restaurant && address && restaurant.city === address.city
    ? etaMinutes(restaurant,address,Math.max(...cart.items.map(i => i.dish.prepMinutes)),ctx.speed) : null
  const assessment = evaluate(profile,limits,cart.items.map(i => i.dish),total,eta)
  const { violations } = assessment
  if (cart.items.some(i => i.dish.restaurantId !== restaurant?.id)) violations.push('mixed_restaurants')
  if (cart.items.some(i => !i.dish.restaurant.isOpen)) violations.push('restaurant_closed')
  const blockers = [...violations]
  if (!items.length) blockers.push('empty_cart')
  if (!address && !blockers.includes('delivery_address_required')) blockers.push('delivery_address_required')
  if (address && restaurant && eta === null) blockers.push('outside_delivery_city')
  return {
    address, restaurant, items, total, eta, violations, policyRevision: profile?.policyRevision,
    preparation:Math.max(0,...cart.items.map(i=>i.dish.prepMinutes)),
    binding: { limits, eta, diet: profile?.diet ?? null, allergens: profile?.allergens ?? [],
      preference: profile?.budgetPaise ?? null, restaurantRevision: restaurant?.updatedAt.toISOString() ?? null,
      dishRevisions: cart.items.map(i => i.dish.updatedAt.toISOString()) },
    view: { ...assessment, violations: blockers, eligible: !blockers.length, version: cart.version, address, restaurant: restaurant ? restaurantInfo(restaurant) : null,
      items: items.map(({unitPricePaise,subtotalPaise,...rest}) => ({
        ...rest, unitPrice: inr(unitPricePaise), subtotal: inr(subtotalPaise),
      })), total: inr(total), deliveryFee: 0, etaMinutes: eta },
  }
}

type Summary = Awaited<ReturnType<typeof summary>>
function enforce(order: Summary) {
  const code = order.violations[0]
  if (code) throw new ApiError(409,code,code === 'budget_exceeded'
    ? { total: inr(order.total), budget: order.view.constraints.budget! } : undefined)
}

// The only model-facing write operation for constraints is monotone tightening.
async function applyLimits(tx: Tx, ctx: Context, user: Identity, extra: Limits) {
  const cart = await load(tx,user)
  const current = storedCart.parse(cart.constraints ?? {})
  const next = intersect(current,storedCart.parse(extra))
  if (isDeepStrictEqual(current,next)) return cart
  await bump(tx,cart,ctx.now(),next)
  return load(tx,user)
}

export function tightenLimits(ctx: Context, user: Identity, limits: Limits) {
  return atomic(ctx, async tx => (await summary(tx,ctx,user,await applyLimits(tx,ctx,user,limits))).view)
}

// Owner-only REST action. Never expose credentials or this action to a tool.
export async function resetLimits(ctx: Context, user: Identity, version: number, password: string) {
  const account = await ctx.db.user.findUnique({where:{id:user.id},select:{passwordHash:true}})
  if (!account?.passwordHash || !await bcrypt.compare(password,account.passwordHash))
    throw new ApiError(403,'reauthentication_required')
  return atomic(ctx,async tx => {
    const cart = await load(tx,user)
    if (cart.version !== version) throw new ApiError(409,'concurrent_change')
    const {addressId} = storedCart.parse(cart.constraints ?? {})
    await bump(tx,cart,ctx.now(),addressId ? {addressId} : {})
    return (await summary(tx,ctx,user,await load(tx,user))).view
  })
}

export function viewCart(ctx: Context, user: Identity) {
  return atomic(ctx, async tx => {
    const cart = await tx.cart.findUnique({where:owner(user),include:graph})
    return (await summary(tx,ctx,user,cart ?? { version:0, constraints:null, items:[] })).view
  })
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
      if (change.kind === 'replace') {
        const next = await tx.dish.findUnique({ where:{id:change.replacementId} })
        if (!next) throw new ApiError(404,'dish_not_found')
        if (next.restaurantId !== existing!.dish.restaurantId) throw new ApiError(409,'mixed_restaurants')
        if (cart.items.some(i=>i.dishId===next.id)) throw new ApiError(409,'item_already_present')
        await tx.cartItem.update({where,data:{dishId:next.id}})
      } else if (change.kind === 'remove') {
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
    const limits = storedCart.parse(cart.constraints ?? {})
    await bump(tx,cart,ctx.now(),addressId ? { ...limits,addressId } : limits)
    const updated = await summary(tx,ctx,user,await load(tx,user))
    if (change.kind === 'add' || change.kind === 'set' || change.kind === 'replace') enforce(updated)
    return updated.view
  })
}

async function checkout(tx: Tx, ctx: Context, user: Identity, cart: Basket, addressId?: string) {
  if (!cart.items.length) throw new ApiError(409,'empty_cart')
  const result = await summary(tx,ctx,user,cart,addressId)
  enforce(result)
  if (!result.address) throw new ApiError(409,'delivery_address_required')
  if (!result.restaurant || result.eta === null) throw new ApiError(409,'outside_delivery_city')
  return { ...result, address: result.address, restaurant: result.restaurant, eta: result.eta,
    policyRevision: result.policyRevision! }
}

const highValue = (paise: number) => paise > 200000
export async function previewOrder(ctx: Context, user: Identity, input: Limits = {}) {
  const result = await atomic(ctx, async tx => {
    const {addressId, ...limits} = storedCart.parse(input)
    const cart = await applyLimits(tx,ctx,user,limits)
    // A rejected preview must still commit tighter limits and revoke older previews.
    let order
    try { order = await checkout(tx,ctx,user,cart,addressId) }
    catch (error) {
      if (error instanceof ApiError) return error
      throw error
    }
    const confirmationId = randomBytes(32).toString('base64url')
    const now = ctx.now()
    const expiresAt = new Date(now.getTime() + 300000)
    await invalidate(tx,cart,now)
    await tx.orderConfirmation.create({ data: {
      ...owner(user), cartId: cart.id, cartVersion: cart.version, channel: ctx.channel ?? 'WEB',
      digest: digest(confirmationId), addressId: order.address.id, addressRevision: order.address.revision,
      destination: order.address, items: order.items, policyRevision: order.policyRevision,
      totalPaise: order.total, createdAt: now, expiresAt,
      constraints: { ...order.binding, stage: 'preview' },
    } })
    return { ...order.view, confirmationId, expiresAt, additionalConfirmationRequired: highValue(order.total) }
  })
  if (result instanceof ApiError) throw result
  return result
}

export async function placeOrder(ctx: Context, user: Identity, confirmationId: string) {
  const result = await atomic(ctx, async tx => {
    const invalid = new ApiError(409, 'invalid_confirmation')
    const where = { ...owner(user), digest: digest(confirmationId), channel: ctx.channel ?? 'WEB' as const,
      invalidatedAt: null, consumedAt: null }
    const conf = await tx.orderConfirmation.findFirst({ where })
    if (!conf || conf.expiresAt <= ctx.now()) throw invalid
    const cart = await load(tx,user)
    if (conf.cartId !== cart.id || conf.cartVersion !== cart.version) throw invalid
    async function revoke(error: ApiError) {
      await tx.orderConfirmation.updateMany({where, data:{invalidatedAt:ctx.now()}})
      return error
    }
    let order
    try { order = await checkout(tx,ctx,user,cart,conf.addressId) }
    catch (error) {
      if (error instanceof ApiError) return revoke(error)
      throw error
    }
    const high = highValue(order.total)
    const final = high && isDeepStrictEqual(conf.constraints,{ ...order.binding, stage:'additional' })
    if (conf.policyRevision !== order.policyRevision || conf.addressRevision !== order.address.revision
      || conf.totalPaise !== order.total || !isDeepStrictEqual(conf.destination, order.address)
      || !isDeepStrictEqual(conf.items, order.items)
      || (!final && !isDeepStrictEqual(conf.constraints,{ ...order.binding, stage:'preview' })))
      return revoke(invalid)
    const now = ctx.now()
    const active = { ...where, expiresAt: { gt: now } }
    if (high && !final) {
      // Rotate the capability on the same preview. Never extend its deadline.
      const challenge = randomBytes(32).toString('base64url')
      const rotated = await tx.orderConfirmation.updateMany({
        where:active, data:{digest:digest(challenge), constraints:{...order.binding,stage:'additional'}},
      })
      if (rotated.count !== 1) throw invalid
      return { ...order.view, code:'additional_confirmation_required' as const,
        additionalConfirmationRequired:true, confirmationId:challenge, expiresAt:conf.expiresAt }
    }
    const consumed = await tx.orderConfirmation.updateMany({
      where: active, data: { consumedAt: now },
    })
    if (consumed.count !== 1) throw invalid
    const plan=schedule(ctx,now,order.preparation,order.eta)
    const placed = await tx.order.create({ data: {
      ...owner(user), confirmationId: conf.id, cartId: cart.id, cartVersion: cart.version,
      totalPaise: order.total, destination: order.address, etaMinutes: order.eta,
      createdAt: now, nextDueAt: new Date(plan.deadlines[0]!),
      items: { create: order.items.map(i => ({
        dishId: i.dishId, dishName: i.name, restaurantName: order.restaurant.name,
        quantity: i.quantity, unitPricePaise: i.unitPricePaise, snapshot: {...i,schedule:plan},
      })) },
      events: { create: { status: 'PLACED', sequence: 1, createdAt: now } },
    } })
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } })
    const {addressId} = storedCart.parse(cart.constraints ?? {})
    await bump(tx,cart,now,addressId ? {addressId} : {})
    return readOrder(tx,user,placed.id)
  })
  if (result instanceof ApiError) throw result
  if ('id' in result) ctx.wakeOrders?.()
  return result
}
