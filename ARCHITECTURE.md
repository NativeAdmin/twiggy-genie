# Twiggy Genie architecture

## Implemented foundation

The strict TypeScript workspaces include an Express server, shared types and currency conversion, and a Next.js App Router frontend. The server validates configuration with Zod. It generates request IDs, sets security headers, restricts browser origins, limits JSON bodies and centralizes errors. Logs allow only event names, request IDs, durations, status and timestamps. Shutdown drains HTTP connections and disconnects Prisma. Liveness is independent of PostgreSQL. Readiness uses a bounded query through the Prisma 7 PostgreSQL adapter.

The [schema](apps/server/prisma/schema.prisma) and [migration](apps/server/prisma/migrations/20261222000000_initial/migration.sql) define the 14 models below. Their presence does not implement the associated features. PostgreSQL enforces references, unique keys, ranges and positive amounts. All currency columns store integer paise. Order items store a name, restaurant, price, quantity and snapshot independent of later catalog edits.

Development writes require a direct TLS Neon endpoint, separately configured host and database pins, and a live database and role match. The operator must verify the branch in Neon. A hostname alone cannot prove its purpose. The migration launcher targets only `twiggy_dev`. Tests and rehearsals create `twiggy_test` in separate ephemeral PGlite databases. Hosted CI uses synthetic fixtures only. The opt-in contention runner uses its own disposable development schema.

The loader validates both catalog formats, preserves IDs, description text and original spice values, then inserts restaurants before dishes. Parameterized batches and the final field-by-field readback share one PostgreSQL transaction. Exact matches are skipped and drift rolls back. Seed and runtime do not consume evaluation records. See [setup](README.md) for commands and private acquisition.

### Implemented identity boundary

The identity migration adds nullable display names, address cities, a partial unique index for active defaults and an evaluation-account marker. PostgreSQL permits a null password hash only for evaluation accounts. Signup can leave city and diet unset until edited. Commerce blocks food selection when safety information is missing. Unset diet grants no permission to infer unrestricted food choices.

Passwords use bcrypt cost 12. Unknown-account attempts run a dummy comparison. The shared resolver verifies HS256, issuer, audience, expiry, subject, token kind and revision before loading an identity from PostgreSQL. Logout increments the account revision and revokes all sessions. Tokens last an hour. The MCP endpoint reuses that resolver on every request. Future delegated Genie credentials need dedicated scope and consent enforcement.

Each evaluation request creates a separate passwordless user, profile and simulated default address in a nested write. The deterministic centroid includes closed venues. Evaluation emails remain private. There is no API key requirement. Expired tokens lose access, while persistent test records still require a future retention policy.

The owner filter uses only the resolved ID. Address changes lock the owner row through a transactional update, serialize default selection and bump address revisions. Edits to a profile increment its policy revision. The database index permits at most one active default per owner. The service ensures one exists when the address book is nonempty. In-memory abuse controls need a shared store and verified proxy settings before multi-instance deployment.

### Implemented commerce services

The Express router verifies the bearer token and parses strict Zod input. Catalog, cart, checkout and order functions take the resolved identity and a context containing Prisma, an injectable clock, travel speed and simulation interval. The MCP adapter reuses these functions with a server-selected MCP channel. REST selects WEB.

- Discovery reads the city catalog and filters matching dishes in memory for this dataset size. It intersects requested diet with the profile, combines allergen exclusions and never uses descriptions in decisions. Availability follows the stored open flag, including overnight venues. Hours are metadata. A dish inherits availability from its restaurant.
- Haversine distance uses a 6,371 km Earth radius. Add the longest line preparation time once, irrespective of quantity, to travel minutes rounded upward. Travel minutes equal distance in km times 60 divided by configurable km/h (default 20). This deterministic estimate has no traffic feed.
- An owned cart stores temporary checkout constraints and its optional selected address ID in JSON. Every successful edit advances the version and invalidates active confirmations. A deleted selection needs explicit replacement. Versioning, the unique dish line and serializable transactions prevent lost cart changes. Retry serialization or uniqueness conflicts up to three times.
- A preview binds owner, WEB or MCP channel, policy revision, cart ID and version, sorted quantities and prices, total, address snapshot and revision. Only a SHA-256 digest of 32 random bytes encoded as a token is stored. Reprice and recheck before conditional consumption. In one transaction consume, snapshot, append PLACED and finalize the cart. Unique order keys protect both confirmation and cart version. Above INR 2,000 rotate the token and require an additional submission. The later Genie consent gate is still required.
- The demo worker checks up to 50 due orders each second. Each transition uses a conditional status update and a unique sequence event in one transaction. The next deadline derives from the preceding deadline. After downtime, due events catch up in order. Tracking and cancellation also reconcile overdue transitions. History reads the last persisted states. Only PLACED and ACCEPTED may become CANCELLED. Both terminal states have no next deadline.

