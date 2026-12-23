import { createApp, log } from './app.js'
import { settings } from './config.js'
import { openDatabase } from './database.js'
import { signingKey } from './auth/identity.js'
import { identityRoutes } from './auth/routes.js'
import { commerceRoutes } from './commerce/routes.js'
import { startSimulator } from './commerce/orders.js'

function start() {
  const config = settings(process.env)
  const db = openDatabase(config.DATABASE_URL)
  const key = signingKey(process.env)
  const ctx = { db: db.client, speed: config.TRAVEL_SPEED_KMH,
    stepMs: config.ORDER_STEP_SECONDS * 1000, now: () => new Date() }
  const api = identityRoutes(db.client, key)
  api.use(commerceRoutes(ctx, key))
  const stopSimulator = startSimulator(ctx, () => log('failed'))
  const server = createApp(config, db.probe, log, api).listen(config.PORT, () => log('started'))
  let stopping = false
  function stop() {
    if (stopping) return
    stopping = true
    const timeout = setTimeout(() => process.exit(1), 10000)
    timeout.unref()
    server.close(async () => {
      try { await stopSimulator(); await db.close(); log('stopped') }
      catch { log('failed'); process.exitCode = 1 }
      finally { clearTimeout(timeout) }
    })
  }
  server.on('error', () => { log('failed'); process.exitCode = 1; stop() })
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
try { start() } catch { log('failed'); process.exitCode = 1 }
