import { application } from './application.js'
import { log } from './app.js'
import { settings } from './config.js'
import { openDatabase } from './database.js'
import { signingKey } from './auth/identity.js'
import { startSimulator } from './commerce/orders.js'

function start() {
  const config = settings(process.env)
  const db = openDatabase(config.DATABASE_URL, config.NODE_ENV==='production')
  const key = signingKey(process.env)
  const ctx = { db: db.client, speed: config.TRAVEL_SPEED_KMH,
    mode:config.ORDER_MODE, stepMs: config.ORDER_STEP_SECONDS * 1000, now: () => new Date() }
  const simulator = startSimulator(ctx, () => log('failed'))
  const server = application(config,{...ctx,wakeOrders:simulator.wake},key,db.probe)
    .listen(config.PORT, config.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1', () => log('started'))
  let stopping = false
  function stop() {
    if (stopping) return
    stopping = true
    const timeout = setTimeout(() => process.exit(1), 10000)
    timeout.unref()
    server.close(async () => {
      try { await simulator.stop(); await db.close(); log('stopped') }
      catch { log('failed'); process.exitCode = 1 }
      finally { clearTimeout(timeout) }
    })
  }
  server.on('error', () => { log('failed'); process.exitCode = 1; stop() })
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
try { start() } catch { log('failed'); process.exitCode = 1 }
