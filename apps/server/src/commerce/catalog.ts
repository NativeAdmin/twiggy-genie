import type { Restaurant } from '../generated/client.js'
import { ApiError, type Identity } from '../auth/identity.js'
import { destination, etaMinutes, inr, type Context } from './core.js'
import { compatible, discoveryPolicy } from './policy.js'
import type { Filters } from './input.js'
import { venueKey } from './venue.js'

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
  if (f.maxSpiceLevel!==undefined && (f.spiceLevel===undefined || f.spiceLevel>f.maxSpiceLevel))
    throw new ApiError(400,'invalid_spice_range')
  if ((f.minPrice ?? 0) > ceiling) throw new ApiError(400, 'invalid_price_range')
  let fastest: number | null = null
  const venue=!menuId&&f.name?venueKey(f.name):undefined
  const exact=venue&&rows.some(r=>venueKey(r.name)===venue)
  const candidates = rows.map(r => {
    const target = address?.city === r.city ? address : null
    if (!target && (p.maxEta || f.sort === 'eta')) throw new ApiError(409, 'delivery_address_required')
    const key=venueKey(r.name)
    const nameMatch=venue===undefined||!!venue&&(exact?key===venue:
      key.includes(venue)&&(!/\d/.test(venue)||key.match(/\d+/g)?.join(',')===venue.match(/\d+/g)?.join(',')))
    const match = matches(r.cuisine, f.cuisine) && nameMatch
      && (!f.city || r.city === f.city) && (f.isOpen === undefined || f.isOpen === r.isOpen)
      && (menuId || r.rating >= (f.minRating ?? 0))
    const dishes = !match ? [] : r.dishes.flatMap(d => {
      // Selection is narrower than permission. Never substitute another allowed category.
      if (f.dishClass === 'jain' ? d.vegType !== 'veg' || !d.jainFriendly
        : f.dishClass && d.vegType !== f.dishClass) return []
      if (!compatible(p,d) || !matches(d.name, f.dish) || (menuId && !matches(d.name, f.name))
        || (menuId && d.rating < (f.minRating ?? 0)) || d.pricePaise < (f.minPrice ?? 0)
        || d.pricePaise > ceiling || (f.spiceLevel !== undefined && (d.spiceLevel < f.spiceLevel || d.spiceLevel > (f.maxSpiceLevel ?? f.spiceLevel)))) return []
      const eta = target ? etaMinutes(r,target,d.prepMinutes,ctx.speed) : null
      if (eta !== null) fastest = Math.min(fastest ?? Infinity, eta)
      if (p.maxEta && eta && eta > p.maxEta) return []
      return [{ id: d.id, restaurantId: d.restaurantId, name: d.name, vegType: d.vegType,
        jainFriendly: d.jainFriendly, allergens: d.allergens, spiceLevel: d.spiceLevel, rating: d.rating,
        price: inr(d.pricePaise), prepMinutes: d.prepMinutes, etaMinutes: eta, isOpen: r.isOpen }]
    })
    return { restaurant: restaurantInfo(r), dishes }
  })
  // Count before pagination. Only compare ETAs of otherwise eligible dishes.
  const matchedDishCount = candidates.reduce((n,r)=>n+r.dishes.length,0)
  const summary = matchedDishCount ? {matchedDishCount} : {matchedDishCount,noMatch:{
    ...(f.dishClass && {dishClass:f.dishClass}),
    city: candidates[0]?.restaurant.city ?? city, diet:p.diet!, allergens:p.allergens ?? [],
    budget:Number.isFinite(ceiling)?inr(ceiling):null, maxEta:p.maxEta??null,
    spiceLevel:f.spiceLevel??null, ...(f.maxSpiceLevel!=null&&{maxSpiceLevel:f.maxSpiceLevel}), fastestMinutes:fastest,
  }}
  return { candidates, summary }
}

export async function searchRestaurants(ctx: Context, user: Identity, f: Filters) {
  const {candidates:rows,summary} = await eligible(ctx,user,f)
  const results = rows.flatMap(({restaurant,dishes}) => {
    if (!dishes.length) return []
    const times = dishes.flatMap(d => d.etaMinutes ?? [])
    return [{ ...restaurant, price: Math.min(...dishes.map(d => d.price)),
      etaMinutes: times.length ? Math.min(...times) : null, matchingDishes: dishes.length,
      matchingDishIds: dishes.map(d => d.id).sort() }]
  })
  return { ...summary, ...page(results.sort(rank(f)),f) }
}

export async function getMenu(ctx: Context, user: Identity, id: string, f: Filters) {
  const {candidates,summary} = await eligible(ctx,user,f,id)
  const result = candidates[0]!
  return { ...summary, restaurant: result.restaurant, ...page(result.dishes.sort(rank(f)),f) }
}
