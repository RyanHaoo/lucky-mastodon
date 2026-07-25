# Technical Design for the Mastodon Giveaway Bot

## Document Purpose

This document records the MVP system boundaries, primary components, runtime
model, and implemented technical decisions. It describes durable ownership and
transactional invariants without replacing migrations or feature-specific API
contracts. See [prd.md](prd.md) for product goals and [spec.md](spec.md) for
functional behavior.

## Technical Goals and Constraints

- Treat open-source development, community contributions, and single-host self-deployment as first-class goals; no specific cloud platform is a runtime prerequisite.
- Use Docker, Next.js 16 App Router, exactly one standalone Node.js Worker, and PostgreSQL as the standard technology stack.
- Use Masto.js for Mastodon REST operations and the mature `ws` library for the
  persistent notification WebSocket. The project-owned adapter parses the small
  Mastodon streaming envelope, while the Worker supervisor owns reconnect,
  catch-up, and durable handover.
- Maintain Next.js, the Worker, and shared packages in one workspace-based repository with one lockfile, one application version, and one release lifecycle.
- Build separate purpose-specific `web` and `worker` images from the same commit and application version, and deploy them only as one matched Compose release.
- Prioritize low operational overhead, observability, and recoverability under low-frequency traffic. Single-host Docker Compose is the baseline deployment model.
- Bind the Bot account to one configured Mastodon instance while applying one
  connection-bound event lifecycle to organizers on any supported instance.
  Business code never classifies an organizer as local or remote. Dynamically
  encountered origins use guarded DNS/connect validation, same-origin
  redirects/endpoints, bounded responses/timeouts, S256 PKCE, and encrypted
  registration credentials. Each deployment still supports exactly one Bot and
  one Worker and does not connect separate Lucky Mastodon deployments.
- Keep domain logic separate from the Mastodon API adapter to preserve a boundary for future Fediverse platform integrations.
- Define Simplified Chinese (`zh-CN`) as the predefined and default MVP locale. All user-facing frontend and Bot messages must be resolved from localization catalogs or
  equivalent resources and must never be hard-coded in application logic.

## Repository and Deployment Structure

### Single-Application Workspace Contract

Lucky Mastodon is one application organized as an npm-workspaces monorepo. Workspace separation exists to make dependency ownership, TypeScript configuration, testing,
and development boundaries explicit; it does not create independently managed products or services. The repository has one source history, one root lockfile, one
application version, and one release lifecycle.

Apps and packages must not be moved into separate repositories, published or versioned independently, or offered as separately supported deployments. Mixed-version
operation between application components is unsupported. These restrictions are permanent architecture constraints rather than MVP shortcuts.

The canonical repository shape is:

```txt
lucky-mastodon/
  apps/
    web/                 # Next.js request/response application
    worker/              # Long-running notification and task process
  packages/
    domain/              # Framework-neutral domain rules and contracts
    db/                  # Shared PostgreSQL access and persistence infrastructure
    i18n/                # Canonical locale catalogs and framework-neutral localization APIs
    mastodon/            # Genuinely shared Mastodon contracts and adapter utilities
  doc/                   # Product and technical documentation
  .specify/              # Specifications, templates, and Spec Kit workflows
  .husky/                # Repository-wide Git hooks
  scripts/               # Repository, release, and integration-test automation
  package.json           # Workspace orchestration and repository tooling
  package-lock.json      # The only dependency lockfile
  tsconfig.base.json     # Runtime-neutral TypeScript defaults
  biome.json             # Repository-wide formatting and linting policy
  Dockerfile             # Shared build graph with separate web and Worker targets
  compose.yaml           # The coupled application deployment
  .env.example           # Deployment configuration contract
```

Additional root configuration such as `.gitattributes`, `.editorconfig`, CI definitions, security policy, and release metadata remains repository-wide. The exact internal
source folders and catalog namespace names may evolve, but the app/package responsibilities and the single-application contract do not.

### Application Workspaces

- `apps/web` owns the Next.js App Router application, pages and layouts, UI components, Server Actions, Route Handlers, sessions, browser-facing authorization, Mastodon
  OAuth callbacks, web health endpoints, static assets, and Next-specific localization integration. It must not own persistent connections, background task execution, or
  in-process fire-and-forget work.
- `apps/worker` owns the one long-running Node.js Worker entry point, operational health server, Mastodon streaming connection, disconnect recovery, pg-boss job execution,
  scheduling, singleton enforcement, retries, and graceful shutdown. It must not expose the web application, browser session behavior, or OAuth callback
  routes.

Each app owns its package manifest, app-specific runtime dependencies, TypeScript configuration, build command, tests, and runtime entry point. App-specific code remains in
the app even when it integrates with a shared external system.