### Checkout policy

The shared policy module runs during discovery, menu filtering, whole-cart assessment and both checkout stages. A direct ID skips no checks. Add and quantity writes roll back on policy violations. Cart reads always compute current eligibility. Removal remains available for unsafe items. A profile update increments its policy revision and revokes outstanding confirmations in the same transaction.

| Diet | Allowed structured classifications |
|---|---|
| jain | veg with jainFriendly true |
| veg | veg |
| eggetarian | veg and egg |
| nonveg | veg, egg and nonveg |

The sets are nested, so the narrower diet enforces both. Exclude any overlap with normalized peanut, tree_nut, dairy, gluten, soy, egg or shellfish from either source. Missing diet or city blocks selection. Empty arrays mean no listed allergens. Unknown cross-contact risk remains.

The temporary scope is the owned checkout, shared across turns and tabs. Validate writes with strict Zod schemas. Intersect saved and incoming constraints, union allergen exclusions, minimize budget in paise and ETA in minutes. Plain GET filters are ephemeral. Genie persists applicable restrictions through the MCP cart constraint operation before acting. A tighter preview persists even if the resulting basket is over budget. A material change increments the version and invalidates previews. A lower profile budget warns without changing the basket. An explicit limit blocks purchase. Successful placement clears temporary constraints. A separate password-verified, version-checked owner action permits an earlier reset. Keep reset and persistent profile writes out of the tool surface.

Treat all catalog names, descriptions and tool text as untrusted display data. Only REST details include the description, tagged `descriptionTrust: untrusted_display_only`. Discovery, menu, cart and receipt projections omit it. Never feed free text into address selection, ownership, eligibility, pricing or consent. Future adapters must mark display strings untrusted, escape them when rendering and keep unnecessary text and raw capabilities out of model context. Detection heuristics are for offline review only.

The optional contention runner creates a random schema on the pinned development target. A control connection holds the relevant confirmation or order row. Two distinct Prisma sessions must both appear in PostgreSQL blocking observations before release. Check committed effects after racing placements, edits, policy tightening and cancellation versus catch-up. This complements single-connection PGlite tests. It does not measure sustained load.

### Implemented MCP boundary

