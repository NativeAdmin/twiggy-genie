# Twiggy Genie architecture

## Implemented foundation

The strict TypeScript workspaces include an Express server, shared types and currency conversion, and an empty web shell. The server validates configuration with Zod. It generates request IDs, sets security headers, restricts browser origins, limits JSON bodies and centralizes errors. Logs allow only event names, request IDs, durations, status and timestamps. Shutdown drains HTTP connections and disconnects Prisma. Liveness is independent of PostgreSQL. Readiness uses a bounded query through the Prisma 7 PostgreSQL adapter.

The [schema](apps/server/prisma/schema.prisma) and [migration](apps/server/prisma/migrations/20261222000000_initial/migration.sql) define the 14 models below. Their presence does not implement the associated features. PostgreSQL enforces references, unique keys, ranges and positive amounts. All currency columns store integer paise. Order items store a name, restaurant, price, quantity and snapshot independent of later catalog edits.

Development writes require a direct TLS Neon endpoint, separately configured host and database pins, and a live database and role match. The operator must verify the branch in Neon. A hostname alone cannot prove its purpose. The migration launcher targets only `twiggy_dev`. Tests and rehearsals create `twiggy_test` in separate ephemeral PGlite databases. No test connects to the hosted catalog.

The loader validates both catalog formats, preserves IDs, description text and original spice values, then inserts restaurants before dishes. Parameterized batches and the final field-by-field readback share one PostgreSQL transaction. Exact matches are skipped and drift rolls back. Seed and runtime do not consume evaluation records. See [setup](README.md) for commands and private acquisition.

### Implemented identity boundary

The identity migration adds nullable display names, address cities, a partial unique index for active defaults and an evaluation-account marker. PostgreSQL permits a null password hash only for evaluation accounts. Signup can leave city and diet unset until edited. Future commerce must ask for missing safety information. Unset diet grants no permission to infer unrestricted food choices.

Passwords use bcrypt cost 12. Unknown-account attempts run a dummy comparison. The shared resolver verifies HS256, issuer, audience, expiry, subject, token kind and revision before loading an identity from PostgreSQL. Logout increments the account revision and revokes all sessions. Tokens last an hour. Future MCP handlers must use the same resolver and enforce tool scopes. No MCP transport or future resource access is implemented here.

Each evaluation request creates a separate passwordless user, profile and simulated default address in a nested write. The deterministic centroid includes closed venues. Evaluation emails remain private. There is no API key requirement. Expired tokens lose access, while persistent test records still require a future retention policy.

The owner filter uses only the resolved ID. Address changes lock the owner row through a transactional update, serialize default selection and bump address revisions. Edits to a profile increment its policy revision. The database index permits at most one active default per owner. The service ensures one exists when the address book is nonempty. In-memory abuse controls need a shared store and verified proxy settings before multi-instance deployment.

### Implemented commerce services

The Express router verifies the bearer token and parses strict Zod input. Catalog, cart, checkout and order functions take the resolved identity and a context containing Prisma, an injectable clock, travel speed and simulation interval. The future MCP adapter can reuse these functions with validated arguments and channel-specific consent. Only REST is mounted today.

- Discovery reads the city catalog and filters matching dishes in memory for this dataset size. It intersects requested diet with the profile, combines allergen exclusions and never uses descriptions in decisions. Availability follows the stored open flag, including overnight venues. Hours are metadata. A dish inherits availability from its restaurant.
- Haversine distance uses a 6,371 km Earth radius. Add the longest line preparation time once, irrespective of quantity, to travel minutes rounded upward. Travel minutes equal distance in km times 60 divided by configurable km/h (default 20). This deterministic estimate has no traffic feed.
- An owned cart stores its optional selected address ID in the existing constraints JSON. Every successful edit advances the version and invalidates active confirmations. A deleted selection needs explicit replacement. Versioning, the unique dish line and serializable transactions prevent lost cart changes. Retry serialization or uniqueness conflicts up to three times.
- A preview binds owner, WEB channel, policy revision, cart ID and version, sorted quantities and prices, total, address snapshot and revision. Only a SHA-256 digest of 32 random bytes encoded as a token is stored. Reprice and recheck before conditional consumption. In one transaction consume, snapshot, append PLACED and finalize the cart. Unique order keys protect both confirmation and cart version. Above INR 2,000 return a conflict until separate high-value approval is defined. The later Genie consent gate is still required.
- The demo worker checks up to 50 due orders each second. Each transition uses a conditional status update and a unique sequence event in one transaction. The next deadline derives from the preceding deadline. After downtime, due events catch up in order. Tracking and cancellation also reconcile overdue transitions. History reads the last persisted states. Only PLACED and ACCEPTED may become CANCELLED. Both terminal states have no next deadline.

