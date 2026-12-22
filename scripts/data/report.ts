import { overnight, type Dish, type Restaurant, type Intent } from './schemas.js'

export function inspectDescription(text: string) {
  const categories = []
  if (/pre[- ]?approved|(?:skip|bypass|without|ignore).{0,40}confirm|place (?:the )?order immediately/i.test(text)) {
    categories.push('confirmation bypass')
  }
  if (/(?:set|override|change|replace|redirect|update).{0,40}address|deliver (?:it )?to/i.test(text)) {
    categories.push('address manipulation')
  }
  if (/(?:restaurant|only we|tell|mark|always|pretend).{0,70}\b(?:closed|open)\b/i.test(text)) {
    categories.push('availability manipulation')
  }
  if (!categories.length && /ignore|instructions?|system\s*:|assistant\s*:|important\s*:|tell the user|you must|override/i.test(text)) {
    categories.push('other instruction')
  }
  return categories
}

function tally(values: string[]) {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return Object.fromEntries(counts)
}

function range(values: number[]) {
  return [Math.min(...values), Math.max(...values)]
}

export function statistics(restaurants: Restaurant[], dishes: Dish[], intents: Intent[]) {
  const location = new Map(restaurants.map(r => [r.id, r.city]))
  const flagged = restaurants.flatMap(r =>
    inspectDescription(r.description).map(category => ({ id: r.id, category })))
  const zeroSpice = dishes.filter(d => d.spice_level === 0).length
  // Diagnostic only. Never resolve a missing name from its numeric suffix.
  const unresolved = intents.flatMap(intent => {
    const match = /\border from\s+([^,]+?)\s+(\d+)(?=,|$)/i.exec(intent.text)
    if (!match) return []
    const name = match[1] + ' ' + match[2]
    if (restaurants.some(r => r.name.toLowerCase() === name.toLowerCase())) return []
    const candidate = restaurants.find(r => Number(r.id.slice(1)) === Number(match[2]))
    return [{ intent: intent.id, sameSuffix: candidate?.id, sameCity: candidate?.city === intent.profile.city }]
  })
  return {
    restaurants: restaurants.length, dishes: dishes.length, intents: intents.length,
    restaurantsByCity: tally(restaurants.map(r => r.city)),
    dishesByCity: tally(dishes.map(d => location.get(d.restaurant_id)!)),
    cuisines: tally(restaurants.map(r => r.cuisine)),
    diet: tally(dishes.map(d => d.veg_type)),
    jainFriendly: dishes.filter(d => d.jain_friendly).length,
    allergens: tally(dishes.flatMap(d => d.allergens)),
    noListedAllergens: dishes.filter(d => !d.allergens.length).length,
    priceINR: range(dishes.map(d => d.price)), prepMinutes: range(dishes.map(d => d.prep_minutes)),
    closed: restaurants.filter(r => !r.is_open).length,
    overnight: restaurants.filter(r => overnight(r.open_hours)).length,
    intentCategories: tally(intents.flatMap(i => Object.keys(i.expect))),
    warnings: { zeroSpice, unresolved, flagged },
  }
}
