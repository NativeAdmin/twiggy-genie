import express, { type ErrorRequestHandler, type Response } from 'express'
import cors from 'cors'
import { rateLimit } from 'express-rate-limit'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { JSONRPCMessageSchema, SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/sdk/types.js'
import { sessions, ApiError } from '../auth/identity.js'
import type { Context } from '../commerce/core.js'
import type { Settings } from '../config.js'
import { commerceServer } from './tools.js'

function fail(res:Response,status:number,message:string,code=-32000) {
  res.status(status).json({jsonrpc:'2.0',id:null,error:{code,message}})
}

export function mcpRoutes(ctx:Context,key:Uint8Array,
  config:Pick<Settings,'CORS_ORIGINS'|'JSON_LIMIT_BYTES'|'MCP_HOSTS'>) {
  const router = express.Router()
  const auth = sessions(ctx.db,key)
  router.use((req,res,next)=>{
    const host = /^(\[::1\]|[a-z0-9.-]+)(?::\d{1,5})?$/.exec(req.headers.host?.toLowerCase() ?? '')?.[1]
    const origin = req.headers.origin
    if (!host || !config.MCP_HOSTS.includes(host) ||
      (origin !== undefined && !config.CORS_ORIGINS.includes(origin))) return fail(res,403,'forbidden')
    if (req.path !== '/') return fail(res,404,'not_found')
    next()
  })
  router.use(cors({origin:config.CORS_ORIGINS,methods:['POST','OPTIONS'],
    allowedHeaders:['Authorization','Content-Type','Accept','MCP-Protocol-Version']}))
  router.use(rateLimit({windowMs:60000,limit:600,standardHeaders:'draft-7',legacyHeaders:false,
    handler:(_req,res)=>fail(res,429,'rate_limited')}))
  router.use(async(req,res,next)=>{
    try { res.locals.identity = await auth.resolve(req.headers.authorization) }
    catch (error) {
      if (!(error instanceof ApiError)) throw error
      res.set('WWW-Authenticate','Bearer')
      return fail(res,401,'unauthorized')
    }
    if (req.method !== 'POST') {
      res.set('Allow','POST, OPTIONS')
      return fail(res,405,'method_not_allowed')
    }
    if (!req.is('application/json')) return fail(res,415,'application_json_required')
    const version = req.headers['mcp-protocol-version']
    if (version !== undefined && (typeof version !== 'string' || !SUPPORTED_PROTOCOL_VERSIONS.includes(version)))
      return fail(res,400,'unsupported_version')
    next()
  })
  router.post('/',express.json({limit:config.JSON_LIMIT_BYTES,inflate:false,strict:false}),async(req,res)=>{
    // One message and one principal per request. No session registry or shared SDK state.
    if (!JSONRPCMessageSchema.safeParse(req.body).success) return fail(res,400,'invalid_request',-32600)
    const server = commerceServer(ctx,res.locals.identity)
    const transport = new StreamableHTTPServerTransport({enableJsonResponse:true})
    const close = () => { void server.close().catch(()=>{}) }
    res.once('close',close)
    try {
      await server.connect(transport)
      await transport.handleRequest(req,res,req.body)
    } catch (error) {
      res.off('close',close)
      close()
      throw error
    }
  })
  const errors: ErrorRequestHandler = (error,_req,res,_next)=>{
    if (res.headersSent) { res.end(); return }
    if (error?.type === 'entity.parse.failed') return fail(res,400,'parse_error',-32700)
    if (error?.status === 413) return fail(res,413,'body_too_large')
    if (error?.status === 415) return fail(res,415,'unsupported_encoding')
    fail(res,500,'internal_error',-32603)
  }
  router.use(errors)
  return router
}
