import type { Prisma, PrismaClient } from '../generated/client.js'
import { ApiError, owner, type Identity } from '../auth/identity.js'

export type Context = {
  db: PrismaClient
  channel?: 'WEB' | 'MCP'
  wakeOrders?: () => void
  speed: number
  stepMs: number
  mode?: 'demo'|'realtime'
  now: () => Date
}
export type Tx = Prisma.TransactionClient
export type Point = { lat: number, lng: number }

export function etaMinutes(from: Point, to: Point, prep: number, speed = 20) {
  for (const p of [from,to]) {
    if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat)>90 || Math.abs(p.lng)>180)
      throw new ApiError(422, 'invalid_coordinates')
  }
  if (!Number.isFinite(speed) || speed <= 0 || !Number.isInteger(prep) || prep <= 0)
    throw new ApiError(422, 'invalid_eta')
  const rad = Math.PI / 180
  const h = Math.sin((from.lat-to.lat)*rad/2)**2 +
    Math.cos(from.lat*rad)*Math.cos(to.lat*rad)*Math.sin((from.lng-to.lng)*rad/2)**2
  const km = 2 * 6371 * Math.asin(Math.sqrt(Math.min(1,h)))
  return prep + Math.ceil(km * 60 / speed)
}

export const inr = (paise: number) => paise / 100

export async function destination(tx: Tx, user: Identity, addressId?: string, tolerateDeleted = false) {
  const address = await tx.address.findFirst({
    where: { ...owner(user), deletedAt: null, ...(addressId ? { id: addressId } : { isDefault: true }) },
    select: { id: true, label: true, addressLine: true, city: true, lat: true, lng: true, revision: true },
  })
  if (!address && addressId && !tolerateDeleted) throw new ApiError(404, 'address_not_found')
  return address
}

// Retry the entire operation on a PostgreSQL serialization conflict. No external side effects inside.
export async function atomic<T>(ctx: Context, work: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await ctx.db.$transaction(work, { isolationLevel: 'Serializable', timeout: 15000 })
    } catch (err) {
      const code = (err as {code?: string}).code
      if (code !== 'P2034' && code !== 'P2002') throw err
      if (attempt >= 3) throw new ApiError(409, 'concurrent_change')
    }
  }
}
