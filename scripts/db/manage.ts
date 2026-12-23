import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import pg from 'pg'
import { developmentTarget } from '../../apps/server/src/config.js'
import { loadCatalog } from './catalog.js'
import { seed } from './seed.js'

const schema = 'twiggy_dev'
const action = process.argv[2]
const tables = ['User','UserProfile','Address','Restaurant','Dish','Cart','CartItem','Order',
  'OrderItem','OrderConfirmation','OrderStatusEvent','Conversation','Message','UserPreference']
let stage = 'target validation'

async function manage() {
  const db = developmentTarget(process.env)
  const client = new pg.Client({ ...db, statement_timeout: 30000 })
  client.on('error', () => { process.exitCode = 1 })
  try {
    stage = 'TLS connection'
    await client.connect()
    stage = 'target identity'
    const check = await client.query('SELECT current_database() AS db, current_user AS role')
    if (check.rows[0].db !== db.database || check.rows[0].role !== db.user) throw new Error()
    console.log('Verified development database and role over TLS')
    if (action === 'migrate') {
      stage = 'migration preflight'
      const existing = await client.query('SELECT table_name FROM information_schema.tables WHERE table_schema = $1', [schema])
      if (existing.rowCount && !existing.rows.some(r => r.table_name === '_prisma_migrations')) throw new Error()
      const url = new URL(process.env.DATABASE_URL!)
      url.search = 'schema=' + schema + '&sslmode=require&sslaccept=strict'
      stage = 'migration deploy'
      // Suppress CLI output because it may include infrastructure or connection details.
      const result = spawnSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
        { env: { ...process.env, TWIGGY_MIGRATION_URL: url.href }, stdio: 'ignore', timeout: 90000 })
      if (result.status !== 0) throw new Error()
    }
    stage = 'schema verification'
    await client.query('SET search_path TO twiggy_dev')
    const actual = await client.query('SELECT table_name FROM information_schema.tables WHERE table_schema = $1', [schema])
    const keys = await client.query("SELECT count(*)::int AS n FROM pg_constraint WHERE contype='f' AND connamespace = current_schema()::regnamespace")
    const applied = await client.query('SELECT 1 FROM "_prisma_migrations" WHERE migration_name = $1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL', ['20261222000000_initial'])
    if (!applied.rowCount || !tables.every(t => actual.rows.some(row => row.table_name === t))
      || keys.rows[0].n !== 17) throw new Error()
    const identity = await client.query('SELECT 1 FROM "_prisma_migrations" WHERE migration_name = $1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL', ['20261223000000_identity'])
    if (!identity.rowCount) throw new Error()
    console.log('Both migrations recorded, 14 model tables and 17 foreign keys verified')
    const catalog = await client.query('SELECT (SELECT count(*) FROM "Restaurant") AS restaurants, (SELECT count(*) FROM "Dish") AS dishes')
    console.log('Catalog counts', catalog.rows[0])
    if (action === 'seed') {
      stage = 'catalog validation'
      const catalog = loadCatalog()
      stage = 'transactional seed and comparison'
      console.log(await seed((sql, params) => client.query(sql, params), catalog))
    }
  } finally { await client.end() }
}
manage().catch(error => {
  const code = ['ENOTFOUND','ETIMEDOUT','ECONNREFUSED','28P01','42501','3D000'].includes(error?.code)
    ? error.code : 'failed'
  console.error(stage, code)
  process.exitCode = 1
})
