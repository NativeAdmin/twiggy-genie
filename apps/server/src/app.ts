import { randomUUID } from 'node:crypto'
import express, { type ErrorRequestHandler } from 'express'
import helmet from 'helmet'
import cors from 'cors'
import type { ProbeStatus } from '@twiggy/shared'
import type { Settings } from './config.js'
import { ZodError } from 'zod'
import { ApiError } from './auth/identity.js'

// Only emit fixed event names and generated metadata. Never serialize requests or exceptions.
export function log(event: 'started' | 'stopped' | 'failed' | 'request', fields?: {
  requestId: string, status: number, durationMs: number
}) {
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...fields }))
}

export function createApp(config: Pick<Settings, 'CORS_ORIGINS' | 'JSON_LIMIT_BYTES'>,
  probe: () => Promise<boolean>, write = log, api?: express.Router, mcp?: express.Router) {
  const app = express()
  app.disable('x-powered-by')
  app.use((_req, res, next) => {
    const requestId = randomUUID()
    const start = Date.now()
    res.locals.requestId = requestId
    res.set('X-Request-ID', requestId).set('Cache-Control', 'no-store')
    res.once('finish', () => write('request', { requestId, status: res.statusCode, durationMs: Date.now() - start }))
    next()
  })
  app.use(helmet())
  // MCP owns parsing and protocol errors. Keep REST middleware off this endpoint.
  if (mcp) app.use('/mcp', mcp)
  app.use(cors({ origin: config.CORS_ORIGINS }))
  app.use((req, res, next) => {
    if ((req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0)
      && !req.is('application/json')) {
      res.status(415).json({ error: 'unsupported_media_type', requestId: res.locals.requestId })
      return
    }
    next()
  })
  app.use(express.json({ limit: config.JSON_LIMIT_BYTES, strict: true, inflate: false }))
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' satisfies ProbeStatus })
  })
  app.get('/ready', async (_req, res) => {
    let ready = false
    try { ready = await probe() } catch { /* Never forward database errors. */ }
    res.status(ready ? 200 : 503).json({ status: (ready ? 'ready' : 'unavailable') satisfies ProbeStatus })
  })
  if (api) app.use('/api', api)
  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found', requestId: res.locals.requestId })
  })
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    if(res.headersSent){res.end();return}
    if (err instanceof ApiError) {
      if (err.status === 401) res.set('WWW-Authenticate', 'Bearer')
      res.status(err.status).json({ error: err.code, details: err.details, requestId: res.locals.requestId })
      return
    }
    if (err instanceof ZodError) {
      res.status(400).json({ error: 'invalid_input', requestId: res.locals.requestId })
      return
    }
    const status = [400, 413, 415].includes(err?.status) ? err.status : 500
    res.status(status).json({ error: status === 500 ? 'internal_error' : 'invalid_request',
      requestId: res.locals.requestId })
  }
  app.use(errors)
  return app
}
