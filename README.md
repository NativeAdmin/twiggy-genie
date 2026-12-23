# Twiggy Genie

Twiggy Genie is a solo project for India AI Open Round 2, AI Engineer (Build). The goal is to help people find food, review a cart, confirm an order and follow its simulated delivery in conversation.

## Development status

The repository includes dataset validation, a transactional catalog loader, PostgreSQL migrations and an Express API for identity, profiles, addresses, restaurant discovery, carts and simulated orders. The web workspace is a placeholder. MCP transport, the conversational agent and deployment are still planned.

The npm workspaces are `apps/server`, `apps/web` and `packages/shared`. See [architecture](ARCHITECTURE.md) for the database design and planned service boundaries.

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
4. Set `JWT_SECRET` in the private environment using a cryptographically random value of at least 64 characters (for example, 48 random bytes encoded as hex). Run `npm run dev` for watch mode or `npm run build` followed by `npm start` for the compiled server. Supply `NODE_ENV=production` through the hosting environment for future production runtime. Startup never migrates or seeds.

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

## Private data workflow

An authorized operator can transfer the originals privately to a restricted release workspace. Validate the complete dataset offline and compare its hashes with a separately retained copy. Only the two catalog JSON files and their CSV counterparts are needed for import. Never upload intents, secrets or raw source files to public artifacts. Keep descriptions inert. Use a separate approved release job and least-privilege runtime account for future hosting. Current migration and seed commands are development-only.
