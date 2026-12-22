import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dishSchema, restaurantSchema, type Restaurant, type Dish } from '../data/schemas.js'
import { compare, csvRows, relations } from '../data/checks.js'
import { catalogPaise } from '../../packages/shared/src/index.js'

export function mapCatalog(restaurants: Restaurant[], dishes: Dish[]) {
  return {
    Restaurant: restaurants.map(({ open_hours, is_open, price_band, ...rest }) => ({
      ...rest, openHours: open_hours, isOpen: is_open, priceBand: price_band,
    })),
    Dish: dishes.map(({ restaurant_id, veg_type, jain_friendly, spice_level, price, prep_minutes, ...rest }) => ({
      ...rest, restaurantId: restaurant_id, vegType: veg_type, jainFriendly: jain_friendly,
      spiceLevel: spice_level, pricePaise: catalogPaise(price), prepMinutes: prep_minutes,
    })),
  }
}

export function loadCatalog(directory = 'data/official') {
  const read = (file: string) => new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(join(directory, file)))
  const restaurants = restaurantSchema.array().parse(JSON.parse(read('restaurants.json')))
  const dishes = dishSchema.array().parse(JSON.parse(read('dishes.json')))
  const rKeys = Object.keys(restaurantSchema.shape)
  const dKeys = Object.keys(dishSchema.shape)
  const errors = [
    ...compare(restaurants, csvRows(read('restaurants.csv'), rKeys), rKeys),
    ...compare(dishes, csvRows(read('dishes.csv'), dKeys), dKeys),
    ...relations(restaurants, dishes),
  ]
  if (errors.length || restaurants.length !== 120 || dishes.length !== 3000
    || new Set(restaurants.map(r => r.city)).size !== 6
    || restaurants.filter(r => !r.is_open).length !== 9) throw new Error('Invalid catalog')
  return mapCatalog(restaurants, dishes)
}