### Shared Package Boundaries

- `packages/domain` contains framework-neutral entities, value types, lifecycle rules, deterministic policies, use-case contracts, and structured result/error codes. It
  must not import Next.js, Express, database implementations, Masto.js types, or localization catalogs, and it must never produce user-facing localized text.
- `packages/db` uses Drizzle ORM with node-postgres for PostgreSQL access and contains schema and migrations, repositories, transaction helpers, pg-boss integration and the
  one-time legacy-task migration bridge, locking primitives, the instance-connection registry, global Mastodon
  identities and connection-scoped representations, and other persistence
  infrastructure used by both apps. It must not contain HTTP, UI,
  streaming-supervisor, or presentation behavior.
- `packages/i18n` is the canonical source of locale catalogs, localization types, catalog validation, and framework-neutral message lookup or formatting used across the
  application. Catalogs are subdivided by owning workspace and feature so consumers can load only their required messages. Namespaces such as `common`, `web`, `bot`, or
  `validation` are illustrative rather than fixed; new namespaces must have clear ownership and all supported locales must preserve the required catalog shape. Next-specific
  routing and `next-intl` request/navigation integration remain in `apps/web`, while the Worker uses framework-neutral APIs for Bot messages. Domain code returns stable codes
  that an app maps to localization keys.
- `packages/mastodon` contains only Mastodon logic that is genuinely shared by multiple workspaces, such as project-owned boundary types, identity and instance
  normalization, common REST contracts, and shared error or compatibility classification. It must not become a container for app-specific workflows. Streaming subscriptions,
  connection supervision, catch-up recovery, and Worker retry state remain in `apps/worker`; OAuth Route Handlers, browser redirects, and web session behavior remain in
  `apps/web`. Masto.js types must be converted at the adapter boundary and must not leak into `packages/domain`.

Packages must not import from apps, and package dependencies must remain acyclic and explicit. A generic catch-all shared package is not allowed. New shared packages require
a cohesive responsibility that cannot be placed in an existing package; code used by only one app stays in that app.

### Dependency, Configuration, and Root Ownership

The root package orchestrates workspace commands and owns shared development tooling, but it does not act as an undeclared provider of runtime dependencies. Every app or
package declares each runtime dependency it imports, even when the package manager physically hoists that dependency. The repository uses one lockfile, and dependency
updates are reviewed and released for the application as a whole.

`tsconfig.base.json` contains only runtime-neutral language and strictness defaults. The web TypeScript configuration owns DOM, JSX, bundler resolution, and the Next.js
plugin. The Worker configuration owns Node.js libraries, module/emit behavior, and its output directory. Library configurations must not inherit framework assumptions they
do not use. Workspace imports go through declared package exports rather than path aliases that bypass package boundaries.

The repository root owns cross-cutting material: documentation, specifications, Git hooks, formatting and linting policy, base TypeScript configuration, workspace and
release scripts, CI configuration, environment templates, Docker build definitions, Compose configuration, and full-stack integration tests. Runtime business code and
consumer-specific configuration do not live at the root.

### Container and Release Contract

The root Docker build produces two purpose-built application images from one build graph:

- The `web` image contains the Next.js standalone server, web assets, required shared-package output, and only the production dependency closure needed by `apps/web`.
- The `worker` image contains the compiled Worker entry point, required shared-package output, and only the production dependency closure needed by `apps/worker`.

The two images are separate runtime artifacts but not independently managed products. Every official build must derive both from the same Git commit, root lockfile, and
application version. Both images carry matching release and source-revision metadata, are published or distributed as one release, and are upgraded or rolled back together.
Compose must expose one application-version selection rather than independent web and Worker version controls. A deployment that mixes commits or application versions is
invalid and unsupported.

The baseline Compose deployment runs one `web` container, exactly one `worker` container, and one PostgreSQL service with persistent storage. The app containers use their
respective images and share only explicit network, environment, database, and package-level contracts; they do not share a filesystem or process lifecycle. PostgreSQL is not
published to the host by default, the Worker cannot be scaled beyond one instance, and production TLS termination remains external to the application runtime contract.

The full-stack Compose smoke test must build both image targets, start the matched release, wait for liveness-based Compose service health, verify the web and Worker
liveness interfaces, verify that the two application images report the same application version and source revision, and tear down its isolated containers, network, and test
volume. Product readiness is a separate application interface and must not replace process liveness as the Compose container-health signal. Failure to build, verify, publish,
or identify either application image fails the entire application release.

## System Components

