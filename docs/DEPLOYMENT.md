# Production preparation and operator checklist

This is a plan for an approved release. No external setup is performed by the build, tests or application startup. Keep the source at the repository root. Use Node 24.x, the committed lockfile and npm workspaces. Do not deploy a local working directory or use a personal environment file as a provider import.

## Service boundaries

The browser uses the Next.js origin only. Its server-side gateway allowlists routes, fixes the backend origin, refuses redirects and forwards a bearer token from a Secure, HttpOnly, SameSite=Lax host-only cookie. Mutations need the exact web Origin, JSON and X-Twiggy header. An HTTPS origin selects the __Host-twiggy cookie. Only the two public origins belong in Vercel configuration. Keep previews disconnected from production and do not grant access to untrusted branches.

External clients connect directly to Railway at HTTPS /mcp. Each Streamable HTTP POST authenticates independently and uses a per-request SDK transport. OPTIONS supports preflight. Authenticated GET and DELETE return 405. The public domain and 127.0.0.1 are both necessary because Genie uses authenticated HTTP on the local server port. Native clients may omit Origin. An Origin must match the exact configured web origin. Do not allow wildcards or arbitrary preview URLs.

The public Railway HTTP edge must be the only non-loopback ingress. Never enable a TCP proxy or place untrusted services on its private network. [Railway's request headers](https://docs.railway.com/networking/public-networking/specs-and-limits) supply the client IP and HTTPS protocol. The server strips incoming forwarding chains and uses a single validated X-Real-IP on external API requests. Check edge overwrite behavior before opening access. The web gateway's egress can share authentication limits across visitors. Existing per-IP, per-user and loopback limits are process-local. Keep one replica.

## Variables

Use the final, stable service domains, lowercase, without trailing slash, path or port. Replace angle-bracket placeholders. Keep secrets in the relevant service's protected variables. Do not prefix any variable with NEXT_PUBLIC_. Railway may make service variables available at build time. Build scripts do not need live credentials. Restrict repository and deployment permissions and avoid logging environment dumps.

| Variable | Location | Secret | Phase | Value |
|---|---|---|---|---|
| RAILPACK_NODE_VERSION | Railway | No | Build | 24 |
| RAILPACK_NODE_NPM_INSTALL | Railway | No | Build | npm ci --include=dev |
| NODE_ENV | Railway | No | Runtime | production |
| PORT | Railway | No | Runtime | Injected integer, no manual override |
| RAILWAY_ENVIRONMENT_ID | Railway | No | Runtime | Automatic mode guard |
| DATABASE_URL | Railway only | Yes | Runtime | Direct TLS URL for twiggy_runtime on production |
| PROD_DATABASE_HOST | Railway and ignored .env.release | Private pin | Runtime and release | Exact unpooled ep-…neon.tech hostname from Neon |
| PROD_DATABASE_NAME | Railway and ignored .env.release | No | Runtime and release | twiggy_prod |
| JWT_SECRET | Railway only | Yes | Runtime | Fresh independent random value, at least 64 characters, e.g. 48 random bytes encoded as hex |
| GEMINI_API_KEY | Railway only | Yes | Runtime | Existing authorized provider key |
| GENIE_MODEL | Railway | No | Runtime | gemini-3.5-flash-lite |
| MCP_HOSTS | Railway | No | Runtime | <railway-host>,127.0.0.1 |
| CORS_ORIGINS | Railway | No | Runtime | https://twiggy-genie-dun-mu.vercel.app |
| JSON_LIMIT_BYTES | Railway | No | Runtime | 65536 default |
| TRAVEL_SPEED_KMH | Railway | No | Runtime | 20 default |
| ORDER_MODE | Railway | No | Runtime | demo default or realtime |
| ORDER_STEP_SECONDS | Railway | No | Runtime | 15 default, demo only |
| WEB_ORIGIN | Vercel Production | No | Build and runtime | https://twiggy-genie-dun-mu.vercel.app |
| BACKEND_ORIGIN | Vercel Production | No | Build and runtime | https://<railway-host> |
| VERCEL | Vercel | No | Build and runtime | Automatic 1, keep system variables enabled |
| RELEASE_DATABASE_URL | Local ignored .env.release only | Yes | Initial release | Direct TLS URL for database owner |
| TWIGGY_MIGRATION_URL | Operator child process only | Yes | Migration | Constructed internally, never configure on a host |
| DATABASE_URL, DEV_DATABASE_HOST, DEV_DATABASE_NAME | Existing local .env only | Private | Release safety check | Existing development URL and pins read locally without connecting |
| CHECK_ORIGIN | Local PowerShell only | No | Approved smoke test | Exact HTTPS Railway origin |
| DATASET_SOURCE_DIR | Local PowerShell only | Private path | Validation | Separate extracted reference directory |

The two connection URLs use different roles. Use postgresql scheme, percent-encoded username and password, exact host, port 5432, database path /twiggy_prod and sslmode=require with optional channel_binding=require. No pooled host or arbitrary driver parameters. The application uses verified TLS, channel binding support, a pg pool of at most five per process, 5 s connection/query timeouts and a 4.5 s statement timeout. Confirm capacity for five per replica plus overlap during replacement, migration and admin connections. Do not expose the owner URL to Railway.

## First release only, after authorization

1. Review and publish the deployment changes first. Confirm Actions passes for the exact SHA. Do not connect hosting Git integrations before deployment is approved. Use a clean checkout with the authorized private originals in ignored data/official. Run npm ci --include=dev and npm run db:generate if preparing a fresh operator checkout. With DATASET_SOURCE_DIR set, run npm run data:validate and npm run db:rehearse. Require six source matches, zero orphans and zero inserts on the repeat. Only restaurant and dish rows enter the database.
2. In Neon create a **new empty project**, using its new default branch as production. Choose a region near the backend. Do not fork development or copy a schema. Create an empty database named twiggy_prod owned by the release operator. Using the Neon SQL Editor on this branch, create the runtime role with the statement below. Use the role management screen to reset its password privately. Avoid creating the role with the Console's default admin privileges. [Neon roles](https://neon.com/docs/manage/roles)
3. In Connect select the production branch, twiggy_prod and direct connection. Independently confirm hostname and database in the dashboard. Prepare the three release entries from the matrix in a new ignored .env.release using a local editor. Leave .env untouched. The owner and runtime URLs must be distinct. Keep the backend offline.
4. After separate production database approval, run the commands below from the root. The explicit flag is required. Without it the command exits before reading credentials or opening a connection.

```sql
CREATE ROLE twiggy_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
```

```powershell
git check-ignore .env .env.release
npm run db:release -- --authorize-initial-production
```

The release command checks both ignored files, development host separation, the direct production endpoint, database, authenticated role, restricted runtime role and absence of user tables. It runs Prisma migrate deploy on the two committed migrations in schema twiggy_prod, verifies their records, checks all twelve noncatalog tables are empty, then imports both catalogs in a transaction and compares every supplied field and reference. It checks empty personal tables again before granting schema usage, catalog read access and application table DML. No original descriptions or evaluation files are published.

Migration, import and grants are separate stages. On failure keep traffic disabled, inspect the reported stage and migration metadata and obtain approval for a recovery plan. Never reset, truncate or automatically rerun on a populated database. Securely retire the local owner file after success. Later schema updates need their own reviewed migration procedure.

## Hosting settings after approval

1. Railway project → empty service. Reserve the generated HTTPS domain before linking source. Use the repository main branch, root /, Railpack, one replica, no volumes, no pre-deploy command. Set the Railway variables above. Set Build to `npm run build:server` and Start to `node apps/server/dist/main.js`. Bind to the injected PORT on 0.0.0.0. Set HTTP healthcheck /ready, 300 s deploy timeout, restart on failure. Disable automatic deployments until manually approved. [Railpack Node](https://railpack.com/languages/node/) and [healthchecks](https://docs.railway.com/deployments/healthchecks).
2. Use the permanent frontend origin listed above for both WEB_ORIGIN and CORS_ORIGINS, without a trailing slash. If the domain changes, correct the origin settings before acceptance. Connect Railway source only when the database is ready. Require /ready and the authenticated MCP check below to pass before routing web traffic.
3. Vercel → Import Git repository. Select main, Next.js, [Node 24.x](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), root apps/web, [include source outside the root](https://vercel.com/docs/monorepos/monorepo-faq), install `cd ../.. && npm ci --include=dev`, build `npm run build` from apps/web, default Next.js output. Set only WEB_ORIGIN and BACKEND_ORIGIN on Production before the first build. Enable Fluid Compute. Do not add a rewrite to the backend. Restrict preview and automatic deployments. Verify the production URL matches WEB_ORIGIN.

## Verification after approval

These commands require a real public deployment. Replace the hostname first. No token is printed. An unauthenticated MCP request should return 401. The authenticated check creates a fresh evaluation identity, so run it only after the empty-database verification and permission for a production smoke test.

```powershell
$env:CHECK_ORIGIN='https://<railway-host>'
curl.exe -fsS "$env:CHECK_ORIGIN/health"
curl.exe -fsS "$env:CHECK_ORIGIN/ready"
curl.exe -sS -o NUL -w "%{http_code}" -X POST "$env:CHECK_ORIGIN/mcp"
```

```powershell
@'
import {connectCommerce} from './apps/server/src/mcp/client.ts'
import {inputs} from './apps/server/src/mcp/contracts.ts'
let client
try {
  const base = new URL(process.env.CHECK_ORIGIN)
  if(base.protocol!=='https:' || base.origin!==process.env.CHECK_ORIGIN)throw Error()
  const r=await fetch(new URL('/api/eval/token',base),{method:'POST',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({city:'Pune',diet:'veg',allergens:[]})})
  if(r.status!==200)throw Error()
  client=await connectCommerce(new URL('/mcp',base),(await r.json()).token)
  const names=client.tools.map(t=>t.name).sort()
  if(names.length!==8 || names.join()!==Object.keys(inputs).sort().join())throw Error()
  if(!(await client.call('view_cart',{})).ok)throw Error()
  console.log('Authenticated MCP discovery and cart read passed')
} catch {console.error('MCP verification failed');process.exitCode=1}
finally {await client?.close().catch(()=>{})}
'@ | node --import tsx --input-type=module -
```

Check the public web origin in a clean browser. Inspect cookie flags without recording values. Verify wrong-origin mutations are rejected, the chat stream delivers tool events progressively, and order events reconnect using Last-Event-ID. Test logout, ordinary and separate high-value approvals only with permission for isolated simulated purchases. Confirm an unauthorized origin cannot initialize MCP. Do not record browser traces containing credentials.

## Availability and cost constraints

- [Railway Free](https://docs.railway.com/pricing/free-plan) sleeps after 5–10 minutes without outbound traffic. Current published limits include 0.5 GB RAM and a monthly $5 usage allowance. Exhaustion stops the service. Confirm the account permits outbound HTTPS and PostgreSQL. A trial alone is too short. For consistently low cold-start latency consider [Hobby](https://docs.railway.com/pricing/plans) with serverless disabled, only after explicit billing approval.
- [Neon](https://neon.com/pricing) lists 100 CU-hours per project on Free. Continuous 0.25 CU for a 31-day month uses 186 CU-hours. Keep scale-to-zero enabled. The scheduler checks persisted deadlines at startup, after placement and on tracking subscription, sleeping when no orders are pending. Do not poll /ready continuously. Check cold starts, storage, credits and expiry dates regularly.
- [Vercel Hobby terms](https://vercel.com/legal/terms) require personal or non-commercial use. Confirm eligibility and quotas before selection. With [Fluid Compute](https://vercel.com/docs/functions/limitations) the gateway's 75 s route budget fits the 300 s limit. The gateway aborts upstream after 65 s. Order streams close after 40 s with comments every 2.5 s. Do not add buffering, caching or compression middleware. Railway documents [5 minutes idle and 15 minutes active](https://docs.railway.com/networking/public-networking/specs-and-limits). Chat progress is application-generated. Test real first-event latency through both edges.
- The planner shares an 18 s deadline across up to two inference attempts. No retry on 429 or commerce writes. Six sequential tool calls with 12 s individual timeouts can exceed the HTTP gateway deadline. Reconcile interrupted mutations from stored state. The public evaluation route and provider quotas need monitoring. Keep billing unchanged. Monitor availability through the required service window and do not assume a free tier guarantees uptime.
