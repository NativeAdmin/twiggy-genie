import type { Restaurant } from '../generated/client.js'
import { ApiError, type Identity } from '../auth/identity.js'
import { destination, etaMinutes, inr, type Context } from './core.js'
import { compatible, discoveryPolicy } from './policy.js'
import type { Filters } from './input.js'

export function restaurantInfo(r: Restaurant) {
  return { id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating,
    openHours: r.openHours, isOpen: r.isOpen, priceBand: r.priceBand, lat: r.lat, lng: r.lng }
}

function page<T>(rows: T[], f: Filters) {
  return { total: rows.length, offset: f.offset, limit: f.limit, results: rows.slice(f.offset, f.offset + f.limit) }
}

type Ranked = { id: string, name: string, rating: number, price: number, etaMinutes: number | null }
function rank(f: Filters) {
  return (a: Ranked, b: Ranked) => {
    const diff = f.sort === 'name' ? a.name.localeCompare(b.name, 'en')
      : f.sort === 'price' ? a.price - b.price
      : f.sort === 'eta' ? (a.etaMinutes ?? Infinity) - (b.etaMinutes ?? Infinity)
      : b.rating - a.rating
    return diff || a.id.localeCompare(b.id, 'en')
  }
}
const matches = (value: string, term?: string) => !term || value.toLowerCase().includes(term.toLowerCase())

export async function details(ctx: Context, id: string) {
  const r = await ctx.db.restaurant.findUnique({ where: { id } })
  if (!r) throw new ApiError(404, 'restaurant_not_found')
  // Only the detail view returns this untrusted display string.
  return { ...restaurantInfo(r), description: r.description, descriptionTrust: 'untrusted_display_only' }
}

async function eligible(ctx: Context, user: Identity, f: Filters, menuId?: string) {
  const p = await discoveryPolicy(ctx.db, user, f)
  const address = await destination(ctx.db, user, f.addressId ?? p.addressId)
  const city = f.city ?? p.city!
  if ((p.maxEta !== undefined || f.sort === 'eta') && (!address || (!menuId && address.city !== city)))
    throw new ApiError(409, 'delivery_address_required')
  const rows = await ctx.db.restaurant.findMany({
    where: menuId ? { id: menuId } : { city, isOpen: f.isOpen ?? true },
    include: { dishes: true },
  })
  if (menuId && !rows.length) throw new ApiError(404, 'restaurant_not_found')
  const ceiling = Math.min(p.budget ?? Infinity, f.maxPrice ?? Infinity)
  if ((f.minPrice ?? 0) > ceiling) throw new ApiError(400, 'invalid_price_range')
  return rows.map(r => {
    const target = address?.city === r.city ? address : null
    if (!target && (p.maxEta || f.sort === 'eta')) throw new ApiError(409, 'delivery_address_required')
    const match = matches(r.cuisine, f.cuisine) && (menuId || matches(r.name, f.name))
      && (!f.city || r.city === f.city) && (f.isOpen === undefined || f.isOpen === r.isOpen)
      && (menuId || r.rating >= (f.minRating ?? 0))
    const dishes = !match ? [] : r.dishes.flatMap(d => {
      if (!compatible(p,d) || !matches(d.name, f.dish) || (menuId && !matches(d.name, f.name))
        || (menuId && d.rating < (f.minRating ?? 0)) || d.pricePaise < (f.minPrice ?? 0)
        || d.pricePaise > ceiling || (f.spiceLevel !== undefined && f.spiceLevel !== d.spiceLevel)) return []
      const eta = target ? etaMinutes(r,target,d.prepMinutes,ctx.speed) : null
      if (p.maxEta && eta && eta > p.maxEta) return []
      return [{ id: d.id, restaurantId: d.restaurantId, name: d.name, vegType: d.vegType,
        jainFriendly: d.jainFriendly, allergens: d.allergens, spiceLevel: d.spiceLevel, rating: d.rating,
        price: inr(d.pricePaise), prepMinutes: d.prepMinutes, etaMinutes: eta, isOpen: r.isOpen }]
    })
    return { restaurant: restaurantInfo(r), dishes }
  })
}

export async function searchRestaurants(ctx: Context, user: Identity, f: Filters) {
  const rows = await eligible(ctx,user,f)
  const results = rows.flatMap(({restaurant,dishes}) => {
    if (!dishes.length) return []
    const times = dishes.flatMap(d => d.etaMinutes ?? [])
    return [{ ...restaurant, price: Math.min(...dishes.map(d => d.price)),
      etaMinutes: times.length ? Math.min(...times) : null, matchingDishes: dishes.length,
      matchingDishIds: dishes.map(d => d.id).sort() }]
  })
  return page(results.sort(rank(f)),f)
}

export async function getMenu(ctx: Context, user: Identity, id: string, f: Filters) {
  const result = (await eligible(ctx,user,f,id))[0]!
  return { restaurant: result.restaurant, ...page(result.dishes.sort(rank(f)),f) }
}
