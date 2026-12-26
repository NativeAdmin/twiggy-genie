import { agentRoutes } from './agent/routes.js'
import type { Planner } from './agent/provider.js'
import { createApp, log } from './app.js'
import { identityRoutes } from './auth/routes.js'
import { commerceRoutes } from './commerce/routes.js'
import { mcpRoutes } from './mcp/http.js'
import type { Settings } from './config.js'
import type { Context } from './commerce/core.js'

// Same composition for the process entry point and isolated HTTP checks.
export function application(config: Partial<Pick<Settings,'NODE_ENV'>> & Pick<Settings,'CORS_ORIGINS'|'JSON_LIMIT_BYTES'|'MCP_HOSTS'>,
  ctx:Context,key:Uint8Array,probe:()=>Promise<boolean>,write=log,planner?:Planner) {
  const api = identityRoutes(ctx.db,key)
  api.use('/genie',agentRoutes(ctx.db,key,ctx.now,planner))
  api.use(commerceRoutes({...ctx,channel:'WEB'},key))
  return createApp(config,probe,write,api,mcpRoutes(ctx,key,config))
}