```txt
Browser
  -> Next.js App Router
       -> Server Components / Server Actions
       -> Route Handlers (application APIs and Mastodon OAuth callbacks)
       -> PostgreSQL
       -> Instance-connection registry -> Mastodon event REST client
       -> drand
       -> OpenAI-compatible model service (only after explicit disclosure and request)

Worker
  -> ws -> Mastodon Streaming API notification WebSocket
  -> PostgreSQL pg-boss jobs and event state
  -> Masto.js -> Mastodon REST API
  -> Instance-connection registry -> Mastodon event REST client
  -> Bot publication adapter / drand
```

The registry resolves one active connection per normalized origin and exposes
only the opaque connection ID to product workflows. Whether the connection uses
hoster-provided configured credentials or encrypted dynamic registration is an
infrastructure decision. `MASTODON_ORIGIN` is otherwise referenced only by the
Bot channel and lower-layer connection/transport composition.

The baseline Docker Compose deployment includes at least these services:

- `web`: runs the Next.js standalone Node.js server.
- `worker`: runs exactly one instance of the notification stream supervisor and durable task executor from the Worker image in the same matched application release as
  `web`.
- `postgres`: runs PostgreSQL and stores data in a persistent volume.

A production deployment must also terminate TLS in front of `web`. Deployers may use an existing reverse proxy or add Caddy, nginx, or another proxy to Compose.
The reverse proxy choice is not part of the application runtime contract.

### Next.js Application

Next.js uses the App Router and the default Node.js runtime:

- Server Components read server-side data directly instead of routing browser requests through an internal API.
- Web form mutations should preferentially use Server Actions.
- Mastodon OAuth callbacks, external integrations, and endpoints requiring stable HTTP contracts use Route Handlers.
- Database connections, sessions, third-party tokens, and internal task credentials remain server-only.

The Next.js request process does not own the persistent Mastodon connection or advance event work in the background. A persistent connection cannot depend on the
lifecycle of an HTTP request, and background tasks cannot depend on a Server Action, Route Handler, or in-process fire-and-forget work.

Creation and renewal OAuth routes resolve a required opaque
`instanceConnectionId`. Attempts bind purpose, creation link or event, browser
nonce, connection, organizer, and target internal IDs. The configured
connection reads its OAuth client ID and secret from the environment; other
connections decrypt their dynamically registered client secret only at the
server boundary. Neither route exposes provisioning kind to the browser or
infers product behavior by comparing an organizer origin with the Bot origin.
Every attempt also binds its exact required scope set. The base event scopes
are `read:accounts`, `read:blocks`, and `read:statuses`; Mastodon exposes the
favorite, boost, and reply reads used here under `read:statuses`, so the product
does not request `read:favourites`.
Creation adds `read:search` only when the bound connection has no persisted
target-status representation and exact URL resolution is therefore required.
Renewal and creation with a known representation use only the base scopes.

#### Assisted Creation Boundary

The web app owns assisted creation because it is a bounded organizer-requested
form operation. It parses the optional `LLM_*` environment contract once at a
server-only boundary, exposes only capability state, remaining attempts, and
timeout to the authorized page, and keeps endpoint, model, and
`LLM_API_TOKEN` out of the browser. Missing or invalid model configuration
disables assistance without affecting manual creation, startup, or liveness.

The adapter uses AI SDK Core and `@ai-sdk/openai-compatible` for one
non-streaming Chat Completions request with a project-owned closed JSON Schema.
Retries, redirects, telemetry, tools, streaming, and media inputs are disabled.
The prompt contains two delimited untrusted plain-text fields for the stored
content-warning and visible-body snapshots, plus a separate trusted context
containing the target-post publication datetime, selected supported timezone,
and whether that timezone is organizer-locked. The model returns a final local
deadline and effective timezone; project-owned schema, rule allowlisting,
civil-time, and giveaway validation still reject invalid output before it
becomes a proposal.

The confirmation form owns transient draft revisions and provenance. It merges
only into unchanged non-organizer fields, treats timezone and deadline as an
atomic pair where required, and treats eligibility as one organizer-owned group
after any checkbox interaction. It ignores superseded or late responses and
never lets assistance submit the event. Prompts, completions, drafts,
provenance, and provider error objects are not persisted.

### Component Usage Guidelines

- Use Server Components by default for route composition and server-side reads.
- Use Client Components for local interaction state, pending feedback, optimistic updates, and browser-only behavior; keep client boundaries close to the interaction.
- Use Server Actions for Web UI mutations, but do not make them wait for Worker tasks or long-running external operations.
- Components and Server Actions must use shared application services rather than embedding domain logic or calling an internal JSON API.
- Use parallel reads and focused Suspense boundaries to prevent slow data from blocking an entire route.
- Prefer shadcn/ui primitives and Lucide icons instead of recreating foundational components.

### Worker

