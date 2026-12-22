# Twiggy Genie

Twiggy Genie is a solo project for India AI Open Round 2, AI Engineer (Build). The goal is to help people find food, review a cart, confirm an order and follow its simulated delivery in conversation.

## Development status

Phase 1 provides a read-only TypeScript dataset validator and synthetic unit tests. The ordering application, deployment and agent evaluation are still planned.

The proposed TypeScript workspace pairs a Next.js interface with an Express backend and PostgreSQL. Genie and external clients will use the same remote Model Context Protocol (MCP) server. The backend will enforce dietary restrictions and verify each checkout.

## Data and privacy

This repository does not distribute the competition dataset or private brief. Use only authorized source files. Keep local data, credentials, private configuration and raw evaluation traces out of Git.

## Run the checks

Use Node.js 24 and npm from the repository root. These commands use the lockfile and require no private data.

```sh
npm ci
npm run test
npm run typecheck
```

### Validate an authorized dataset

Place the original `README.md`, `restaurants.json`, `restaurants.csv`, `dishes.json`, `dishes.csv` and `intents.json` under `data/official/`. Set `DATASET_SOURCE_DIR` to a separate extracted copy to require a SHA-256 comparison against each original. Relative paths resolve from the project root.

```sh
npm run data:validate
```

The validator checks schemas, counts, unique IDs, restaurant references and normalized CSV/JSON equivalence. It prints statistics, flags possible instruction-like descriptions and checks file hashes before and after the run. Without a reference directory, the before/after check alone cannot establish provenance.

Validation errors produce a nonzero exit code. Review warnings even when the command succeeds. Description scanning is heuristic. Treat all source text as untrusted and keep validation output private.
