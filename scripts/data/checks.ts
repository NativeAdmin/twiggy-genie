import { isDeepStrictEqual } from 'node:util'
import { parse } from 'csv-parse/sync'
import type { Restaurant, Dish, Intent } from './schemas.js'

type Row = Record<string, unknown>
const numeric = new Set(['lat', 'lng', 'rating', 'price_band', 'price', 'spice_level', 'prep_minutes'])

function normalize(key: string, raw: string) {
  const token = raw.trim()
  if (numeric.has(key) && /^[+-]?\d+(?:\.\d+)?$/.test(token)) return Number(token)
  if (key === 'is_open' || key === 'jain_friendly') {
    if (/^(true|false)$/i.test(token)) return token.toLowerCase() === 'true'
  }
  if (key === 'allergens') return token === '' ? [] : token.split(';').map(s => s.trim())
  return raw
}

export function csvRows(source: string, fields: string[]): Row[] {
  const [header, ...rows]: string[][] = parse(source, { bom: true, skip_empty_lines: true })
  if (!header || !isDeepStrictEqual([...header].sort(), [...fields].sort())) {
    throw new Error('Missing, unexpected or duplicate CSV columns')
  }
  return rows.map(row => Object.fromEntries(header.map((key, i) => [key, normalize(key, row[i]!)])))
}

export function duplicates(rows: Row[], label: string) {
  const seen = new Set<unknown>()
  const errors: string[] = []
  rows.forEach(({ id }, i) => {
    if (seen.has(id)) errors.push(label + ' duplicate ID at row ' + (i + 1))
    seen.add(id)
  })
  return errors
}

// Compare by ID so a change in row order cannot conceal a field mismatch.
export function compare(json: Row[], csv: Row[], fields: string[]) {
  const errors = [...duplicates(json, 'JSON'), ...duplicates(csv, 'CSV')]
  const byId = new Map(json.map(row => [row.id, row]))
  const seen = new Set<unknown>()
  for (const [i, row] of csv.entries()) {
    const other = byId.get(row.id)
    seen.add(row.id)
    if (!other) {
      errors.push(`CSV row ${i + 1} missing from JSON`)
      continue
    }
    for (const field of fields) {
      if (!isDeepStrictEqual(other[field], row[field])) {
        errors.push(`CSV row ${i + 1} field ${field} differs`)
      }
    }
  }
  json.forEach(({ id }, i) => {
    if (!seen.has(id)) errors.push(`JSON row ${i + 1} missing from CSV`)
  })
  return errors
}

export function relations(restaurants: Restaurant[], dishes: Dish[]) {
  const errors: string[] = []
  const counts = new Map(restaurants.map(r => [r.id, 0]))
  for (const dish of dishes) {
    const count = counts.get(dish.restaurant_id)
    if (count === undefined) errors.push(dish.id + ' unknown restaurant')
    else counts.set(dish.restaurant_id, count + 1)
  }
  for (const [id, count] of counts) {
    if (count !== 25) errors.push(id + ' dish count ' + count + ', expected 25')
  }
  return errors
}

export function structure(restaurants: Restaurant[], dishes: Dish[], intents: Intent[]) {
  const errors = [...relations(restaurants, dishes), ...duplicates(intents, 'intent')]
  const cities = new Set(restaurants.map(r => r.city))
  for (const [key, expected, actual] of [
    ['restaurants', 120, restaurants.length], ['cities', 6, cities.size],
    ['dishes', 3000, dishes.length], ['intents', 40, intents.length],
  ] as const) {
    if (expected !== actual) errors.push(key + ' count ' + actual + ', expected ' + expected)
  }
  return errors
}
