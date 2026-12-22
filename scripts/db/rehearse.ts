import { isolatedDatabase } from './isolated.js'
import { loadCatalog } from './catalog.js'
import { seed } from './seed.js'

async function rehearse() {
  const catalog = loadCatalog()
  const db = await isolatedDatabase()
  try {
    console.log('Isolated in-memory PostgreSQL rehearsal only')
    for (const run of [1, 2]) {
      const summary = await seed((sql, params) => db.query(sql, params), catalog)
      console.log({ run, ...summary })
      if (run === 2 && (summary.inserted.Restaurant || summary.inserted.Dish)) throw new Error()
    }
  } finally { await db.close() }
}
rehearse().catch(() => {
  console.error('Isolated rehearsal failed')
  process.exitCode = 1
})