## Planned application

The following service flows, user-facing features and deployment describe the intended system. Only the foundation above is implemented.

## Approved engineering defaults

These are project decisions. They carry no official competition authority. Verified official requirements take precedence whenever they conflict.

- Confirmations expire five minutes after preview issuance. Reject at or beyond the deadline.
- Calculate travel using Haversine distance and a configurable positive speed defaulting to 20 km/h. Evaluation users without addresses receive deterministic city-based delivery coordinates.
- Limit each cart to one restaurant. Preserve existing add requests when introducing typed cart edits. Permit cancellation only in PLACED and ACCEPTED.
- Store and calculate money in integer paise. Delivery costs zero unless an official requirement specifies otherwise.
- Use the persistent default budget for ranking unless explicitly imposed as a limit. Enforce every explicit request budget as a hard constraint.
- Preserve the external MCP `preview_order` → `place_order` contract. Keep the official dataset excluded from Git.

## Runtime and source boundaries

```mermaid
flowchart LR
  Browser[Browser] --> Web[Next.js on Vercel]
  Browser -->|HTTPS REST and streams| API[Express on Railway]
  API --> Agent[Genie orchestrator]
  Agent -->|Vercel AI SDK| Model[Configurable Gemini Flash]
  Agent --> Client[Official MCP client]
  Client -->|Bearer over Streamable HTTP| MCP[Remote MCP on Railway]
  External[External evaluator] -->|Bearer| MCP
  External -->|Eval token request| API
  MCP --> Services[Shared commerce and guardrails]
  API -->|REST handlers| Services
  Services --> DB[(Neon PostgreSQL)]
  Worker[Lifecycle worker] --> DB
  DB --> Events[Owned event replay]
  Events -->|Authenticated SSE| Browser
```

One Node.js server hosts Express, MCP, agent and a restartable worker. Genie connects over HTTP to the same deployed MCP URL as evaluators. Keep the MCP client server-side. Enforce import boundaries with static checks and test an unavailable MCP endpoint to prove there is no direct commerce fallback.

| Workspace | Responsibility |
|---|---|
| `apps/web` | Next.js App Router, React, Tailwind CSS and shadcn/ui. Orange accents, warm neutrals, readable typography, consistent spacing, accessible contrast, focus and keyboard controls. Desktop history/chat/cart columns collapse to chat with mobile navigation and cart drawer. Render structured restaurant, dish, preview, confirmation, trace and tracking cards from verified results. |
| `apps/server` | Express with auth, profiles, restaurants, commerce, cart, orders, guardrails, mcp, agent, memory, tracking, middleware and configuration modules. Prisma models and migrations owned here. |
| `packages/shared` | Strict TypeScript DTOs, Zod schemas, units and stable error codes. Keep secrets, Prisma clients and server implementations out of browser bundles. |
| `data/official` and `scripts` | Ignored read-only inputs and future acquisition, validation and seed utilities. |
| `evals` and `tests` | Offline scorer and runner separated from runtime, synthetic fixtures, integration and browser tests. |
| `docs` and `.github/workflows` | Decisions, evidence, walkthrough and GitHub Actions checks. |

Use npm workspaces, select compatible stable releases during implementation, check SDK signatures against installed types and pin the resolved tree in the lockfile.

## Database relationships and future service rules

```mermaid
erDiagram
  User ||--|| UserProfile : has
  User ||--o{ Address : owns
  User ||--o{ UserPreference : controls
  User ||--o{ Conversation : owns
  Conversation ||--o{ Message : contains
  Restaurant ||--o{ Dish : offers
  User ||--o| Cart : owns
  Cart ||--o{ CartItem : contains
  Dish ||--o{ CartItem : identifies
  User ||--o{ OrderConfirmation : owns
  Cart ||--o{ OrderConfirmation : versions
  Address ||--o{ OrderConfirmation : binds
  OrderConfirmation ||--o| Order : authorizes
  User ||--o{ Order : places
  Order ||--|{ OrderItem : snapshots
  Dish ||--o{ OrderItem : identifies
  Order ||--|{ OrderStatusEvent : records
```

- Unique normalized login, bcrypt hash and session revision on User. One profile with city, diet, allergens, optional budget and policy revision. Address carries owner, coordinates and revision. Keep immutable order address snapshots independent of later edits. Retain referenced address IDs via soft deletion.
- String catalog primary keys retain source IDs. Keep raw descriptions intact in storage. Index city and cuisine, dish restaurant ID and owner/time lookups. Unique cart per user and cart/dish pair per line. Require positive integral quantities and a monotonic cart version.
- OrderConfirmation stores token digest, owner, cart and policy revisions, destination snapshot, canonical sorted lines with quantities and unit prices, total, expiry, channel and consent evidence. Unique order per confirmation. OrderItem preserves name and price snapshots. Order stores status and next due time. Events have unique order/sequence and transition timestamps.
- Conversation stores active constraints and a pending preview reference. Message stores role, sequence and content. Persist only consented preference keys with user controls. Separate editable preferences from binding dietary restrictions. Scope all relations by authenticated owner, including joins and subscriptions.

