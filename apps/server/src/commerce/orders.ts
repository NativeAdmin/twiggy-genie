import { owner, ApiError, type Identity } from '../auth/identity.js'
import type { OrderStatus, Prisma } from '../generated/client.js'
import { atomic, inr, type Context, type Tx } from './core.js'
import { z } from 'zod'

const scheduleSchema=z.object({mode:z.enum(['demo','realtime']),deadlines:z.array(z.number()).length(4)})
export function schedule(ctx:Pick<Context,'mode'|'stepMs'>,start:Date,prep:number,eta:number){
  const mode=ctx.mode??'demo'
  const cooking=prep*60000
  const offsets=mode==='demo'?[1,2,3,4].map(n=>n*ctx.stepMs):
    [Math.min(60000,cooking/5),Math.min(120000,cooking*0.4),cooking,eta*60000]
  return {mode,deadlines:offsets.map(ms=>start.getTime()+ms)}
}
function persisted(snapshot:Prisma.JsonValue|undefined){
  return z.object({schedule:scheduleSchema}).safeParse(snapshot).data?.schedule
}

const next: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED', ACCEPTED: 'PREPARING', PREPARING: 'OUT_FOR_DELIVERY', OUT_FOR_DELIVERY: 'DELIVERED',
}
export function transition(from: OrderStatus, to: OrderStatus) {
  if (next[from] !== to && !(to === 'CANCELLED' && (from === 'PLACED' || from === 'ACCEPTED')))
    throw new ApiError(409, 'invalid_order_transition')
}

const include = { items: { orderBy: { dishId: 'asc' } }, events: { orderBy: { sequence: 'asc' } } } as const
type FullOrder = Prisma.OrderGetPayload<{ include: typeof include }>
export function receipt(order: FullOrder) {
  const plan=persisted(order.items[0]?.snapshot)
  return {
    ...(plan?{simulation:{mode:plan.mode,arrival:new Date(plan.deadlines[3]!).toISOString()}}:{}),
    id: order.id, status: order.status, createdAt: order.createdAt, destination: order.destination,
    etaMinutes: order.etaMinutes, total: inr(order.totalPaise),
    items: order.items.map(i => ({ dishId: i.dishId, name: i.dishName, restaurant: i.restaurantName,
      quantity: i.quantity, unitPrice: inr(i.unitPricePaise), subtotal: inr(i.quantity * i.unitPricePaise) })),
    events: order.events.map(e => ({ status: e.status, at: e.createdAt, sequence: e.sequence })),
  }
}

export async function readOrder(tx: Tx, user: Identity, id: string) {
  const order = await tx.order.findFirst({ where: { ...owner(user), id }, include })
  if (!order) throw new ApiError(404, 'order_not_found')
  return receipt(order)
}

// The next deadline is derived from the persisted previous deadline, never the restart time.
async function progress(tx: Tx, ctx: Context, id: string, userId: string, cancel = false) {
  const where = { id, userId }
  const row = await tx.order.findFirst({ where, select: {
    status: true, nextDueAt: true, _count: { select: { events: true } },
    items:{take:1,select:{snapshot:true}},
  } })
  if (!row) throw new ApiError(404, 'order_not_found')
  let { status, nextDueAt } = row
  let sequence = row._count.events
  const plan=persisted(row.items[0]?.snapshot)
  const now = ctx.now()
  async function append(to: OrderStatus, at: Date) {
    transition(status,to)
    const due = next[to] ? new Date(plan?.deadlines[sequence]??at.getTime()+ctx.stepMs) : null
    const changed = await tx.order.updateMany({
      where: { ...where, status }, data: { status: to, nextDueAt: due },
    })
    if (changed.count !== 1) throw new ApiError(409, 'concurrent_change')
    await tx.orderStatusEvent.create({ data: { orderId: id, sequence: ++sequence, status: to, createdAt: at } })
    status = to
    nextDueAt = due
  }
  while (nextDueAt && nextDueAt <= now && next[status]) await append(next[status]!,nextDueAt)
  if (cancel) {
    if (status !== 'PLACED' && status !== 'ACCEPTED') return false
    await append('CANCELLED',now)
  }
  return true
}

export async function trackOrder(ctx: Context, user: Identity, id: string, cancel = false) {
  const result = await atomic(ctx, async tx => {
    if (!await progress(tx,ctx,id,user.id,cancel)) return null
    return readOrder(tx,user,id)
  })
  // Commit any overdue events even if the cancellation window already closed.
  if (!result) throw new ApiError(409, 'cancellation_closed')
  return result
}
export function cancelOrder(ctx: Context, user: Identity, id: string) {
  return trackOrder(ctx,user,id,true)
}

export function history(ctx: Context, user: Identity, limit: number, offset: number) {
  return atomic(ctx, async tx => {
    const orders = await tx.order.findMany({ where: owner(user), orderBy: [{createdAt:'desc'},{id:'desc'}],
      skip: offset, take: limit, include })
    return { offset, limit, results: orders.map(receipt) }
  })
}

export async function tick(ctx: Context) {
  const due = await ctx.db.order.findMany({
    where: { nextDueAt: { lte: ctx.now() } }, take: 50, orderBy: [{nextDueAt:'asc'},{id:'asc'}],
    select: {id:true,userId:true},
  })
  for (const o of due) await atomic(ctx, tx => progress(tx,ctx,o.id,o.userId))
}

export function startSimulator(ctx: Context, onError: () => void) {
  // The database holds all deadlines. An empty queue must let Neon suspend.
  let running: Promise<void> | undefined
  let timer: NodeJS.Timeout | undefined
  let stopped=false, again=false
  async function scan(){
    await tick(ctx)
    const next=await ctx.db.order.findFirst({
      where:{nextDueAt:{not:null}},orderBy:{nextDueAt:'asc'},select:{nextDueAt:true},
    })
    if(next?.nextDueAt)queue(Math.max(100,next.nextDueAt.getTime()-ctx.now().getTime()))
  }
  function queue(ms:number){
    if(!stopped) timer=setTimeout(wake,Math.min(ms,2147483647)).unref()
  }
  function wake(){
    if(stopped)return
    clearTimeout(timer)
    if(running){again=true;return}
    running=scan().catch(()=>{onError();queue(5000)}).finally(()=>{
      running=undefined
      if(again){again=false;wake()}
    })
  }
  wake()
  return {wake,async stop(){stopped=true;clearTimeout(timer);await running}}
}
