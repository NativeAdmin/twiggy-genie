import { createApp, log } from './app.js'
import { settings } from './config.js'
import { openDatabase } from './database.js'
import { signingKey } from './auth/identity.js'
import { identityRoutes } from './auth/routes.js'

function start() {
  const config = settings(process.env)
  const db = openDatabase(config.DATABASE_URL)
  const api = identityRoutes(db.client, signingKey(process.env))
  const server = createApp(config, db.probe, log, api).listen(config.PORT, () => log('started'))
  let stopping = false
  function stop() {
    if (stopping) return
    stopping = true
    const timeout = setTimeout(() => process.exit(1), 10000)
    timeout.unref()
    server.close(async () => {
      try { await db.close(); log('stopped') }
      catch { log('failed'); process.exitCode = 1 }
      finally { clearTimeout(timeout) }
    })
  }
  server.on('error', () => { log('failed'); process.exitCode = 1; stop() })
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
try { start() } catch { log('failed'); process.exitCode = 1 }