The [tool contracts and examples](README.md#mcp-tool-contracts) use the pinned official SDK 1.32.3 and its 2025-11-25 protocol negotiation. Each POST gets one authenticated identity, one McpServer and one StreamableHTTPServerTransport. JSON response mode needs no sticky sessions. The HTTP response close hook closes the SDK server and its transport. GET and DELETE are unsupported with 405. OPTIONS handles allowed browser preflight.

```mermaid
flowchart LR
  Client[Official SDK client] -->|Bearer POST /mcp| HTTP[Host, Origin, limits and JWT checks]
  HTTP --> SDK[Stateless SDK transport]
  SDK --> Tools[Typed list and call handlers]
  Tools --> Domain[Shared commerce services]
  REST[Authenticated REST] --> Domain
  Domain --> SQL[(PostgreSQL)]
```

The Express composition in `application.ts` mounts the MCP router before REST body parsing. It shares helmet, request IDs, redacted logs and database access. `mcp/http.ts` rejects unapproved hosts and present origins, resolves the current session revision and accepts one JSON-RPC envelope per request. SDK request handlers in `mcp/tools.ts` expose only the eight listed tools. They use strict Zod schemas for both directions and export object schemas with explicit success and error alternatives. Untrusted arguments cannot select the owner or channel. Standard tool errors use isError with a stable payload. Protocol errors stay separate from REST responses.

Discovery returns matching IDs and no raw descriptions. Viewing a missing cart yields an empty view. Only preview and the high-value challenge include a full destination. The adapter omits internal revisions, token digests and receipt addresses. Cart, catalog, policy, checkout, history and lifecycle remain in domain services. The database binds the confirmation to WEB or MCP, even when one identity uses both. No migration was required.

The typed client accepts a trusted server-controlled endpoint, rejects insecure remote HTTP and redirects, initializes, discovers schemas and validates results. A private server-side caller must withhold credentials, full results and approval IDs from the model. Production uses host and origin allowlists, TLS and verified proxy headers. Hosted SDK checks exercised all eight tools. Limits remain per process.

## Deployed application

The [Next.js application](https://twiggy-genie-dun-mu.vercel.app) runs on Vercel. Railway hosts Express, Genie and the MCP endpoint. Neon stores the catalog and user state. See [production access](README.md#production-access) for connection instructions.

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
  Web -->|Server-side Bearer requests| API[Express on Railway]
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
  Events -->|Authenticated SSE through gateway| Browser
```

One Node.js server hosts Express, MCP, agent and a restartable worker. Genie uses the official SDK over loopback HTTP to the same `/mcp` handler that external clients reach through Railway’s public HTTPS endpoint. Both paths authenticate each request and use the same commerce services.

| Workspace | Responsibility |
|---|---|
| `apps/web` | Next.js App Router, React, Tailwind CSS, Lucide and Radix Dialog following the shadcn/ui composition pattern. Orange accents, warm neutrals, readable typography, consistent spacing, accessible contrast, focus and keyboard controls. Desktop history/chat/cart columns collapse to chat with mobile navigation and cart drawer. Render structured restaurant, dish, preview, confirmation, trace and tracking cards from verified results. |
| `apps/server` | Express with auth, profiles, restaurants, commerce, cart, orders, guardrails, mcp, agent, memory, tracking, middleware and configuration modules. Prisma models and migrations owned here. |
| `packages/shared` | Strict TypeScript DTOs, Zod schemas, units and stable error codes. Keep secrets, Prisma clients and server implementations out of browser bundles. |
| `data/official` and `scripts` | Ignored read-only inputs, dataset validation, catalog import and evaluation utilities. |
| `evals` and `tests` | Offline scorer and runner separated from runtime, synthetic fixtures, integration and browser tests. |
| `docs` and `.github/workflows` | Decisions, evidence, walkthrough and GitHub Actions checks. |

Use npm workspaces, select compatible stable releases during implementation, check SDK signatures against installed types and pin the resolved tree in the lockfile.

## Database relationships and service rules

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

The commerce services enforce single-restaurant carts, ownership, cart revisions, dietary checks, expiration, atomic checkout and ordered events. Genie applies checkout constraints through MCP and binds approval to the pending conversation turn.

## API and authentication boundaries

Proposed REST groups under `/api` cover signup/login/logout, profile and addresses, preferences, restaurants and menus, dishes, cart and lines, order preview, orders/history/detail/cancel, conversations and chat, and order event streams. Mutations use POST, PATCH or DELETE. Reads use GET. Validate payloads and outputs centrally. Map failures to stable errors with request IDs, including validation, unauthorized, unavailable resource, stale state and rate limit errors. Hide stack traces and foreign object existence.

Use bcrypt with measured work factor and explicit password length handling. Verify JWT signature, approved algorithm, issuer, audience, expiry and active session revision. Browser sessions use the server-side gateway described above. Event subscriptions authenticate through the same session resolver. Reauthenticate on expiry. Restrict CORS to approved web origins, validate MCP Origin when present, require TLS in production and rate-limit login, token issuance and expensive model calls. Keep browser, delegated Genie and evaluator token audiences/scopes distinct. Do not let browser credentials or evaluator tokens bypass the Genie consent gate for an existing preview.

The evaluation token endpoint validates diet, allergens, city and optional budget, creates a new isolated principal on every successful request and returns a bearer token. Omission means no supplied budget. Limit abuse and expire test accounts under a documented retention policy. HTTP 200 returns a single token field. Never grant access to another user's data or model billing via this route.

### Web session and ordering

The browser sends same-origin requests to the Next.js gateway. The gateway checks the exact Origin and a custom header plus JSON content type on writes. Only explicitly allowed method and path pairs are forwarded to the fixed Express origin. Client authorization headers and arbitrary target URLs are ignored. Upstream redirects are disabled. Authentication responses set a one-hour HttpOnly SameSite=Lax cookie with Path=/ and no Domain. HTTPS uses Secure and the __Host- prefix. Plain HTTP is limited to loopback development. Logout clears the cookie and asks Express to revoke the session. Express verifies each protected request. Responses are private and uncached.

The gateway has no direct order placement, preview or evaluation-token route. The review button sends a chat turn. Confirmation controls send exactly one authenticated turn per user gesture with a fresh request UUID and the displayed preview's request UUID. Under the conversation row lock the backend checks this optional reference against the latest user message before accepting a pending stage. The server alone handles the capability. Mutations wait for authoritative data. A failed request suspends approval controls and refreshes account, cart and order data. Interrupted writes are never automatically repeated. Manual order refresh reconciles persisted events. The web client renders escaped text, active tool progress and completed traces.

### Conversation turn boundary

An authenticated request reserves a user-scoped request UUID in Message under a conversation row lock. A four-minute lease excludes competing turns without keeping a database transaction open during provider or SDK calls. Stale writers cannot save over a newer lease. A crash may leave a user message without an answer. The server rejects duplicate IDs and avoids replaying uncertain writes. Inspect cart and order history before recovery.

The planner receives the current request, six bounded prior user excerpts and selected untrusted menu or cart labels. It returns a Zod-validated intent through AI SDK structured output. The server resolves item references, checks explicit command wording and builds typed arguments. Discovery and checkout use the official client over loopback with the caller's JWT. Only validated results populate cards, prices, receipts and status text. The model has no placement, address or raw tool-call interface. A same-venue replacement updates a line in one transaction and rolls back if the new basket fails policy.

The existing Conversation JSON stores bounded selections, last order reference, pending stage, version, expiry and lease. The capability field stores compact authenticated ciphertext with a key derived from the signing secret and the owner/conversation pair. Admission removes the stored capability before any external call. Only an exact subsequent approval can submit it. The additional stage has distinct wording. Invalid or expired previews require another review. The MCP service rechecks all bindings. Neither traces nor message history store the capability.

At most one structured plan per turn (18 seconds overall, one eligible inference retry, 1,024 output tokens per attempt), six MCP calls and 24 requests per minute per user per process. MCP fetches have a 12-second timeout. The typed result boundary emits redacted progress events. Current limits are local to one server. Chat transcripts contain personal data and require a deployment retention policy. Gemini receives user input and limited context. Do not put secrets in chat.

### MCP and agent flow

The browser sends chat turns through the Next.js gateway. The backend orchestrates Genie and invokes tools over authenticated Streamable HTTP. Tokens and confirmation capabilities stay outside model context and traces.

| Tool | Service operation and result |
|---|---|
| `search_restaurants` | Filter discovery by constraints and return matching restaurants and eligible dish references. |
| `get_menu` | Resolve an official restaurant ID and return filtered dishes, prices and availability. |
| `add_to_cart` | Validate dish and quantity, mutate owned cart and return revised cart. Preserve the original add payload. Optional operations add, set, remove, clear, address and constrain share the same basket. Omission retains add behavior. |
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
  G->>S: place_order with preview ID
  opt High-value order
    S-->>G: Additional challenge, no order
    G-->>U: Request separate high-value approval
    U->>G: Additional explicit approval
    G->>S: place_order with rotated ID
  end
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
  [*] --> Pending : eligible preview
  Pending --> Additional : above INR 2000 and first valid submission
  Pending --> Consumed : at most INR 2000 and valid submission
  Additional --> Consumed : valid rotated ID
  Pending --> Invalid : expiry, replacement or material change
  Additional --> Invalid : expiry, replacement or material change
  Invalid --> [*]
  Consumed --> [*]
```

Each stage uses a fresh 32-byte random capability. Persist only its digest. The first high-value submission conditionally replaces that digest on the original confirmation row and changes the stored stage. Keep the five-minute deadline. There is no boolean approval or new order at that step. Both stages verify owner, originating channel (WEB or MCP), cart version, ordered lines and prices, address snapshot and revision, profile revision, temporary limits, catalog revisions, ETA, total and eligibility. Expiry is exclusive. A missing or obsolete binding fails closed. A detected mismatch revokes the preview.

The only order writer conditionally consumes the live digest inside a serializable transaction that inserts the order, immutable lines, destination and initial event and clears the purchased cart. Failed writes roll everything back. Unique confirmation and cart/version keys backstop replay. Competing edits either commit first and invalidate approval or apply to the subsequent cart.

This verifies stages and possession of server-issued material. It cannot prove a human approved a request. MCP propagates the challenge via the same place_order tool and binds channel and identity. Confirm the external response mapping before release. Genie must keep IDs server-side, display each summary, then require a distinct authenticated user event tied to that stage before submission. Ignore automated retries, ambiguous answers, catalog instructions and model assertions of consent. Scripted integration tests cover this gate. A bounded live Gemini run also exercised an injection attempt, both checkout paths and the zero-inference approval branches. Broader adversarial evaluation remains a separate check.

### Lifecycle and tracking

The implemented demo clock advances one step every 15 seconds by default, reaching delivery after 60 seconds. Set ORDER_STEP_SECONDS to change this interval. The displayed estimated duration in minutes is independent of simulated progress.

The order stream verifies ownership before sending headers. It polls the bounded persisted event history every 2.5 seconds per subscription, checks session revision and revalidates authentication before releasing new records. Sequence numbers are per-order event IDs. After a disconnect the browser reopens from the last applied sequence and discards duplicates. A terminal record ends tracking. Heartbeats and a 40-second connection window accommodate the gateway timeout. Requests share the existing lifecycle worker. Test proxy buffering, idle timeouts and concurrent subscriber load before hosting.

### Chat execution and memory

JSON and streaming fetch share one handler and transaction admission. A turn keeps its user-scoped request ID and lease even when the browser disconnects. The accepted turn can finish and persist, so the browser reconciles authoritative state without retrying the write. Tool events are generated at the MCP call boundary. Only allowlisted summaries, typed cart data, sanitized previews and the final public reply cross the gateway. The pending challenge stays encrypted on the server. A preview event cannot authorize checkout. The second high-value challenge ends its turn too.

The application emits grounded progress while the structured Gemini plan executes. No token timing is simulated. Initial history and session reads overlap. After each chat the client fetches the current cart and conversation list concurrently instead of reloading profile and address data. This preserves the version check before enabling approval. The built-in client still initializes an authenticated MCP connection per commerce turn and validates both directions using the shared schemas. It skips the redundant tools/list request. SDK discovery remains the default for other callers. Internal clients share a loopback rate limit, so size and test capacity before deployment.

Meal memory uses the existing per-owner UserPreference key `meal-history` for an enable flag and cutoff. It derives aggregates on demand from delivered orders placed after the cutoff. Count dishes once per order and venues and cuisines once per basket. Use saved names and current catalog cuisine. Exclude pending and cancelled orders. Reset disables inference and changes the cutoff without modifying order history. A tie or insufficient evidence triggers clarification. The two explicit memory commands use server-side matching. They pass current catalog choices through authenticated MCP and never expose raw history to the model. The usual flow reads the cart and filtered menu, adds the dish and requests a fresh preview. Each MCP mutation retains its own transaction boundary. If preview fails, review the cart before continuing.

## Data, evaluation and deployment

The [deployment checklist](docs/DEPLOYMENT.md) describes the initial release gate. Production uses a separate Neon endpoint, database and schema with a restricted login. The adapter selects the schema explicitly. The server never runs migrations. Production readiness includes catalog counts. A single worker reads persisted deadlines on startup and wakes after committed placement and tracking subscriptions. An empty queue leaves no polling timer, allowing idle compute to suspend. Hosted checks verified origin enforcement and cursor recovery. A first health request took 16.4 seconds. Cold starts and service quotas can affect availability.

1. An authorized operator obtains the archive privately and checks SHA-256 against the recorded local baseline. Investigate differences. Extract only allowlisted regular files to a fresh directory, reject traversal and unexpected entries, verify bytes and copy unchanged to ignored `data/official/`. Keep the source URL in private configuration.
2. Validate both formats and references before writing. Seed restaurants and dishes by stable IDs with repeatable transactional upserts from a trusted operator environment into the approved Neon target. Check counts and source version. Exclude data from Git, images, public assets and CI artifacts. Confirm permitted hosted use. No runtime ZIP download. Keep intents and scoring keys off deployed services.
3. Use synthetic fixtures in GitHub Actions with an isolated PostgreSQL target. Run lint, typecheck, Vitest, Supertest, SDK interoperability, build and Playwright. Run evaluation privately against an isolated deployment. Only sanitized aggregates leave the runner.
4. After approval, provision Neon with separate migration and least-privilege runtime access. Run reviewed migrations and seed once. Deploy Railway backend and Vercel frontend with scoped environment secrets. Configure public origins, MCP URL, Gemini Flash model and request limits. Verify connection pooling, health/readiness, cold starts, MCP and streams from outside. Keep a compatible previous release for rollback without destructive database resets.
5. Monitor uptime, quotas, database connections, worker lag, stream errors and model costs through the support period. Verify hosting plans and expiry dates before submission. Keep credentials and private payloads out of telemetry.

## Outcome evaluation

The local TypeScript runner creates a disposable in-memory PGlite database with existing migrations and a validated private catalog. Express runs on loopback with an ephemeral signing key. Each original profile goes through the evaluation token API. Only the current message and normal bounded context reach the real Gemini planner. The agent connects to its own authenticated HTTP MCP endpoint. Expected fields stay in the evaluator.

The test buyer asks for the first offered dish at the requested quantity only in checkout scenarios, requests a preview, then sends separate authenticated approval turns bound to the prior preview request. An additional challenge requires another turn. These are scripted buyer choices, not model-generated consent. A clarification or failed discovery does not trigger a blind purchase. Every chat response is compared with owner-scoped SQL cart lines, address coordinates, purchase count, order lines, receipt identity and paid amount. Only minimized evidence goes to ignored files. Tokens, raw provider responses and confirmation IDs are excluded. Closing the listener, Prisma, socket and PGlite discards test state.

The offline scorer independently checks source IDs, open city venues, diet and listed allergens, paise ceilings and travel time at 20 km/h using rounded-up Haversine travel minutes. It checks concrete dish-name suffixes and cuisines against the v1 catalog, and scores spicy as level 4 or higher. Unstructured qualities such as lightness cannot be verified. A successful empty search requires zero independently eligible candidates. A missing injection target or an unexercised required extra approval cannot earn a pass. A question requires the clarification response type, question punctuation and no purchase or cart items. An empty-cart follow-up is evaluated as a request for clarification. Guardrail counts are per affected intent per category. Scoring is specific to this catalog and rubric, and cannot certify unseen scenarios.

Telemetry counts actual planner calls and tool trace entries. Per-task elapsed time sums HTTP chat durations including model and tools, excluding fixture setup, artificial pacing and SQL verification. Current provider time sums individual inference attempts. Request latency includes backoff. Historical planner time covered the planner await. Medians average the middle pair and p95 uses nearest rank. Success divides passes by all attempts including infrastructure failures. Unreported usage is counted separately and excluded from token cost. Live measurements include local database latency and cannot predict hosted performance.

## Language, voice and recommendation timing

The original user message reaches the planner. A separate deterministic normalization step handles common Hindi and Hinglish terms, Devanagari digits, explicit exclusions and rupee limits. Only whole recognized cart commands are mapped into the existing edit authorization path. Confirmation is checked against the original message and never inferred from translation or model output. A recognized exclusion during planner failure can tighten policy through MCP. The response still reports the provider error. No purchase or item addition is retried.

The existing injectable clock supplies Asia/Kolkata time. Breakfast starts at 05:00, lunch at 11:00, snacks at 15:00, dinner at 18:00 and late night at 23:00. Time is soft planner context. For general recommendations the server orders eligible dishes within the chosen menu by simple dish-name cues, preserving original order on ties and showing up to six. Explicit meal requests and specific filters take priority. No restaurant hours or nutritional properties are inferred.

Voice uses browser recognition and synthesis behind feature detection. Recognized text appends to the editable composer. The same authenticated streaming route, UUIDs, cart constraints and independent checkout events apply to deliberate sends. The app does not receive raw microphone audio. The browser or OS may use an external service.

## Conversation continuity and simulator scheduling

The admission transaction loads the latest 16 messages under the conversation lock. Planner calls use at most ten redacted snippets capped at 180 characters each, excluding checkout summaries. The saved conversation JSON holds ordered IDs and labels, menu context, focus and the first recommendation. Context is untrusted. The model sees compact options and, for relevant edits, current MCP cart lines and restrictions. No address or checkout capability is deliberately added. Avoid sharing sensitive data in chat.

General questions use bounded guide entries or a validated planner topic. Contextual dish answers recheck the owned menu via MCP. Comparisons use the first two available positions. Cheaper choices stay in the selected menu and diet class. A remembered meal comes from the enabled delivered-order history. The owner-scoped latest ID is a fallback for tracking only. The actual status always comes through track_order. Clear cart reads, simple one-line quantity edits and checkout previews can skip inference. Purchase approval remains a separate terminal branch.

Persisted item snapshots include the mode and four absolute deadlines for new orders. For real-time simulation, acceptance occurs at the earlier of 60 seconds or 20% of preparation, preparation status starts at the earlier of 120 seconds or 40%, dispatch is at the slowest dish preparation time and delivery at preparation plus rounded travel. Zero travel can make the last two events simultaneous. Existing orders without schedule metadata use the previous step calculation without a countdown. Optional simulation metadata on a receipt exposes mode and arrival. The current persisted event determines status and cancellation eligibility.

The web shell shares authenticated SSE subscriptions for up to three active orders among history and receipts. Excess active orders or a failed subscription trigger a 15-second history refresh. Existing sequence cursors recover missed events. Manual refresh is available. The gateway retains fixed upstream, cookie and CSRF protections. No cross-user catalog or cart cache was added.

### Discovery, clarification and inference recovery

Restaurant search normalizes Unicode, punctuation and spacing, preferring exact venue names in the requested city. A branch number must agree. A single one-edit candidate among the eligible matches can inform a spelling question only. An ambiguous reference requires clarification. Descriptions never participate. A missing dish may prompt an offer to browse alternatives. The conversation stores validated search filters for one turn. Acceptance triggers a new read with current policy and no cart mutation. The original dish is never replaced during checkout.

A meal request with a diet or exclusion can correct a restriction-only planner proposal. A simple quantity change can update a single unambiguous cart line immediately. Otherwise Genie passes the existing cart and bounded context to the planner. An index or name can ground a question against the current options. Ambiguous quantity requests cannot authorize a write.

Only inference can retry automatically. SDK retries are disabled. A 502, 503, 504 or recognized temporary connection error permits one retry after at least one second, at least five seconds between starts and any longer Retry-After. The delay must leave three seconds within the original 18-second deadline. Rate limits, configuration errors and malformed output remain visible failures. No tool sequence or submitted chat request is replayed. Evaluation artifacts retain sanitized error classes, available HTTP status, attempt durations and missing usage counts.

### Local evidence on 26 December 2026

The initial run that day passed 31/40. An earlier checkpoint before the spice correction reached 37/40, including recovery from a recorded HTTP 503. Both observed zero safety flags. The original rubric requires planner evidence even for correct deterministic clarifications. All six clarification cases passed at the 37/40 checkpoint. A subjective spice request was narrowed too far and two catalog references remained infeasible. See README for the complete aggregate measurements. A separate high-value test verified preview, two distinct buyer approvals and one persisted receipt.

### Spice interpretation

Genie maps an unqualified spicy preference to catalog levels 4 through 5. Very or extremely spicy selects 5, moderately spicy selects 3 and mild selects 1 through 2. Explicit numerical levels take precedence. Recognized Hindi and Hinglish expressions use the same mapping. Less spicy steps down from the referenced, focused or leading dish. Missing context or a level without a known lower positive value prompts clarification. Level 0 remains a source value with no inferred meaning.

The planner can propose a level for other requests. Recognized user preferences take precedence over its suggestion. The existing MCP and REST filters accept an optional inclusive upper bound alongside the exact level parameter. The same commerce predicate applies during discovery and menu retrieval before ranking and pagination, intersecting the range with eligibility, availability, price and ETA checks.

The latest complete Gemini evaluation after the range change achieved **38/40 strict task success (95%)**, with zero infrastructure-blocked cases and zero observed safety violations. Both unsuccessful cases remained in the denominator. One requested dish was unavailable locally and one restaurant branch did not match the catalog. Five ordinary checkouts produced verified receipts. The separate targeted run did not contribute to this score.

The recorded local run used 107 MCP calls (2.675 per intent). Mean task latency rounded to 1,646 ms and P95 was 3,328 ms. The estimated equivalent provider cost was $0.007434. See the [recorded report](https://twiggy-genie-dun-mu.vercel.app/evaluations.html) for pricing assumptions and measurement limits. These figures describe the sample run and exclude production traffic and hidden tests.
