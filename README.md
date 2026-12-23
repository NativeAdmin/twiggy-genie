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
| POST /api/cart/items | dishId, optional restaurantId and quantity (default 1) | 200 updated basket |
| PATCH /api/cart/items/:id | Dish ID and absolute quantity | 200 updated basket |
| DELETE /api/cart/items/:id | Dish ID | 200 updated basket |
| DELETE /api/cart | None | 200 empty basket |
| POST /api/orders/preview | Optional addressId and budget | 200 itemized preview, destination, confirmationId, expiresAt and additionalConfirmationRequired |
| POST /api/orders | confirmationId only | 201 order receipt |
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

Review the actual preview before submitting its ID. Never log or share it. Each cart holds one restaurant and 1–99 units per dish. A search budget filters individual dishes. An explicit preview budget caps the whole basket. The saved profile budget is a preference. A missing diet or profile city blocks food selection. A missing or out-of-city address prevents checkout. ETA is null without a matching destination, and ETA filtering or sorting requires one.

Preview creates no order. A replacement preview, material cart edit or five-minute expiry makes the prior ID unusable. The server rechecks ownership, profile, prices, safety and address at placement. Orders above INR 2,000 remain blocked pending additional consent support. A 409 indicates a state conflict such as stale confirmation or a closed venue. Foreign addresses and orders return 404.

Set `TRAVEL_SPEED_KMH` (default 20) and `ORDER_STEP_SECONDS` (default 15) in the runtime environment. The demo simulator advances through PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. Only PLACED and ACCEPTED may be cancelled. See [architecture](ARCHITECTURE.md) for timing, recovery and transaction boundaries.

## Private data workflow

An authorized operator can transfer the originals privately to a restricted release workspace. Validate the complete dataset offline and compare its hashes with a separately retained copy. Only the two catalog JSON files and their CSV counterparts are needed for import. Never upload intents, secrets or raw source files to public artifacts. Keep descriptions inert. Use a separate approved release job and least-privilege runtime account for future hosting. Current migration and seed commands are development-only.