The Worker is one long-running Node.js process. It consumes shared domain, database, localization, and Mastodon packages with `web`, but starts from its own app workspace and
runtime image.
The notification stream supervisor and task execution loop run concurrently inside this one process. Running multiple Worker processes in one deployment is unsupported.

The Worker is responsible for:

- Establishing the Bot's persistent Mastodon notification connection through
  `ws`, with restoration supervised by the Worker.
- Persisting inbound notifications and creating subsequent domain tasks.
- Consuming due pg-boss jobs and advancing event lifecycles, candidate freezing, randomness-source waiting, and result notifications.
- Applying product retry decisions, mutual exclusion, resumable business state, and failure recording around pg-boss's queue lifecycle.
- Normalizing and persisting the target post's visible body, content warning,
  and publication instant during mention ingestion so later web assistance
  reads an immutable, server-owned source snapshot rather than browser input.

At startup, the Worker acquires one deployment-wide, session-scoped PostgreSQL advisory lock through a dedicated connection and retains it for its lifetime. If the lock is
already held, the additional Worker exits without opening a Mastodon connection or claiming tasks. If the dedicated connection is lost, the Worker shuts down rather than
continuing without singleton enforcement. A unique constraint on the notification ID still preserves idempotency across stream recovery and duplicate delivery.

### Localization Boundary

The MVP has one predefined and default locale: Simplified Chinese (`zh-CN`). The following implementation contract applies to the MVP:

- Every user-facing string in the frontend and every user-facing Bot message is resolved from localization catalogs or equivalent locale resources.
- User-facing Simplified Chinese text is stored as locale data, not embedded in components, route handlers, Worker logic, domain services, or message-building code.
- Domain logic, source-code identifiers, and localization resource keys use English.
- Support for additional locales and a complete translation-management, build, and release pipeline is deferred. MVP implementation still requires a basic `zh-CN` catalog.

The repository structure above defines catalog ownership and sharing. Exact catalog schemas, validation tooling, and translation workflow implementation remain deferred.

## Mastodon Data Flow

### Persistent Notification Connection

