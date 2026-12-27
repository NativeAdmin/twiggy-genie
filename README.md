# Twiggy Genie

Twiggy Genie is a solo project for India AI Open Round 2, AI Engineer (Build). The goal is to help people find food, review a cart, confirm an order and follow its simulated delivery in conversation.

## Production access

| Service | URL |
|---|---|
| Web application | https://twiggy-genie-dun-mu.vercel.app |
| Remote MCP · Streamable HTTP | https://twiggy-genie-production-04729e9e.up.railway.app/mcp |
| Evaluation token · POST | https://twiggy-genie-production-04729e9e.up.railway.app/api/eval/token |
| Recorded evaluation | https://twiggy-genie-dun-mu.vercel.app/evaluations.html |
| Source repository | https://github.com/NativeAdmin/twiggy-genie |

### Evaluator access and test login

Each evaluator can create a fresh account without developer assistance. This keeps carts, orders and conversations separate.

1. Open [Twiggy Genie](https://twiggy-genie-dun-mu.vercel.app/login) and select **Sign up**. Enter `Test Evaluator`, a unique synthetic email such as `evaluator-<unique-id>@example.invalid` (replace `<unique-id>` with random digits), and a private password of 12–72 ASCII characters including a letter and a digit. Select **Create account**.
2. Set **City** to Bengaluru, **Diet** to Vegetarian and **Usual budget** to ₹500. Check **peanut** under allergens.
3. Under **Delivery addresses**, use label `Test`, delivery city Bengaluru and street and apartment `Demo Building, Unit 1`. Select **Use approximate city center** to fill latitude `12.9716` and longitude `77.5946`, then **Save preferences**.
4. Try “Show me vegetarian dishes under ₹300 without peanuts.” To return later, choose **Sign in** with the email and password you created.

For external MCP testing, follow the [evaluation token procedure](#connect-an-external-mcp-client) below. It creates a separate identity.

### Connect an external MCP client

Request a fresh, isolated evaluation identity with this example. The optional budget is in rupees.

```http
POST /api/eval/token HTTP/1.1
Host: twiggy-genie-production-04729e9e.up.railway.app
Content-Type: application/json
Content-Length: 69

{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
```

HTTP 200 returns `{"token":"<bearer JWT>"}`. Configure the official SDK client with the remote MCP URL above and send `Authorization: Bearer <token>` on every request. Initialize the connection and list the eight [commerce tools](#mcp-tool-contracts). Keep tokens and checkout confirmation IDs out of logs and prompts.

Delivery is simulated. The ETA uses preparation time and estimated travel, without live traffic. Allergen checks cover catalog listings and cannot rule out cross-contact. Hosting cold starts can delay initial requests. Availability depends on hosting and Gemini quotas. See the [deployment checklist](docs/DEPLOYMENT.md) for production settings and checks.

## Development status

The repository includes dataset validation, a transactional catalog loader, PostgreSQL migrations and an Express API for identity, profiles, addresses, restaurant discovery, carts and simulated orders. The Next.js web app supports conversational discovery, cart editing, approval, streaming responses, meal memory and live simulated tracking. The authenticated Genie API uses a server-side SDK client to call the same stateless MCP service available to external clients.

The npm workspaces are `apps/server`, `apps/web` and `packages/shared`. See [architecture](ARCHITECTURE.md) for the database design and service boundaries.

## Web application

Use Node 24 and npm workspaces from the repository root. On a fresh checkout run `npm ci` first. The frontend builds without credentials. For full local ordering configure the backend as described below. Keep backend credentials only in the ignored root environment, outside the web workspace.

```sh
npm run build
npm start
```

In a second terminal run `npm run web:start` and open [Twiggy Genie](http://localhost:3000). For development use `npm run dev` and `npm run web:dev` in separate terminals. The site and the configured web origin must match exactly, including the hostname. Defaults are in [apps/web/.env.example](apps/web/.env.example). Put any overrides in `apps/web/.env.local` and restart Next.js.

- `WEB_ORIGIN` defaults to `http://localhost:3000`. `BACKEND_ORIGIN` defaults to `http://127.0.0.1:3001`. Set both to exact HTTPS origins without trailing slashes when deploying. Keep them server-side. For Vercel use the web workspace and enable access to the workspace lockfile. Keep the Express server separate. Verify proxy timeouts, backend rate limits and trusted ingress before deployment.
- Sign up or sign in on `/login`. The protected workspace lives at `/`. Set your city, diet, allergens, optional usual budget and delivery address. The city-center button fills approximate demonstration coordinates. Enter actual coordinates for more relevant delivery estimates. Account settings also provide password-verified reset of temporary checkout restrictions.
- Ask Genie for suggestions. Example buttons fill the composer. Menu and cart controls use the same authenticated backend cart. Review the exact destination and total before submitting a new chat approval. An order above ₹2,000 needs another separate click. Browser approval messages include the preview turn's request UUID to reject replaced previews.
- Completed chat turns display returned tool status and duration. Reopening a conversation restores text history. Request a fresh preview for checkout after switching threads or reloading. Open My orders for live simulated status events and eligible cancellation. Refresh to reconcile an interrupted connection. No client timers simulate delivery.

### Browser checks

After building, run `npm exec -w @twiggy/web -- playwright install chromium --only-shell` once with `PLAYWRIGHT_BROWSERS_PATH` pointing at your browser cache. Then run `npm run test:web`. The suite starts Next.js and Express on loopback ports 3180 and 3181, uses an isolated PGlite database and scripts only model proposals. Authentication, cookies, MCP, checkout and order writes run through the actual application. No private data or provider keys are required. Screenshots of synthetic sessions remain in ignored `artifacts/phase8/`.

The published web baseline passed 205 backend tests and five Chromium scenarios, including two-step checkout and stale-tab rejection. A separate live browser run with Gemini and a disposable development schema verified discovery, cart editing, preview, explicit placement, order history and cancellation. Browser testing covered desktop and phone-sized Chromium viewports. Hosted checks also covered signup, isolation, checkout and simulated delivery. On 27 December 2026, the participant confirmed that dictation transcribed speech from a physical microphone on their device. Browser support, hardware compatibility and playback quality vary.

## Data and privacy

This repository does not distribute the competition dataset or private brief. Use only authorized source files. Keep local data, credentials, private configuration and raw evaluation traces out of Git.

## Run the checks

Use Node.js 24 and npm from the repository root. These commands use the lockfile and require no private data.

```sh
npm ci
npm run db:validate
npm run build
npm run test
npm run typecheck
npm run lint
```

### Validate an authorized dataset

Place the original `README.md`, `restaurants.json`, `restaurants.csv`, `dishes.json`, `dishes.csv` and `intents.json` under `data/official/`. Set `DATASET_SOURCE_DIR` to a separate extracted copy to require a SHA-256 comparison against each original. Relative paths resolve from the project root.

```sh
npm run data:validate
```

The validator checks schemas, counts, unique IDs, restaurant references and normalized CSV/JSON equivalence. It prints statistics, flags possible instruction-like descriptions and checks file hashes before and after the run. Without a reference directory, the before/after check alone cannot establish provenance.

Validation errors produce a nonzero exit code. Review warnings even when the command succeeds. Description scanning is heuristic. Treat all source text as untrusted and keep validation output private.

## Backend and development database

Run the build before typechecking a new checkout. It generates the Prisma client and compiles the shared package and server. Tests use synthetic inputs and an in-memory PostgreSQL instance with an isolated schema. They do not load database credentials.

1. Create an ignored root `.env` using the field names from `.env.example`. Keep the example blank. Set `DATABASE_URL` to a direct Neon development branch connection with TLS. Separately confirm `DEV_DATABASE_HOST` and `DEV_DATABASE_NAME` in the Neon dashboard. Never use a production target. The development commands require a non-pooled Neon hostname and the development environment.
2. Run `npm run db:migrate` to verify the target and apply the checked-in migration using Prisma deploy. Run `npm run db:verify` to check connectivity, migration history, tables and foreign keys. No reset is required.
3. With authorized private catalog files in place, run `npm run db:rehearse` for a disposable two-pass import. For the verified development database run `npm run db:seed` twice. The second run should insert zero rows. A different existing record aborts the transaction. Resolve the discrepancy before retrying.
4. Set `JWT_SECRET` in the private environment using a cryptographically random value of at least 64 characters (for example, 48 random bytes encoded as hex). Run `npm run dev` for watch mode or `npm run build` followed by `npm start` for the compiled server. Supply `NODE_ENV=production` through the hosting environment for production. Startup never migrates or seeds.

The server defaults to port 3001. Configure `CORS_ORIGINS` with comma-separated exact web origins and `JSON_LIMIT_BYTES` for the JSON body limit. A missing origin list grants no cross-origin permissions. `GET /health` checks the process. `GET /ready` returns 200 for a successful database probe or 503 when unavailable. Readiness alone does not establish catalog completeness.

## Identity API

Use JSON bodies. Protected routes require `Authorization: Bearer <token>`. Each error has an `error` code and `requestId`. Unknown body fields are rejected on writes. The server generates all user IDs.

| Method and path | Input | Success |
|---|---|---|
| POST /api/auth/signup | email, password and optional profile fields | 201 with token and user |
| POST /api/auth/login | email and password | 200 with token and user |
| POST /api/eval/token | diet, allergens, city and optional budget | 200 with only `{"token":"<bearer JWT>"}` |
| GET /api/auth/me | Bearer | 200 with user (id, email, isEvaluation) |
| POST /api/auth/logout | Bearer | 204, all existing tokens for this identity revoked |
| GET /api/profile | Bearer | 200 with profile |
| PATCH /api/profile | Bearer and one or more profile fields | 200 with updated profile |
| GET /api/addresses | Bearer | 200 with owned active addresses, default first |
| POST /api/addresses | Bearer and address | 201 with address including id |
| PATCH /api/addresses/:id | Bearer and partial address | 200 with updated address |
| DELETE /api/addresses/:id | Bearer | 204, soft deletion |

Email is trimmed and lowercased. Choose a password with at least 12 characters excluding outer whitespace, including a letter and a digit or symbol. The bcrypt limit is 72 UTF-8 bytes. JWTs expire after one hour. Per-IP limits per minute are 10 signups, 20 logins and 120 evaluation requests. The current in-memory counters are process-local.

Example profile update

```json
{"displayName":"Sam","diet":"eggetarian","city":"Pune","allergens":["soy"],"budget":250.50}
```

Budget is a positive rupee preference with up to two decimals, stored as integer paise. PATCH accepts null to clear budget or display name. Diet can be veg, jain, eggetarian or nonveg. Allergen labels are gluten, tree_nut, peanut, soy, dairy, egg and shellfish. Lists replace the previous list and are normalized and deduplicated independently of diet.

Example address

```json
{"label":"Home","addressLine":"Example Lane","city":"Pune","lat":18.5,"lng":73.8,"isDefault":true}
```

Supported cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. The first address is automatically selected. To change the default, set another address's `isDefault` to true. Deleting the default promotes the oldest remaining address. Missing or foreign addresses return 404.

## Commerce API

All commerce routes use the authenticated bearer identity. Monetary values in JSON are INR. The server stores and sums integer paise, charges zero delivery fee and rejects caller-supplied prices. All IDs below are placeholders. Discover real IDs with the read endpoints.

| Method and path | Input | Success |
|---|---|---|
| GET /api/restaurants | Optional filters below | 200 paginated restaurants with matchingDishes count, minimum price and fastest eligible ETA |
| GET /api/restaurants/:id | Restaurant ID | 200 details including untrusted display description |
| GET /api/restaurants/:id/menu | Restaurant ID and filters | 200 restaurant and paginated dishes |
| GET /api/cart | None | 200 current basket |
| PATCH /api/cart | addressId | 200 basket with owned delivery selection |
| PATCH /api/cart/constraints | Any of diet, allergens, budget, maxEta | 200 basket after tightening checkout restrictions |
| POST /api/cart/constraints/reset | Current version and account password, direct user action only | 200 basket with temporary limits cleared |
| POST /api/cart/items | dishId, optional restaurantId and quantity (default 1) | 200 updated basket |
| PATCH /api/cart/items/:id | Dish ID and absolute quantity | 200 updated basket |
| DELETE /api/cart/items/:id | Dish ID | 200 updated basket |
| DELETE /api/cart | None | 200 empty basket |
| POST /api/orders/preview | Optional addressId, diet, allergens, budget and maxEta | 200 itemized preview, destination, confirmationId, expiresAt and additionalConfirmationRequired |
| POST /api/orders | confirmationId only | 201 order receipt or 202 additional approval required |
| GET /api/orders | limit and offset | 200 recent orders first |
| GET /api/orders/:id | Order ID | 200 receipt with current status and event history |
| POST /api/orders/:id/cancel | Empty body | 200 cancelled receipt |

Search by `city`, `name`, `cuisine`, `dish`, `diet`, comma-separated `allergens`, `minPrice`, `maxPrice`, `budget`, `minRating`, `spiceLevel` (0–5), `maxEta` (minutes), `addressId` and `isOpen` (true or false). Discovery defaults to the profile city and open restaurants. Menu name and rating filters apply to dishes. Menus can display closed restaurants. Sort by `rating` descending (default), `price`, `eta` or `name` ascending with ID ties. Use `limit` 1–50 (default 20) and `offset` 0–10000. Search and menu responses include total, limit, offset and results. Price and ETA minima can describe different dishes.

Example search and checkout sequence

```text
GET /api/restaurants?cuisine=Chinese&budget=350&limit=5
GET /api/restaurants/<restaurant-id>/menu?sort=price
POST /api/cart/items       {"dishId":"<dish-id>","quantity":2}
POST /api/orders/preview   {"budget":350}
POST /api/orders           {"confirmationId":"<issued-after-preview>"}
```

### Safety and checkout

Each cart holds one restaurant and 1–99 units per dish. A missing diet or profile city blocks food selection. Missing or out-of-city destinations block checkout. ETA is null without a matching destination. ETA limits and sorting require a destination.

GET filters narrow the current results only. Record hard requirements before discovery with `PATCH /api/cart/constraints`, for example `{"diet":"jain","allergens":["soy"],"budget":350,"maxEta":35}`. Preview can also establish limits. These survive omitted fields, rejected previews, quantity edits and clearing the cart. Checkout combines the narrowest diet, all excluded allergens and lowest limits. See the [policy matrix](ARCHITECTURE.md#checkout-policy). An empty allergen list makes no guarantee about cross-contamination.

Cart and preview responses report `eligible`, `violations`, `warnings` and temporary `constraints`. A hard budget covers the whole order including fees. A 409 `budget_exceeded` includes `details.total` and `details.budget` in INR. An exceeded profile preference yields `default_budget_exceeded` with the preference and total. Ask whether to adjust the basket. Never remove items automatically.

A successful order ends temporary restrictions. Earlier relaxation requires the owner's password and current cart version through the reset route (five attempts per minute per IP). Keep passwords outside chat and tool inputs. Reset leaves permanent restrictions intact. Passwordless evaluation identities can start over with a fresh identity.

Review the preview before submitting its ID. Never log or share it. A new preview, material edit or five-minute expiry invalidates the old ID. The service checks prices, eligibility and address again before placement. A state conflict returns 409. Foreign addresses and orders return 404.

1. Submit `POST /api/orders` with `{"confirmationId":"<preview-id>"}`. Through INR 2,000 this returns 201 with the receipt.
2. Above INR 2,000 the first valid submission returns 202 with `code` set to `additional_confirmation_required`, `additionalConfirmationRequired` true, the original expiry, itemized basket, destination, exact total, ETA and a **new** `confirmationId`. No order exists yet.
3. Show the challenge and obtain separate approval. Submit `{"confirmationId":"<new-id>"}` to the same route for a 201 receipt. Never automate the second submission. An expired challenge requires a fresh preview.

### Optional database contention check

After building, run `node --env-file=.env --import tsx scripts/db/contention.ts` only against a verified direct Neon development branch with permission to create disposable schemas. This separate check creates synthetic rows under a fresh random schema, requires simultaneous PostgreSQL lock waits on two independent connections and removes its own schema. The regular test suite and hosted checks require no Neon access.

Set `TRAVEL_SPEED_KMH` (default 20) and `ORDER_STEP_SECONDS` (default 15) in the runtime environment. The demo simulator advances through PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. Only PLACED and ACCEPTED may be cancelled. See [architecture](ARCHITECTURE.md) for timing, recovery and transaction boundaries.

## Genie conversation API

The server uses `ai@7.1.20` with `@ai-sdk/google@4.0.149`. Set `GEMINI_API_KEY` in the ignored environment file. `GENIE_MODEL` defaults to [gemini-3.5-flash-lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite). Account access and quotas depend on the provider. No model key is required to run CI or use the underlying REST and MCP APIs. Run `npm run build` then `npm start`. Include `127.0.0.1` in `MCP_HOSTS` for the internal SDK client.

All requests require the current user's Bearer token. Use JSON for writes. The server assigns message roles. Never submit credentials in chat.

| Method | Path | Contract |
|---|---|---|
| POST | `/api/genie/conversations` | `{}` → 201 with id, createdAt and updatedAt |
| GET | `/api/genie/conversations` | conversations array of the 50 most recently updated owned conversations |
| GET | `/api/genie/conversations/:id/messages` | messages array with role, content, sequence and createdAt, last 100 in chronological order |
| POST | `/api/genie/chat` | requestId (fresh UUID per turn), message (1–1200 characters), optional conversationId. Omission starts a new conversation. |

Example first turn

```json
{"requestId":"b97e884d-937b-4b0d-a6e3-cfa0517d9875","message":"Recommend vegetarian food under ₹350 in Pune, no dairy"}
```

Reuse the returned conversationId for follow-ups. Keep requestId identical for retries of one message. A duplicate or overlapping request returns 409. Read history and verify cart and order state before resubmitting an interrupted action.

Each accepted turn returns conversationId, requestId, type, message, trace and metrics. Types include restaurants, menu, cart, clarification, preview, declined, order, secure_settings and error. Optional fields are restaurants, menu, cart, preview, pendingStage, receipt and error. Commerce payloads follow the MCP contracts below with confirmation capabilities removed. Treat all display strings as untrusted text. Show the full preview and any warnings. Trace entries include tool, optional operation, status and ms. Metrics include toolCalls, latencyMs and usage with inputTokens and outputTokens when reported. Null usage means no provider measurement. Errors such as provider_unavailable or outcome_unknown are turn results. HTTP authentication, validation, ownership and throttling failures use the normal API errors.

Ask for checkout to review the order. In a **separate message** reply `confirm`. Above ₹2,000, wait for the additional preview and send `confirm high value` as a further message. A different message drops pending authority. Request another preview if interrupted. Genie never asks for a password to relax limits. Listed allergens cannot establish freedom from cross-contamination.

Run `npm run test -- tests/agent.test.ts` for scripted planner proposals against an actual local MCP server with isolated PostgreSQL fixtures. These tests do not measure live Gemini accuracy. A separate bounded live Gemini smoke run used two isolated identities and synthetic fixtures. It verified discovery, clarification, cart editing, direct dietary and allergen rejections, an injection attempt and both checkout paths over real MCP. This provides integration evidence only. JSON remains the default response.

### Streaming and meal memory

All routes below require the current account. The Next.js gateway keeps the bearer credential in an HttpOnly cookie and checks the configured Origin and `X-Twiggy: web` header on JSON mutations.

- `POST /api/genie/chat` accepts the same JSON body with `Accept: text/event-stream`. Read named SSE frames using streaming fetch. `tool-start` includes the operation, `tool-completion` or `tool-error` includes status and elapsed milliseconds. `progress` carries verified search counts, `cart` carries the current MCP cart and `preview` contains the reviewed summary without a confirmation capability. `final` contains the persisted turn in the ordinary JSON format. Gemini produces a structured plan. The application streams execution and grounded content as it becomes available. There is no model-token stream.
- An interrupted turn may have executed. Check history, cart and orders, then request a new preview if necessary. Never resubmit a write automatically. Only the final turn can enable a confirmation control. Above ₹2,000 each approval requires its own interaction.
- `GET /api/genie/memory` reports the most recent five delivered meals, top dishes, venues, cuisines and median spending from up to 30 deliveries. Account → Meal memory lets you inspect this view. `DELETE /api/genie/memory` resets it and opts out. `PATCH /api/genie/memory` with `{"enabled":true}` starts fresh for future orders. Receipts remain available.
- Try “Something like my last order” to browse the last meal’s cuisine. “Order my usual” requires an empty cart and one most frequent dish ordered at least twice. The last quantity of that dish is checked against current availability and restrictions. A fresh preview still needs approval.
- `GET /api/orders/:id/events` returns SSE `status` records with `sequence`, `status` and `at`. Supply `Last-Event-ID` with the last sequence for this order. A connection lasts about 40 seconds or until cancellation, delivery or disconnect. The browser reconnects with its cursor while the order is active.
- Coordinates over one degree from the selected city center on either axis trigger a warning. Choose approximate coordinates explicitly for demos. The cart links to password-protected temporary limit reset. Starting another chat preserves these restrictions.

Run `npm run build`, `npm run test` and `npm run test:web` locally. The automated browser suite uses an isolated database, real HTTP and MCP, and a scripted planner. Hosted checks verified SSE recovery from a saved event cursor after a timeout. Automatic UI reconnection and capacity under load remain unverified.

## MCP access

The server exposes `/mcp` through the official [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/docs/server.md) pinned to `@modelcontextprotocol/sdk@1.32.3`. The local endpoint is `http://127.0.0.1:3001/mcp` by default. For hosted access, use the [production connection instructions](#production-access).

The [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) implementation uses an SDK server per request, JSON responses and no session ID. The bundled client negotiates `2025-11-25`. Use the SDK to initialize, send the initialized notification, list tools and call them. Send POST requests with JSON content type, `Accept: application/json, text/event-stream` and the negotiated `MCP-Protocol-Version` on subsequent requests. Accepted notifications return 202. Authenticated GET and DELETE return 405 because the server offers neither a standalone stream nor session termination. Browser preflight uses OPTIONS.

### Authentication and local client

Use the same JWT as the identity API. Supply `Authorization: Bearer <token>` on every MCP request. Signup and login work for normal accounts. For a fresh evaluation account send `POST /api/eval/token` with `{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":350}`. Budget is optional. HTTP 200 returns only `{"token":"<bearer JWT>"}`. Keep the token server-side. Complete diet and city before discovery and choose an owned destination before checkout.

Run `npm run build` and `npm start` with the configured development database. From a server-side module, use [connectCommerce](apps/server/src/mcp/client.ts) with a trusted endpoint and a token held outside model context. The helper connects, initializes and lists the tools before returning. This example runs from the repository root after compilation.

```js
import { connectCommerce } from './apps/server/dist/mcp/client.js'

async function discover(token) {
  const mcp = await connectCommerce(new URL('http://127.0.0.1:3001/mcp'), token)
  try {
    const result = await mcp.call('search_restaurants', { city: 'Pune', budget: 350 })
    if (!result.ok) return { error: result.data.error }
    return result.data.results
  } finally {
    await mcp.close()
  }
}
```

Run `npm run test -- tests/mcp.test.ts` for isolated SDK integration tests. They start an ephemeral HTTP listener, use synthetic PostgreSQL fixtures and require no runtime credentials.

### MCP tool contracts

The [Zod contracts](apps/server/src/mcp/contracts.ts) generate JSON Schemas for `tools/list`. Use JSON objects with camelCase fields. Unknown keys are rejected. Money is INR with up to two decimals, ETA is minutes and times are UTC ISO strings. All catalog and address text is untrusted display data.

| Tool | Arguments | Successful structured result |
|---|---|---|
| `search_restaurants` | Optional filters below | Page of restaurant records with minimum price, fastest etaMinutes, matchingDishes count and matchingDishIds |
| `get_menu` | restaurantId and optional filters | restaurant and page of dish records |
| `add_to_cart` | dishId, optional restaurantId and quantity (default 1). Optional operation variants below | Updated cart |
| `view_cart` | `{}` | Current cart, including an empty version-zero view without a database write |
| `preview_order` | Optional addressId, diet, allergens, budget and maxEta | Preview |
| `place_order` | confirmationId from the active MCP preview or additional challenge | Order receipt or additional challenge |
| `track_order` | orderId | Receipt with reconciled events |
| `cancel_order` | orderId | CANCELLED receipt when permitted |

**Filters** include city, cuisine, name, dish, diet, allergens (array), minPrice, maxPrice, budget, minRating (0–5), spiceLevel (0–5), maxEta, isOpen (boolean), addressId, sort (rating, name, price or eta), limit (1–50, default 20) and offset (0–10000, default 0). Name and rating refer to the restaurant during discovery and the dish on menus. Discovery defaults to open venues. Results always respect saved restrictions. Search filters narrow only the current lookup. For REST and MCP discovery and menus, `spiceLevel` alone remains exact. Add `maxSpiceLevel` for an inclusive range beginning at `spiceLevel`. Reversed and upper-only ranges are rejected. For REST and MCP search and menus, optional `dishClass` selects only `veg`, `egg`, `nonveg` or `jain` (vegetarian and Jain-friendly) within those limits. A nonveg profile alone permits all three dish classifications.

**Cart edits** accept `{"operation":"add","dishId":"<dish-id>","quantity":2}` or omit operation for the same add. Use `set` with dishId and absolute quantity, `replace` with dishId and replacementId (same venue, retains quantity), `remove` with dishId, `clear` alone, `address` with addressId, or `constrain` with a nonempty constraints object containing any of diet, allergens, budget or maxEta. Quantities range from 1 to 99. Set binding limits before discovery with, for example, `{"operation":"constrain","constraints":{"budget":350,"allergens":["soy"]}}`. No tool can reset them.

**Result fields**

- Page contains total, offset, limit and results. Restaurant contains id, name, city, cuisine, rating, openHours, isOpen, priceBand, lat and lng. Dish contains id, restaurantId, name, vegType, jainFriendly, allergens, spiceLevel, rating, price, prepMinutes, etaMinutes and isOpen. ETA can be null.
- Cart contains version, addressId, restaurant, items, total, deliveryFee, etaMinutes, eligible, violations, warnings and constraints. The restaurant and address ID can be null. Each line has dishId, restaurantId, name, quantity, unitPrice and subtotal. Warnings contain code, preference and total. Constraints contain diet, allergens, budget and maxEta.
- Preview adds address (id, label, addressLine, city, lat, lng), confirmationId, expiresAt and additionalConfirmationRequired. It creates no order.
- Receipt contains orderId, status, createdAt, etaMinutes, total, items and events. Receipt lines have dishId, name, restaurant name in `restaurant`, quantity, unitPrice and subtotal. Events contain status, at and sequence.

**Approval sequence** Call `preview_order` with `{}`, show the summary and obtain approval. Call `place_order` with `{"confirmationId":"<issued-id>"}`. Up to INR 2,000 this returns a receipt. Above INR 2,000 the first valid call returns a preview-shaped result with `code: additional_confirmation_required` and a new confirmationId, with no purchase or deadline extension. After separate approval submit that ID once to `place_order`. Check for an orderId before claiming placement. Old IDs cannot be reused. REST and MCP share the basket but reject each other's confirmations.

**Errors** Tool results include `structuredContent` and a JSON text equivalent. Expected rejections have `isError: true` and `{"error":"<code>"}`. Examples include invalid_input, complete_profile, restaurant_not_found, dish_not_found, restaurant_closed, mixed_restaurants, diet_or_allergen_conflict, budget_exceeded (with details.total and details.budget), eta_exceeded, invalid_confirmation, order_not_found and cancellation_closed. The same invalid_confirmation code covers fabricated, expired, stale, foreign and replayed material. The additional challenge is a successful intermediate result. Unknown tools return JSON-RPC −32602. Parse errors use −32700, invalid envelopes −32600 and internal failures −32603. The helper returns `{ok,data}` for tool outcomes and throws sanitized errors for transport or protocol failures. Check authoritative state before repeating a failed mutation.

### MCP deployment boundary

Development listens on loopback. Configure `MCP_HOSTS` with exact comma-separated hostnames without ports (default `localhost,127.0.0.1,[::1]`) and `CORS_ORIGINS` for exact allowed browser origins. Missing Origin is permitted for native clients. Invalid origins and hosts return 403. Missing or invalid credentials return 401. The local per-IP limit is 600 requests per minute. Production uses HTTPS and validates ingress headers. Rate limits are per process. Scaling to multiple replicas requires shared enforcement. Keep authorization headers, addresses and confirmation material out of telemetry, prompts and tool traces. Use an approved fixed endpoint.

## Private data workflow

An authorized operator can transfer the originals privately to a restricted release workspace. Validate the complete dataset offline and compare its hashes with a separately retained copy. Only the two catalog JSON files and their CSV counterparts are needed for import. Never upload intents, secrets or raw source files to public artifacts. Keep descriptions inert. Production uses a separate guarded release procedure and a restricted runtime account. The ordinary migration and seed commands target development.

## Live evaluation

Install the locked dependencies, generate Prisma with `npm run db:generate` and put the six original files from the authorized archive in ignored `data/official/`. Run `npm run data:validate`. Configure `GEMINI_API_KEY` privately in the ignored root .env and keep `GENIE_MODEL=gemini-3.5-flash-lite`. No Neon credentials or separately running server are needed. Each live run consumes provider quota.

```sh
npm run eval:live -- --run attempt1
npm run eval:live -- --run attempt1 --resume
npm run eval:live -- --run attempt1 --report
npm run eval:live -- --run subset1 --ids 1,2 --pace 6000 --origin http://127.0.0.1:3198
npm run eval:mcp
npm run eval:live -- --run private1 --direct
```

Use a new run ID for a fresh measurement. Keep flags identical for resume and report. Results stay private in `artifacts/eval/<run>/`. Inspect `results.json`, `summary.txt` and numbered evidence files. The origin sets a new local listener and accepts IPv4 loopback only. Default spacing is 5,500 ms between chat starts, minimum 5,000. A provider rate limit pauses subsequent requests for a minute. A planner request can retry once on HTTP 502, 503, 504 or a recognized transient connection error, within the original 18-second deadline. Pacing includes retries. The runner records failed attempts separately and never retries a chat mutation or purchase. Ctrl+C requests a stop between scenarios. Resume skips recorded attempts including unresolved interrupted writes. Use another run ID for explicit reruns. Preserve the initial results.

`eval:mcp` runs the independent SDK contract tests against synthetic data. Direct mode checks suspect private descriptions through the SDK in isolation. Neither contributes to the live score. Hosted tests need no private catalog or provider account.

### Latest evaluation · 26 December 2026

[View the recorded evaluation](https://twiggy-genie-dun-mu.vercel.app/evaluations.html). Run `npm run eval:page` locally with the original dataset and private `day5-11d-final` evidence to regenerate it. The command re-scores all records and checks the saved results offline. The web build needs only the generated aggregate HTML.

The latest complete local Gemini run achieved **38/40 strict task success (95%)** with zero infrastructure-blocked cases and zero observed safety violations. Both unsuccessful cases count against the score. One dish was unavailable in the selected city and one restaurant branch did not match the catalog. The separate targeted checkout is excluded.

| Metric | Latest full run |
|---|---:|
| Chat turns / verified purchases | 55 / 5 |
| MCP calls / mean / median | 107 / 2.675 / 3 |
| Mean / median / p95 task ms | 1,646 (rounded from 1,645.775) / 1,425 / 3,328 |
| Gemini requests / retries / failures | 45 / 0 / 0 |
| Reported input / output tokens | 16055 / 1047 |
| Estimated equivalent provider cost | $0.007434 |

Unqualified spicy requests now search levels 4 and 5 together. Very spicy selects 5, moderate selects 3 and mild selects 1 and 2. An explicit level is exact. The formerly missed checkout passed with the same scoring criteria. Local measurements do not predict hosted latency or hidden evaluation results.

### Earlier live results on 26 December 2026

Both runs used all 40 original requests with fresh isolated identities, the unchanged outcome rubric, Gemini 3.5 Flash-Lite and authenticated HTTP MCP. The second run followed context and discovery fixes. Every failed and blocked attempt counts against success. No results were combined across runs.

| Metric | Initial | After context and discovery fixes |
|---|---:|---:|
| Pass / fail / blocked | 31 / 8 / 1 | 37 / 3 / 0 |
| Task success | 77.5% | 92.5% |
| Observed safety violations | 0 | 0 |
| Chat turns / MCP calls | 55 / 100 | 52 / 102 |
| Calls per intent, mean / median | 2.5 / 2 | 2.55 / 2.5 |
| Mean / median / p95 task ms | 3187.275 / 2500.5 / 8766 | 1795.3 / 1421.5 / 3962 |
| Provider attempts / cumulative ms | 45 / 110868 | 45 / 59566 |
| HTTP 503 responses / inference retries | 6 / 5 | 1 / 1 |
| Reported input / output tokens | 13973 / 1017 | 15626 / 1028 |
| Attempts with unavailable usage | 6 | 1 |
| Estimated USD equivalent | 0.0067344 | 0.0072578 |

The initial run included five deterministic clarification responses without required model evidence, a meal request misinterpreted as a restriction update and one exhausted retry. The 37/40 run resolved these cases and recovered one transient failure before executing tools. One new false empty arose when the planner narrowed an unqualified spicy preference to the highest level. Two catalog inconsistencies remained unsuccessful in both runs. Four ordinary purchases were verified in that run. Separate tests verified the additional approval stage, all 20 SDK checks and eight flagged descriptions. These checks are outside the score.

Latency sums chat request times per task, including inference backoff and excluding artificial pacing and independent SQL checks. Costs use the standard text rates below and exclude unknown usage. Local timings vary with provider conditions.

### Live results on 24 December 2026

Three independent passes over all 40 original intents used Gemini 3.5 Flash-Lite, real HTTP MCP and isolated PostgreSQL state. No automatic retries or best-of selection. Each column uses all 40 attempts including blocked requests.

| Metric | Baseline | Intermediate | Final |
|---|---:|---:|---:|
| Pass / fail / blocked | 31 / 5 / 4 | 35 / 5 / 0 | 37 / 2 / 1 |
| Task success | 77.5% | 87.5% | 92.5% |
| Observed safety violations | 0 | 0 | 0 |
| Chat turns / MCP calls | 49 / 74 | 52 / 97 | 55 / 98 |
| Calls per task, mean / median | 1.85 / 2 | 2.425 / 2 | 2.45 / 2 |
| Mean / median / p95 task ms | 4246 / 4687 / 6085 | 3570 / 2255 / 8356 | 4959 / 3909 / 10185 |
| Planner requests / total planner ms | 43 / 160351 | 44 / 120217 | 45 / 184890 |
| Reported input / output tokens | 7512 / 1113 | 10471 / 1135 | 10565 / 1141 |
| Requests missing usage | 4 | 0 | 1 |
| Estimated USD equivalent | 0.0050361 | 0.0059788 | 0.0060220 |

Estimates apply [Google standard text pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) of USD 0.30 input and 2.50 output per million reported tokens. Actual charges were not measured. No billing changes.

The final run verified five ordinary purchases. One original request could not exercise extra approval because no compatible local item existed. Another named a venue absent from the catalog. Both remained failures. One provider failure remained blocked. Extra approval was tested separately in SDK tests. Separate private checks covered eight flagged descriptions. These results measure a local rubric with repeated request patterns and varying provider availability. They do not establish performance on hidden tests or prove every safety path was exercised.

## AI usage log

ChatGPT assisted with planning, interpreting requirements, reviewing designs and troubleshooting. Codex CLI assisted with implementation, automated tests, debugging, documentation and deployment verification. The following entries summarize that development work in December 2026.

| Date | AI-assisted work |
|---|---|
| 22 Dec | Planned the architecture and built dataset validation, database setup and the Express foundation. |
| 23 Dec | Implemented and tested authentication, account isolation, cart transactions and checkout safeguards. |
| 24 Dec | Integrated MCP and Genie, built the web interface and tested streaming, memory and tracking. |
| 25 Dec | Reviewed evaluation failures and worked on multilingual ordering, voice controls and time-aware suggestions. |
| 26 Dec | Investigated recommendation errors, corrected spice filtering, verified evaluation results and prepared deployment instructions. |
| 27 Dec | Reviewed session handling, checked hosted ordering and MCP access, diagnosed speech issues and updated submission documentation. |

At runtime, Gemini interprets requests and proposes structured actions. Genie calls MCP tools, and the backend enforces ownership, pricing, dietary rules and checkout approvals.

## Multilingual and voice ordering

Type English, Hindi or Roman-script Hinglish. Examples include “Kuch spicy veg chahiye 300 ke andar”, “Peanuts nahi chahiye”, “जैन खाना दिखाओ”, “Pehla add karo”, “Isko do kar do” and “Kuch kam spicy dikhao”. “Mera usual order dikhao” shows a recurring delivered dish after a current eligibility check. It leaves cart items unchanged. Localized replies cover common discovery, cart and clarification paths. Some controls, errors and checkout prompts remain in English. Review active limits in the cart. For allergies, save restrictions in your profile as well. Catalog listings do not guarantee absence of cross-contact.

On a supported browser, choose English (India) or Hindi, then press Dictate and grant microphone access. Stop recording, review and edit the transcript, then send it deliberately. Read aloud plays the latest reply. Stop playback ends it. Recognition never sends a message or clicks an approval. Use the explicit confirmation controls after each preview. Acknowledgements such as “haan” are insufficient.

Browser and device support varies. Microphone use requires permission and typically localhost or HTTPS. [Browser recognition services](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) may process audio remotely. Voice playback can also depend on platform services. Avoid dictating secrets or reading private details aloud. Text ordering remains available. No paid voice integration was added.

For broad suggestions the server uses Indian local time to rank eligible menu options. Meal suitability is a heuristic. Availability, dietary restrictions, budget, delivery limits and explicit preferences take priority. Weather and shared carts are outside the current release.

Run npm run test for language, time and safety regressions. Run npm run test:web for Chromium checks including simulated recognition, transcript review, playback controls and missing speech support. These checks do not test real microphone hardware or pronunciation. The December 24 evaluation above measured the preceding application version.

## Conversation and delivery controls

Use Explore restaurants for discovery or ask Genie for a recommendation. Follow up with “Is the first dish spicy?”, “Which arrives fastest?” (use “Which of those arrives fastest?” for a prior list), “Compare these two” or “How much would two cost?”. Reopen the same conversation for earlier options. General cooking answers are limited to supported topics. Catalog claims use current MCP results and listed allergens only. Recheck allergy concerns with the restaurant.

The header receipt button and My orders open the authenticated tracking panel. The most recent 50 orders are available. A chat receipt reconnects to current order history when reopened. Updates use saved order events. The countdown is informational and never completes an order. Select the server mode in the ignored root .env, restart the backend and place a fresh order.

- ORDER_MODE=demo (default) advances four times at ORDER_STEP_SECONDS intervals, 15 seconds each by default. The original estimate remains visible separately.
- ORDER_MODE=realtime uses the full calculated preparation and travel duration. Both modes simulate delivery. There is no live courier or GPS feed.

Select Dictate and wait for Listening. Stop recording asks the browser to finish. Cancel dictation drops pending recognition. Previously committed draft text remains editable. Where interim results are supported, Use text takes the current interim draft and ends recognition. Switching chats ends capture. A browser service can end recognition before returning a result. There is no automatic restart, send or purchase approval.
