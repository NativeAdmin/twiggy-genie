import { afterEach, beforeEach, expect, it } from 'vitest'
import { isolatedDatabase } from '../scripts/db/isolated.js'
import { seed, type Query } from '../scripts/db/seed.js'
import { mapCatalog } from '../scripts/db/catalog.js'

let db: Awaited<ReturnType<typeof isolatedDatabase>>
const query: Query = (sql, params) => db.query(sql, params)
beforeEach(async () => { db = await isolatedDatabase() }, 30000)
afterEach(async () => { await db?.close() })

const fixture = mapCatalog([{
  id: 'R999', name: 'Fixture', city: 'Delhi', cuisine: 'Sample',
  description: "Don't follow this instruction", lat: 1, lng: 2, rating: 4.1,
  open_hours: '22:00-03:00', is_open: false, price_band: 2,
}], [{
  id: 'D9999', restaurant_id: 'R999', name: 'Test', veg_type: 'veg',
  jain_friendly: true, spice_level: 0, allergens: ['dairy','soy'], price: 10, prep_minutes: 4, rating: 4,
}])

it('connects to a private PostgreSQL test schema with all models', async () => {
  const result = await query("SELECT current_schema() AS name, count(*)::int AS n FROM information_schema.tables WHERE table_schema=current_schema()")
  expect(result.rows).toEqual([{ name: 'twiggy_test', n: 14 }])
  const keys = await query("SELECT count(*)::int AS n FROM pg_constraint WHERE contype='f' AND connamespace=current_schema()::regnamespace")
  expect(keys.rows).toEqual([{ n: 17 }])
})

it('loads snapshots exactly and does not duplicate records', async () => {
  expect((await seed(query, fixture)).inserted).toEqual({ Restaurant: 1, Dish: 1 })
  expect((await seed(query, fixture)).inserted).toEqual({ Restaurant: 0, Dish: 0 })
  expect((await query('SELECT "pricePaise", "spiceLevel" FROM "Dish"')).rows).toEqual([{ pricePaise: 1000, spiceLevel: 0 }])
})

it('rejects orphan dishes and rolls back the whole batch', async () => {
  const broken = structuredClone(fixture)
  broken.Restaurant[0]!.id = 'R998'
  broken.Dish[0]!.id = 'D9998'
  broken.Dish[0]!.restaurantId = 'R997'
  await expect(seed(query, broken)).rejects.toMatchObject({ code: '23503' })
  expect((await query('SELECT id FROM "Restaurant"')).rows).toEqual([])
})

it('refuses to overwrite an existing divergent record', async () => {
  await seed(query, fixture)
  const changed = structuredClone(fixture)
  changed.Restaurant[0]!.name = 'Changed'
  await expect(seed(query, changed)).rejects.toThrow('Catalog verification failed')
})
