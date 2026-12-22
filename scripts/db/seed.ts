import { isDeepStrictEqual } from 'node:util'
import type { mapCatalog } from './catalog.js'

type Catalog = ReturnType<typeof mapCatalog>
export type Query = (sql: string, values?: string[]) => Promise<{ rows: unknown[] }>

// Only identifiers from this fixed list enter SQL. All source values are bound as JSON.
const columns = {
  Restaurant: ['id','name','city','cuisine','description','lat','lng','rating','openHours','isOpen','priceBand'],
  Dish: ['id','restaurantId','name','vegType','jainFriendly','spiceLevel','allergens','pricePaise','prepMinutes','rating'],
}

export async function seed(query: Query, catalog: Catalog) {
  await query('BEGIN')
  try {
    await query('LOCK TABLE "Restaurant", "Dish" IN SHARE ROW EXCLUSIVE MODE')
    const inserted = { Restaurant: 0, Dish: 0 }
    for (const table of ['Restaurant', 'Dish'] as const) {
      const rows = catalog[table]
      const fields = columns[table].map(k => '"' + k + '"').join(', ')
      for (let offset = 0; offset < rows.length; offset += 500) {
        const batch = JSON.stringify(rows.slice(offset, offset + 500))
        const result = await query(`INSERT INTO "${table}" (${fields}, "updatedAt")
          SELECT ${fields}, CURRENT_TIMESTAMP FROM jsonb_populate_recordset(NULL::"${table}", $1::jsonb)
          ON CONFLICT ("id") DO NOTHING RETURNING id`, [batch])
        inserted[table] += result.rows.length
      }
      // A conflicting existing record must match exactly. Never overwrite operator data.
      const actual = await query(`SELECT to_jsonb(t) - 'createdAt' - 'updatedAt' AS record FROM "${table}" t`)
      const byId = new Map(rows.map(row => [row.id, row]))
      if (actual.rows.length !== rows.length || actual.rows.some(item => {
        const { record } = item as { record: { id: string } }
        return !isDeepStrictEqual(record, byId.get(record.id))
      })) throw new Error('Catalog verification failed')
    }
    const orphans = await query('SELECT 1 FROM "Dish" d LEFT JOIN "Restaurant" r ON d."restaurantId" = r.id WHERE r.id IS NULL LIMIT 1')
    if (orphans.rows.length) throw new Error('Invalid catalog reference')
    await query('COMMIT')
    return { inserted, restaurants: catalog.Restaurant.length, dishes: catalog.Dish.length,
      cities: new Set(catalog.Restaurant.map(r => r.city)).size,
      closed: catalog.Restaurant.filter(r => !r.isOpen).length, orphans: 0 }
  } catch (error) {
    await query('ROLLBACK')
    throw error
  }
}
