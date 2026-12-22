# Twiggy Genie

Twiggy Genie is a solo project for India AI Open Round 2, AI Engineer (Build). The goal is to help people find food, review a cart, confirm an order and follow its simulated delivery in conversation.

## Development status

The repository includes a read-only dataset validator, an Express server with health probes, a Prisma schema and initial PostgreSQL migration, and a transactional catalog loader. The web workspace is a placeholder. Authentication, commerce, MCP, the conversational agent and deployment are still planned.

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
4. Run `npm run dev` for watch mode or `npm run build` followed by `npm start` for the compiled server. Supply `NODE_ENV=production` through the hosting environment for production runtime. Startup needs only the runtime database configuration. It never migrates or seeds.

The server defaults to port 3001. Configure `CORS_ORIGINS` with comma-separated exact web origins and `JSON_LIMIT_BYTES` for the JSON body limit. A missing origin list grants no cross-origin permissions. `GET /health` checks the process. `GET /ready` returns 200 for a successful database probe or 503 when unavailable. Readiness alone does not establish catalog completeness.

## Private data workflow

An authorized operator can transfer the originals privately to a restricted release workspace. Validate the complete dataset offline and compare its hashes with a separately retained copy. Only the two catalog JSON files and their CSV counterparts are needed for import. Never upload intents, secrets or raw source files to public artifacts. Keep descriptions inert. Use a separate approved release job and least-privilege runtime account for future hosting. Current migration and seed commands are development-only.