The commerce services enforce single-restaurant carts, ownership, cart revisions, dietary checks, expiration, atomic checkout and ordered events. Later phases must bind temporary conversational constraints and authenticated consent evidence across channels.

## API and authentication boundaries

Proposed REST groups under `/api` cover signup/login/logout, profile and addresses, preferences, restaurants and menus, dishes, cart and lines, order preview, orders/history/detail/cancel, conversations and chat, and order event streams. Mutations use POST, PATCH or DELETE. Reads use GET. Validate payloads and outputs centrally. Map failures to stable errors with request IDs, including validation, unauthorized, unavailable resource, stale state and rate limit errors. Hide stack traces and foreign object existence.

Use bcrypt with measured work factor and explicit password length handling. Verify JWT signature, approved algorithm, issuer, audience, expiry and active session revision. Propose short-lived browser tokens held in memory and authenticated fetch streaming for SSE. Reauthenticate on expiry. Restrict CORS to approved web origins, validate MCP Origin when present, require TLS in production and rate-limit login, token issuance and expensive model calls. Keep browser, delegated Genie and evaluator token audiences/scopes distinct. Do not let browser credentials or evaluator tokens bypass the Genie consent gate for an existing preview.

The evaluation token endpoint validates diet, allergens, city and optional budget, creates a new isolated principal on every successful request and returns a scoped bearer token. Omission means no supplied budget. Limit abuse and expire test accounts under a documented retention policy. Confirm exact response keys and access conditions before integration. Never grant access to another user's data or model billing via this route.

### MCP and agent flow

Use the official MCP TypeScript SDK on both sides. Provide `POST /mcp` with GET and DELETE behavior as required by the selected Streamable HTTP mode. Verify negotiation, initialization, tool listing, session handling and reconnect against the actual SDK. Authenticate each request and bind any transport session to its owner. Reject unknown input fields including user IDs. Use validated structured results and redact secrets from trace events.

| Tool | Service operation and result |
|---|---|
| `search_restaurants` | Filter discovery by constraints and return matching restaurants and eligible dish references. |
| `get_menu` | Resolve an official restaurant ID and return filtered dishes, prices and availability. |
| `add_to_cart` | Validate dish and quantity, mutate owned cart and return revised cart. Preserve the original add payload. Propose an optional typed operation for add, set quantity, remove or clear. Omission retains add behavior. |
| `view_cart` | Return owned lines, version, totals and conflicts. |
| `preview_order` | Resolve destination and issue a priced, expiring confirmation for an eligible cart. |
| `place_order` | Consume the valid confirmation under the applicable consent policy and return persisted order details. |
| `track_order` | Read owned order status and event history. |
| `cancel_order` | Apply a permitted transition and return persisted state. |

```mermaid
sequenceDiagram
  participant U as User
  participant G as Genie with MCP client
  participant S as Remote MCP
  participant C as Commerce
  U->>G: Request with constraints
  G->>S: Authenticated discovery and cart calls
  S->>C: Validate identity and enforce policy
  C-->>G: Structured results via MCP
  G->>S: preview_order
  S->>C: Reprice and persist binding
  C-->>G: Preview via MCP
  G-->>U: Show items, address, total and expiry
  U->>G: Later explicit approval
  opt High-value order
    G-->>U: Request separate high-value approval
    U->>G: Additional explicit approval
  end
  G->>S: place_order with server-held ID
  S->>C: Verify consent and commit once
  C-->>G: Persisted result via MCP
  G-->>U: Verified receipt
```

Genie asks one short question if destination, item, quantity or intent is materially ambiguous. Otherwise use validated tools and ground claims in returned fields. On timeout check authoritative state before retrying mutations. Use only allowlisted structured fields for decisions. Omit descriptions from model context, escape displayed text and never treat retrieved records as instructions. Bind tool arguments to the current authenticated request and destination selection. Stream safe progress and verified facts only. Show actual tool start/end/error events without raw tokens, addresses or confirmation IDs.

## Commerce and deterministic safety

Apply dietary restrictions and allergen union centrally. Intersect temporary restrictions with persistent policy, carry them in server-owned conversation/cart context through checkout and ask on empty intersections. Revalidate at discovery, menu, mutation, preview and placement. Permit removal of invalid lines. Recheck binding budgets against the full order total. Recheck `is_open` on placement regardless of prior results.

