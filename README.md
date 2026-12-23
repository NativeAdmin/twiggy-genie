# Twiggy Genie

Twiggy Genie is a solo project for India AI Open Round 2, AI Engineer (Build). The goal is to help people find food, review a cart, confirm an order and follow its simulated delivery in conversation.

## Development status

The repository includes dataset validation, a transactional catalog loader, PostgreSQL migrations and an Express API for authentication, profiles, delivery addresses and evaluation identities. The web workspace is a placeholder. Commerce, MCP, the conversational agent and deployment are still planned.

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

## Private data workflow

An authorized operator can transfer the originals privately to a restricted release workspace. Validate the complete dataset offline and compare its hashes with a separately retained copy. Only the two catalog JSON files and their CSV counterparts are needed for import. Never upload intents, secrets or raw source files to public artifacts. Keep descriptions inert. Use a separate approved release job and least-privilege runtime account for future hosting. Current migration and seed commands are development-only.