The normal path does not poll notifications periodically. The Worker uses the
[`ws`](https://github.com/websockets/ws) client to establish a
notification-only WebSocket after discovering the streaming origin through a
Masto.js REST read:

```ts
const socket = new WebSocket(
  new URL("/api/v1/streaming", streamingApiUrl),
  [botUserToken],
);
socket.send(JSON.stringify({
  type: "subscribe",
  stream: "user:notification",
}));
```

The Worker first discovers the streaming origin from `configuration.urls.streaming` in the instance information. If the instance does not provide a separate address,
it uses the regular instance address and the official redirect semantics. The adapter connects to `/api/v1/streaming` and subscribes to `user:notification`, not the full
home timeline. The Bot user token must have the `read:statuses` and `read:notifications` scopes. The token must be transmitted through Mastodon's officially supported
`Sec-WebSocket-Protocol`; it must not use an `access_token` URL query parameter that could enter access logs.

### Mastodon Adapter Boundary

Masto.js is responsible for typed Mastodon REST operations. `ws` is responsible
for the WebSocket handshake and transport events. The Worker adapter is
responsible for:

- Mastodon streaming envelope parsing and notification type conversion.
- Notification-only subscription.
- A closable asynchronous event-iteration interface.
- Classifying stream closure as a recoverable connection loss so the supervisor
  performs REST catch-up before opening and subscribing a fresh socket.

Domain logic must not depend directly on Masto.js types. At the boundary, the Mastodon adapter converts library events into the project's own inbound notification data
structure, allowing either client to be tested, upgraded, or replaced. Neither Masto.js nor `ws` accesses PostgreSQL or owns cursors, event replay, task creation,
idempotency, or Worker singleton enforcement.

After receiving an event, the stream consumer only parses, validates, and persists it. It does not execute time-consuming business work inside the connection read loop:

1. Validate the event type, notification ID, notification type, and required status data.
2. Accept only `mention` notifications, insert inbound events keyed by notification ID, and deduplicate them.
3. Record the processing position and create domain tasks within the same durable persistence boundary.
4. Let the task executor asynchronously send creation notifications or advance other business work.

The system may advance the processed position only after both the notification and its subsequent tasks are durably written to PostgreSQL. A duplicate event must safely
return the existing result and must not create a duplicate event, count an interaction twice, or publish a duplicate post.

### Connection Health and Reconnection

A stable persistent connection is a supervised, recoverable runtime state, not an assumption that TCP never closes:

- A socket close ends that connection cycle. The Worker supervisor performs
  durable REST catch-up, waits according to its bounded backoff policy, and
  establishes and subscribes a fresh socket without manual input.
- The Worker records connection and catch-up failure state through content-free
  diagnostics.
- Authentication failure, insufficient scopes, or an instance that explicitly does not support streaming causes a visible blocked state and an administrator notification;
  the Worker must not retry these failures indefinitely at high frequency.
- Connection preflight checks and handshake errors distinguish permanent failures from transient failures. `401` and `403` do not enter blind retries, `429` honors
  `Retry-After`, and only network failures, `5xx` responses, and abnormal closures enter the reconnection policy.
- On `SIGTERM`, the Worker stops accepting new jobs, closes the persistent `ws`
  connection, and completes database transactions already being
  committed within the grace period.

### Disconnect Recovery and Gap-Free Handover

The Streaming API does not provide durable event replay, so every Worker startup or persistent connection rebuild must perform one REST catch-up read. This is not routine
polling; it is the disconnect recovery protocol:

```txt
GET /api/v1/notifications?types[]=mention&since_id={last_persisted_notification_id}
```

To avoid a race between completing the catch-up read and establishing the new stream, recovery follows this order:

1. Establish a new notification stream and write newly arriving events to the PostgreSQL inbound area with a recovery batch marker, without dispatching them yet.
2. Page through the disconnect window using the last persisted notification ID.
3. Merge the catch-up results with the recovery batch events by notification ID, deduplicate them, and complete persistence.
4. After the recovery batch is complete, dispatch events in notification ID order, then switch to normal streaming processing.

The cursor may advance only after the corresponding notification and subsequent tasks are persisted successfully. If catch-up pagination fails partway through, retain the
original cursor and retry; do not jump to the newest event. When the instance notification policy is `drop`, no notification is created and the event cannot be recovered
through Streaming or REST. Deployment checks must therefore confirm that the relevant policies for accounts the Bot does not follow, non-followers, new accounts, and
private mentions are set to `accept`. Neither `filter` nor catch-up reads may be treated as the primary production path.

### Other Mastodon API Access

The persistent connection replaces only periodic polling for Bot mention
notifications. After an event closes, favorite and boost account pages, reply
context, block lists, and target-post reads still use Mastodon REST API
requests. OAuth, credential verification, exact target resolution, interaction
sources, blocks, health validation, and revocation all use
one lower-layer event client resolved by the event's required instance
connection. The configured origin may use `MASTODON_API_ORIGIN` as a trusted
server-side transport override; dynamically encountered origins retain guarded
HTTPS, DNS, redirect, timeout, and response-size enforcement. Masto.js remains
limited to Bot-account REST reads and Bot publication; the notification stream
uses `ws`.

The target resolver reads a known connection-scoped status ID directly and
validates its canonical URI, URL, author, and visibility. It uses
`/api/v2/search` only when that representation is absent. Dynamic applications
are registered with the base scopes plus `read:search`; the configured
application is required to provide only the base scopes for the normal ingested
path. A configured hoster may grant `read:search` as an additional capability,
but the application does not request it for direct creation or renewal.

The adapter preserves a qualified account `acct`. When Mastodon returns a bare
local `acct`, it appends the WebFinger `domain` from `/api/v2/instance`, never
the Bot's host. Cross-instance target resolution uses canonical status URI
first and exact status URL second. Numeric status matching is accepted only on
the same bound connection; an unresolved cross-instance target fails closed.

### Outbound Publication Safety Limits

All Bot status publication requests pass through one guarded Mastodon publishing adapter and carry the stable identity of the account that initiated the event. Immediately
before each network request, the adapter persistently claims allowance from exactly two counter scopes, each with hourly and daily UTC windows:

- Initiating account: at most 10 attempts per UTC hour and 50 attempts per UTC calendar day.
- Bot: at most 50 attempts per UTC hour and 200 attempts per UTC calendar day.

There is no event-level counter. A claimed allowance remains consumed whether the subsequent Mastodon request succeeds, times out, or returns an error. When either limit is
already exhausted, the adapter does not send the request and reports the same integration-failure interface used for other Mastodon request failures. The business layer
does not create a dedicated limit state, monitoring path, or recovery flow. Request-specific retry and terminal-failure behavior is defined with the corresponding operation,
not by this safety mechanism. UTC window boundaries receive no special handling.

The counters are stored in PostgreSQL so a Worker restart cannot reset them. If the adapter cannot verify and claim allowance, it fails closed without contacting Mastodon.

## Persistence and Asynchronous Tasks

PostgreSQL stores event domain data, global identities, connection-scoped
representations, encrypted authorization data, audit information, inbound notifications, processing positions, and recoverable
task state. pg-boss in the existing database is the source of truth for queued
work. Jobs carry stable type and entity identifiers, use `startAfter` for
scheduling, and store only content-free failure metadata. Business rows retain
the resumable cursor, publication uncertainty, captured recovery boundaries,
and stable terminal result codes; queue attempts never define product failure.

The pre-publication MVP migration history is one generated fresh baseline.
Local and staging databases are reset before applying it; there is no legacy
conversion, backfill, or mixed-schema compatibility path. The baseline includes
immutable target content-warning/body/publication snapshots and a non-negative
assistance-attempt count. Prompts and completions are never database fields.

`mastodon_instance_connections` contains one active record per normalized
origin. The configured record does not duplicate its OAuth client secret in
PostgreSQL; dynamically registered client credentials are encrypted. Every
creation link, event authorization, and renewal link carries a non-null
connection ID. On startup, the configured application is verified against its
base scopes and exact callback URI. A configured registration-policy change
updates that connection row in place so existing event and representation
foreign keys remain valid; dynamic registration replacement retains its
connection lifecycle.

Global `accounts` and `target_posts` use internal IDs, optional canonical actor
or status URIs, and non-null stable fallback keys. Their representation tables
bind an entity to a connection and that instance's Mastodon numeric ID.
Canonical URI matches take precedence over representation matches. A URI
learned later attaches to the existing entity without changing its internal ID;
canonical or representation rebinding fails closed. Candidate observations and
exclusions reference global account IDs. Frozen draw material uses the
canonical actor URI when present and otherwise
`mastodon-account:<origin>:<id>`.

Attempt reservation is one conditional PostgreSQL update against a valid,
unused, unexpired link and the configured maximum. It occurs immediately before
model transport, so concurrent requests cannot exceed the limit and consumed
attempts survive reloads and failures. Empty normalized source content and
over-limit requests do not contact the provider.

Confirmation locks the creation-link row even when it is already used. The
first valid submission creates the event and event authorization, consumes the
link, and inserts the close and publication tasks in one transaction. A
concurrent or recovered submission returns the event already associated with
that link and creates no new credential, event, or task; target-post and task
uniqueness remain defense-in-depth constraints.

The Worker uses pg-boss as its PostgreSQL-backed durable queue. Application
migrations install and verify the queue schema and named primary/dead-letter
queues; runtime starts pg-boss with schema creation and migration disabled.
Business writes and job publication share the same PostgreSQL transaction.
pg-boss supervision, retry metadata, and `LISTEN/NOTIFY` wakeups provide crash
recovery without an application-owned claim loop.

Time-consuming operations are decomposed into small, idempotent pg-boss jobs,
such as paginated interaction collection, snapshot construction,
randomness-source waiting, and notification publishing. Jobs resume from saved
business state rather than depending on process memory, a single timer, or one
function invocation completing the entire operation.

Candidate freezing uses one resumable collection pass through the event's
connection. Events persist a canonical non-empty rule array and the Bot account
identity bound at confirmation. Collection advances through blocks and selected
favorite, boost, and reply phases in canonical order. It persists each completed
page or reply-context phase and its source-tagged continuation cursor without
refreshing completed phases. Favorite and boost pages share the guarded
pagination adapter. Reply context has a 30-second timeout, a 64 MiB decoded-body
limit, follows Mastodon's async-refresh signal before committing the phase, and
projects only status identity, parent, visibility, and author identity; reply
content is never returned to business code or persisted. A failed read resumes
idempotently from saved source progress.

Candidate observations are source-neutral and deduplicated by stable Mastodon
identity. Finalization forms the inclusive union of the selected sources, then
excludes the organizer, bound Bot, and organizer-blocked accounts. The 4,095
limit applies to the final eligible union; a 4,096th unique eligible account or
a saturated reply context fails closed. The implementation does not promise a
specific outcome for eligibility-relevant interactions or block state that
changes after the pass begins.
If a recoverable organizer read blocks the pass, the event captures the
configured freeze-recovery duration and absolute boundary once. It resumes from
the saved cursor before that boundary. At or after the boundary it enters
freeze failure without silently starting a new collection pass.

## Lifecycle Scheduling

The Worker advances events from pg-boss `startAfter` schedules and does not
depend on an external platform Cron:

- Creating an event writes its stable closing task.
- If the current deadline is at least the configured authorization-check lead
  time away, creation schedules one authorization-health task for that lead
  time before the deadline. The lead time defaults to 24 hours. If less time
  remains, it relies on authorization validation during freezing.
- After an event closes, tasks perform one resumable, paginated collection pass over interactions and block information and build a candidate snapshot from its persisted observations.
- After freezing the candidate snapshot, the system writes the corresponding snapshot material for every candidate-count outcome.
- If the candidate count exceeds the requested winner count, the system locks a future drand round and waits for its value. Otherwise, it records that randomness was unnecessary and determines the zero-winner or everyone-wins result directly.
- Waiting for the randomness source, when required, and sending result notifications run as retryable tasks.
- Once a result is determined, it cannot be drawn again; publication failure retries only the notification.

Web parses `EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS` as a positive signed
32-bit integer with a default of `86400` and passes the converted duration into
the atomic event-creation transaction. Worker executes the persisted task
schedule and does not read this setting. Changing it does not rewrite existing
tasks.

Worker parses `CREATION_LINK_VALIDITY_SECONDS` and
`FREEZE_RECOVERY_WINDOW_SECONDS` as positive integer seconds, defaulting to
`172800` and `86400`. Creation-link validity is captured from the first
accepted/reconciled creation-link publication. Freeze recovery duration is
captured from the first blocked freeze attempt. Later environment changes do
not rewrite either boundary.

Every Mastodon operation returns one stable classification: success,
recoverable definite, recoverable ambiguous, or permanent. Definite failures
enter a connection-and-operation-family recovery episode. Ambiguous writes
reconcile before retry. Permanent outcomes never enter retry or recovery.
Recovery rows are isolated by `(instanceConnectionId, operationFamily)`, so Bot
streaming, Bot REST publication, organizer setup, authorization, and freezing
cannot close one another's episode.

Every state transition must be protected by database transactions, version numbers, or conditional updates to prevent concurrent task execution or re-entry inside the
Worker from freezing candidates, drawing a result, or publishing a post more than once.

## Identity, Authorization, and Access Control

Application login state and event authorization are separate:

- Ordinary login identifies the organizer and grants access to management pages through a server-side session and secure cookies.
- Creating an event obtains separate Mastodon authorization bound by the application to that event and its required instance connection; it is not shared with the organizer's other events and does not become a browser-held login credential.
- Next.js performs authentication, authorization checks, and privileged Mastodon calls on the server.
- After completed drawing or freeze failure, attempt token revocation through
  the connection registry and delete the event credential ciphertext
  transactionally even when revocation is unconfirmed.

The same identity and authorization rules apply to every organizer origin.
Canonical actor and status URIs are preferred global identifiers. The approved
fallback is the exact Mastodon numeric-ID representation on the bound instance
connection; business code never compares the organizer origin with the Bot
origin or selects behavior through a nullable registration field. URI or
representation collision attempts fail closed.

The pre-freeze authorization-health task performs one check at the configured
lead time before the deadline when scheduled. An invalid credential causes one
localized direct reauthorization notification containing an event-bound,
one-time link. Successful
reauthorization verifies the organizer through the bound connection and
atomically replaces the encrypted credential at most once. Wrong-account,
expired, replayed, purpose-swapped, browser-swapped, or connection-swapped
callbacks leave the current credential unchanged. Freezing independently
validates the credential and exact organizer/target representations again and
follows normal freeze-failure handling if invalid.

`MASTODON_BLOCKED_ORIGINS` applies when provisioning setup or accepting a
renewal. Startup fails if it contains the configured Bot origin. Adding a block
after confirmation does not stop existing-token freeze work, because that work
must either complete through its bound connection or enter normal freeze
failure and cleanup.

The browser must not connect directly to PostgreSQL or receive database passwords, privileged Mastodon tokens, OAuth client secrets, session-signing keys, or internal task
credentials. Public detail data and organizer management data must pass through separate application authorization boundaries.

Event tokens and dynamically registered client secrets must be encrypted with a
separate application key before storage. The key exists only in the runtime
environment. Logs, task payloads, and error messages must not contain plaintext
tokens, client secrets, or complete sensitive OAuth callback parameters.
Durable task payloads carry internal IDs, not credentials.

## External Dependencies

| Dependency | Purpose | Failure Principle |
| --- | --- | --- |
| PostgreSQL and pg-boss | Domain data, sessions, inbound receipts, jobs, recovery episodes, cursors, and audit records | Commit domain state and jobs atomically; migrate before runtime; inspect backlog/dead-letter counts without payload leakage. |
| Masto.js | Typed Mastodon REST client | Pin the version and isolate it behind the project adapter. |
| ws | Notification-only WebSocket transport | Pin the version and isolate streaming-envelope parsing, closure classification, and subscription behind the Worker adapter. |
| Mastodon Streaming API | Real-time Bot notification entry point | Connect through `ws`; supervise connection health and perform disconnect recovery; expose authentication or compatibility failures. |
| Mastodon REST API | OAuth, disconnect recovery, interaction snapshots, block reads, and post publishing | Retry safely; persistent failure marks the event as failed rather than guessing a result. |
| drand Quicknet | Public randomness and verification material | Pin the complete Quicknet endpoint, chain hash, and public key in code; verify metadata and beacons; do not change the frozen candidate list when retrieval fails. |
| OpenAI-compatible model service | User-requested form proposals | Require a hoster-declared zero-retention/no-training policy, send only normalized content warning and visible body, bound and classify failures, and preserve manual creation. |

The isolated system-test external-fake process owns compatible Mastodon,
randomness, and model routers. Typed Mastodon controls select deterministic
favorite, boost, overlap, reply filtering, async-refresh, 4,095/4,096, oversized
response, and source-fault behavior. Fake state exposes only scenario names,
counters, publication metadata, and stable fault state; reply bodies never enter
that state. Model controls select deterministic complete, partial, empty,
malformed, authorization, quota, server-failure, and delayed responses. The
fake validates production envelopes and privacy exclusions and never retains
authorization headers or submitted post text.

## Technical Constraints for Verifiable Drawings

A public event must store enough immutable snapshot material for public inspection and independent recomputation of the selection result. When the candidate count exceeds the requested winner count, it must lock a future randomness round only after completing the candidate snapshot. When no random selection is required, it must instead record that the result was determined without drand.
Random selection follows versioned, deterministic, public rules so that the same candidate snapshot and the same drand value produce the same result. The candidate list and digest make the selected input transparent and stable, but they do not independently attest that Mastodon returned a complete interaction set or that the organizer's private block data was applied correctly. Candidate-list construction is an explicit trust boundary of the deployment.

## Reliability and Observability

- Require idempotency for every external write and task execution to prevent retries from publishing duplicate posts or creating duplicate events.
- Treat the creation link and target post as the confirmation idempotency
  boundary; a lost-response retry returns the stored event rather than requiring
  the deleted pending OAuth grant or reconstructing authorization.
- Protect event advancement with mutual exclusion so the same event cannot be frozen or drawn concurrently.
- Expose cheap, dependency-free liveness states for `web` and `worker`.
  Readiness and business-health contracts remain deferred.
- Record state transitions, connection lifecycles, recovery ranges, external request failures, retries, and administrator alert events, but do not record credentials or
  unnecessary complete candidate payloads.
- Enforce the initiating-account and Bot-wide outbound publication limits at the Mastodon request boundary, and enforce the candidate-count limit during freezing.
- Do not build an administrator dashboard. Provide clear command documentation for manually inspecting state, retrying failed tasks, handling freeze failures, and revoking
  event-scoped authorization.
- The baseline self-deployment documentation must cover image upgrades, database migrations, backup, recovery, logs, TLS, and security updates.

## Pre-Launch Validation Priorities

- On the target Mastodon instance, validate OAuth scopes, OAuth application setup, streaming origin discovery, the `ws` notification-only WebSocket,
  subprotocol authentication, closure detection, notification catch-up pagination, block reads, and reply behavior under every visibility level.
- Deliberately disconnect the network, restart the Worker, and publish multiple mentions during the disconnect window. Confirm that REST catch-up neither loses nor
  processes events twice.
- Simulate connection closure/reset, authentication failure, consecutive `5xx`
  responses, rate limiting, and streaming-origin changes. Verify client
  reconstruction, catch-up, supervision, backoff, and alerting.
- Confirm that a second Worker cannot acquire the deployment-wide advisory lock and exits before consuming the stream or accepting jobs. Validate pg-boss crash recovery and
  idempotency after Worker restarts, duplicate notifications, duplicate jobs,
  external API timeouts, and post-publication failures.
- Run authorization tests against creation and public-detail endpoints. Confirm
  that the frontend and application APIs cannot read authorization material or
  internal task information without permission.
- Confirm that the drand input, candidate snapshot digest, and selection rules allow an independent recomputation.
- Perform the baseline Docker Compose deployment from a blank machine, then complete migration, health-check, backup, and recovery exercises.

## Deferred Technical Decisions

- Exact Dockerfile stage implementation, image names and registry, Compose syntax, reverse proxy, and health-check mechanics. The two-image, same-commit, same-version release
  contract defined above is not deferred.
- Key rotation and operational recovery for encrypted instance-registration and
  event-token material.
- Application session issuance, rotation, invalidation policy, and cookie configuration.
- Additional guarded-transport compatibility exceptions, if later Mastodon
  versions require them. The implemented connection registry,
  canonical-first identity model, OAuth binding, and authoritative target
  mapping are not deferred.
- Specific selection algorithm, candidate ordering rules, and verification page implementation.
- Provider-native model protocols and project-enforced verification of an
  external service's retention or training policy. The implemented adapter is
  provider-neutral within the OpenAI-compatible Chat Completions and structured-
  output contract; the hoster chooses the endpoint and model and declares the
  required privacy policy.
- Additional locale support, translation-management automation, the complete localization build and release pipeline, monitoring services, and administrator alert channels.