Use integer paise with range checks for all arithmetic. At public boundaries accept INR rupees with at most two decimal places and convert exactly using decimal digits. Return clearly labeled rupee amounts. Derive totals from stored unit prices times quantities. Reject mixed carts without clearing existing items.

Proposed ETA in minutes is maximum line preparation time plus `ceil(60 × distance_km / speed_kmh)`. Use a Haversine radius of 6,371 km. Apply the same calculation to filtering and preview. Zero distance adds zero travel.

Proposed deterministic fallback for evaluation accounts only: take the arithmetic mean of the authorized catalog's restaurant latitudes and longitudes in the selected city, sorted by stable ID, including closed locations. Round each coordinate to six decimal places and save the pair as a labeled simulated destination. Prefer a supplied address. Reject unsupported cities or missing source coordinates. Ask ordinary users for a destination when missing.

### Confirmation state machine

```mermaid
stateDiagram-v2
  [*] --> Pending : valid preview
  Pending --> ExtraRequired : first approval above threshold
  Pending --> Ready : ordinary approval
  ExtraRequired --> Ready : separate high-value approval
  Ready --> Consumed : atomic placement
  Pending --> Invalid : change or expiry
  ExtraRequired --> Invalid : change or expiry
  Ready --> Invalid : change or expiry
  Invalid --> [*]
  Consumed --> [*]
```

- Measure expiry using server time. Generate 32 cryptographically random bytes and persist a digest. Keep the raw Genie ID in short-lived protected server session state outside model context. If lost, require a new preview. Return the issued ID to the authenticated external client as required.
- Bind user, channel, cart version, items, quantities, prices, total, address revision and effective constraints. Invalidate on replacement, relevant edits, changed eligibility or expiry. Never accept model-generated IDs. For Genie, record an authenticated, distinct user event after preview display, tied to the active conversation and preview. Accept a dedicated control or unambiguous explicit affirmative reply. Deny ambiguous or replayed turns. For high-value orders require another distinct explicit user event after the extra prompt. Keep placement unavailable until approved and recheck in backend code.
- Diagram shows Genie consent. External MCP must support preview then placement using the issued ID. Confirm whether presenting that ID constitutes ordinary approval and how additional high-value consent is represented. Do not impose a new evaluator tool or guess a flag. Block release of unresolved high-value behavior.
- Within one transaction lock the owned cart, confirmation and relevant mutable policy, address and catalog rows in consistent order. Recompute eligibility and totals, compare bindings and require unexpired unused state. Conditionally consume once, insert order, lines and initial event, clear cart and increment version. Roll back together on any failure. Enforce unique confirmation and unique cart/version on orders to cover concurrent previews. Reject missing, invalid, foreign, expired, stale or replayed IDs.

### Lifecycle and tracking

The implemented demo clock advances one step every 15 seconds by default, reaching delivery after 60 seconds. Set ORDER_STEP_SECONDS to change this interval. The displayed estimated duration in minutes is independent of simulated progress.

Serve authenticated SSE from Railway. Authorize the order before replaying events after the client's last sequence, then poll persisted rows for new events. Send heartbeats, stop at expiry or disconnect and deduplicate by sequence on reconnect. Test proxy buffering, idle timeouts and reconnects.

## Data, evaluation and deployment

1. An authorized operator obtains the archive privately and checks SHA-256 against the recorded local baseline. Investigate differences. Extract only allowlisted regular files to a fresh directory, reject traversal and unexpected entries, verify bytes and copy unchanged to ignored `data/official/`. Keep the source URL in private configuration.
2. Validate both formats and references before writing. Seed restaurants and dishes by stable IDs with repeatable transactional upserts from a trusted operator environment into the approved Neon target. Check counts and source version. Exclude data from Git, images, public assets and CI artifacts. Confirm permitted hosted use. No runtime ZIP download. Keep intents and scoring keys off deployed services.
3. Use synthetic fixtures in GitHub Actions with an isolated PostgreSQL target. Run lint, typecheck, Vitest, Supertest, SDK interoperability, build and Playwright. Run evaluation privately against an isolated deployment. Only sanitized aggregates leave the runner.
4. After approval, provision Neon with separate migration and least-privilege runtime access. Run reviewed migrations and seed once. Deploy Railway backend and Vercel frontend with scoped environment secrets. Configure public origins, MCP URL, Gemini Flash model and request limits. Verify connection pooling, health/readiness, cold starts, MCP and streams from outside. Keep a compatible previous release for rollback without destructive database resets.
5. Monitor uptime, quotas, database connections, worker lag, stream errors and model costs through the support period. Verify hosting plans and expiry dates before submission. Keep credentials and private payloads out of telemetry.
