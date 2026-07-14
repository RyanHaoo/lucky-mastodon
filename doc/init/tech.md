# Initial Technical Design for the Mastodon Giveaway Bot

## Document Purpose

This document records the MVP system boundaries, primary components, runtime model, and technical decisions. It is the foundation for a subsequent `speckit plan`.
It intentionally does not define the database schema, API contracts, task payloads, encryption algorithms, or giveaway selection implementation details. See
[prd.md](prd.md) for product goals and [spec.md](spec.md) for functional behavior.

## Technical Goals and Constraints

- Treat open-source development, community contributions, and single-host self-deployment as first-class goals; no specific cloud platform is a runtime prerequisite.
- Use Docker, Next.js 16 App Router, exactly one standalone Node.js Worker, and PostgreSQL as the standard technology stack.
- Use Masto.js for the persistent Mastodon connection. The project implements runtime supervision and data reliability boundaries around it, rather than implementing
  WebSocket protocol parsing, basic reconnection, or resubscription itself.
- Run Next.js and the Worker from the same repository, share domain modules between them, and start separate processes from the same application image.
- Prioritize low operational overhead, observability, and recoverability under low-frequency traffic. Single-host Docker Compose is the baseline deployment model.
- Bind the Bot account to one Mastodon instance while supporting organizers from remote Mastodon instances. Each deployment supports exactly one Bot and one Worker, and the MVP does not connect separate Lucky Mastodon deployments.
- Keep domain logic separate from the Mastodon API adapter to preserve a boundary for future Fediverse platform integrations.
- Define Simplified Chinese (`zh-CN`) as the predefined and default MVP locale. All user-facing frontend and Bot messages must be resolved from localization catalogs or
  equivalent resources and must never be hard-coded in application logic.

## System Components

```txt
Browser
  -> Next.js App Router
       -> Server Components / Server Actions
       -> Route Handlers (application APIs and Mastodon OAuth callbacks)
       -> PostgreSQL
       -> Mastodon REST API
       -> drand
       -> LLM service (only when explicitly requested to parse a form)

Worker
  -> Masto.js -> Mastodon Streaming API notification WebSocket
  -> PostgreSQL durable tasks and event state
  -> Mastodon REST API / drand
```

The baseline Docker Compose deployment includes at least these services:

- `web`: runs the Next.js standalone Node.js server.
- `worker`: runs exactly one instance of the notification stream supervisor and durable task executor, using the same application image as `web`.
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

### Component Usage Guidelines

- Use Server Components by default for route composition and server-side reads.
- Use Client Components for local interaction state, pending feedback, optimistic updates, and browser-only behavior; keep client boundaries close to the interaction.
- Use Server Actions for Web UI mutations, but do not make them wait for Worker tasks or long-running external operations.
- Components and Server Actions must use shared application services rather than embedding domain logic or calling an internal JSON API.
- Use parallel reads and focused Suspense boundaries to prevent slow data from blocking an entire route.
- Prefer shadcn/ui primitives and Lucide icons instead of recreating foundational components.

### Worker

The Worker is one long-running Node.js process. It shares domain services, database access, and Mastodon adapters with `web`, but starts from a separate entry point.
The notification stream supervisor and task execution loop run concurrently inside this one process. Running multiple Worker processes in one deployment is unsupported.

The Worker is responsible for:

- Establishing and restoring the Bot's persistent Mastodon notification connection through Masto.js, supervised by the Worker supervisor.
- Persisting inbound notifications and creating subsequent domain tasks.
- Claiming due tasks and advancing event lifecycles, candidate freezing, randomness-source waiting, and result notifications.
- Performing retries, mutual exclusion, lease renewal, and failure recording.

At startup, the Worker acquires one deployment-wide, session-scoped PostgreSQL advisory lock through a dedicated connection and retains it for its lifetime. If the lock is
already held, the additional Worker exits without opening a Mastodon connection or claiming tasks. If the dedicated connection is lost, the Worker shuts down rather than
continuing without singleton enforcement. A unique constraint on the notification ID still preserves idempotency across stream recovery and duplicate delivery.

### Localization Boundary

The MVP has one predefined and default locale: Simplified Chinese (`zh-CN`). The following implementation contract applies to the MVP:

- Every user-facing string in the frontend and every user-facing Bot message is resolved from localization catalogs or equivalent locale resources.
- User-facing Simplified Chinese text is stored as locale data, not embedded in components, route handlers, Worker logic, domain services, or message-building code.
- Domain logic, source-code identifiers, and localization resource keys use English.
- Support for additional locales and a complete translation-management, build, and release pipeline is deferred. MVP implementation still requires a basic `zh-CN` catalog.

This document defines the contract only. It does not require initializing localization files, directories, dependencies, or framework integration at this stage.

## Mastodon Data Flow

### Persistent Notification Connection

The normal path does not poll notifications periodically. The Worker uses the streaming client from
[Masto.js](https://github.com/neet/masto.js) to establish a notification-only WebSocket:

```ts
import { createStreamingAPIClient } from "masto";

const streaming = createStreamingAPIClient({
  streamingApiUrl,
  accessToken: botUserToken,
  retry: maxAttemptsPerCycle,
});

const subscription = streaming.user.notification.subscribe();

for await (const event of subscription) {
  await persistInboundNotification(event);
}
```

The Worker first discovers the streaming origin from `configuration.urls.streaming` in the instance information. If the instance does not provide a separate address,
it uses the regular instance address and the official redirect semantics. Masto.js connects to `/api/v1/streaming` and subscribes to `user:notification`, not the full
home timeline. The Bot user token must have the `read:statuses` and `read:notifications` scopes. The token must be transmitted through Mastodon's officially supported
`Sec-WebSocket-Protocol`; it must not use an `access_token` URL query parameter that could enter access logs.

### Masto.js Adapter Boundary

Masto.js is responsible for:

- The WebSocket handshake, Mastodon streaming envelope parsing, and notification type conversion.
- Notification-only subscription.
- Exponential-backoff reconnection after a connection closes.
- Automatic resubscription after establishing a new connection.
- A closable client and asynchronous event iteration interface.

Domain logic must not depend directly on Masto.js types. At the boundary, the Mastodon adapter converts library events into the project's own inbound notification data
structure, allowing the client to be tested, upgraded, or replaced. Masto.js does not access PostgreSQL and is not responsible for cursors, event replay, task creation,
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

- Masto.js handles exponential-backoff reconnection and resubscription within one client lifecycle.
- Each client permits only a bounded number of consecutive retries. After reaching the limit, the Worker supervisor closes that client and starts another connection cycle
  using a jittered strategy with a maximum delay, avoiding either an unbounded rapid retry loop or unbounded backoff.
- The Worker records the connection establishment time, latest ping/pong or event time, consecutive failure count, and current streaming origin.
- The adapter exposes ping/pong through Masto.js's custom WebSocket implementation hook. If no pong arrives before the liveness timeout, it closes the client and lets the
  normal recovery flow take over, preventing a half-open connection from hanging indefinitely.
- Authentication failure, insufficient scopes, or an instance that explicitly does not support streaming causes a visible blocked state and an administrator notification;
  the Worker must not retry these failures indefinitely at high frequency.
- Connection preflight checks and handshake errors distinguish permanent failures from transient failures. `401` and `403` do not enter blind retries, `429` honors
  `Retry-After`, and only network failures, `5xx` responses, and abnormal closures enter the reconnection policy.
- On `SIGTERM`, the Worker stops claiming new tasks, closes the persistent connection through Masto.js `close()`, and completes database transactions already being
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

The persistent connection replaces only periodic polling for Bot mention notifications. After an event closes, favorites, boosts, block lists, and target-post reads still
use paginated Mastodon REST API requests. Publishing posts, OAuth, and token revocation also continue to use their corresponding REST endpoints. A unified Mastodon adapter
executes these requests with timeouts, rate limiting, retries, and idempotency protection.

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

PostgreSQL stores event domain data, identity associations, encrypted authorization data, audit information, inbound notifications, processing positions, and recoverable
task state. The task table is the source of truth for work and supports at least:

- Stable task IDs, task types, and idempotency keys.
- `run_at`, priority, attempt count, and maximum attempt count.
- Claimant, lease expiration, and heartbeat.
- Success, retryable failure, and terminal failure states.
- The minimum necessary error summary and a manual retry entry point.

The task executor uses transactions and row locks to claim tasks safely. After a process crash, the restarted Worker can reclaim a task whose lease has expired.
PostgreSQL `LISTEN/NOTIFY` may provide a low-latency wake-up signal for new tasks, but it does not replace the durable task table. The Worker must also scan due tasks
periodically to recover from lost transient notifications.

Time-consuming operations are decomposed into small, idempotent, durable tasks, such as paginated interaction collection, snapshot construction, randomness-source waiting,
and notification publishing. Tasks resume from saved state rather than depending on process memory, a single timer, or one function invocation completing the entire operation.

Candidate freezing uses one resumable collection pass. The system records the pass start and completion times, persists each completed page and its continuation cursor, and
does not refresh completed pages during that pass. A failed page may be retried idempotently from its saved cursor. Accounts are deduplicated by stable Mastodon identity.
An account that satisfies the selected interaction requirement at the start of the pass and retains every required interaction until completion must be present in the
frozen candidate list unless a fixed exclusion applies. The implementation does not promise a specific outcome for eligibility-relevant interactions or block state that
changes after the pass begins.
If the pass cannot complete within its retry policy, the event enters freeze failure handling instead of silently starting a new collection pass.

## Lifecycle Scheduling

The Worker advances events based on `run_at` in the task table and does not depend on an external platform Cron:

- Creating or editing an event writes a closing task. Changing the closing time updates or replaces the previous task using a stable idempotency key.
- If the current deadline is at least 24 hours away, creation or editing schedules one authorization-health task for 24 hours before that deadline. If less than 24 hours remains, it removes any pending health task and relies on authorization validation during freezing.
- After an event closes, tasks perform one resumable, paginated collection pass over interactions and block information and build a candidate snapshot from its persisted observations.
- After freezing the candidate snapshot, the system writes the corresponding snapshot material for every candidate-count outcome.
- If the candidate count exceeds the requested winner count, the system locks a future drand round and waits for its value. Otherwise, it records that randomness was unnecessary and determines the zero-winner or everyone-wins result directly.
- Waiting for the randomness source, when required, and sending result notifications run as retryable tasks.
- Once a result is determined, it cannot be drawn again; publication failure retries only the notification.

Every state transition must be protected by database transactions, version numbers, or conditional updates to prevent concurrent task execution or re-entry inside the
Worker from freezing candidates, drawing a result, or publishing a post more than once.

## Identity, Authorization, and Access Control

Application login state and event authorization are separate:

- Ordinary login identifies the organizer and grants access to management pages through a server-side session and secure cookies.
- Creating an event obtains separate Mastodon authorization bound by the application to that event; it is not shared with the organizer's other events and does not become a browser-held login credential.
- Next.js performs authentication, authorization checks, and privileged Mastodon calls on the server.
- After event cancellation, completed drawing, or freeze failure, revoke and delete that event authorization.

The pre-freeze authorization-health task performs one check 24 hours before the deadline when scheduled. An invalid credential causes one localized direct reauthorization
notification containing an event-bound, one-time link. Successful reauthorization replaces the encrypted credential for that event. Freezing independently validates the
credential again and follows normal freeze-failure handling if it is invalid. The specific Mastodon request used for the health check and its request-level retry behavior
are deferred to implementation planning.

Remote-instance organizers are part of the MVP capability contract. The exact mechanisms for discovering and validating an organizer's home instance, establishing OAuth
client credentials there, mapping the federated target post to its authoritative representation, and handling instance compatibility are deferred to implementation planning.
Those deferred mechanisms must preserve the same authorization, token-isolation, and failure-handling boundaries defined here.

The browser must not connect directly to PostgreSQL or receive database passwords, privileged Mastodon tokens, OAuth client secrets, session-signing keys, or internal task
credentials. Public detail data and organizer management data must pass through separate application authorization boundaries.

Event tokens must be encrypted with a separate application key before storage. The key exists only in the runtime environment. Logs, task payloads, and error messages
must not contain plaintext tokens or complete sensitive OAuth callback parameters. The exact session format, encryption algorithm, key rotation, and revocation flow are left
to the subsequent technical plan.

## External Dependencies

| Dependency | Purpose | Failure Principle |
| --- | --- | --- |
| PostgreSQL | Domain data, sessions, inbound events, tasks, cursors, and audit records | Do not advance the cursor or state when a write fails; provide backup and recovery procedures. |
| Masto.js | Notification-only WebSocket client and event types | Pin the version and isolate it behind the project adapter; library reconnection does not replace durable catch-up recovery. |
| Mastodon Streaming API | Real-time Bot notification entry point | Connect through Masto.js; supervise connection health and perform disconnect recovery; expose authentication or compatibility failures. |
| Mastodon REST API | OAuth, disconnect recovery, interaction snapshots, block reads, and post publishing | Retry safely; persistent failure marks the event as failed rather than guessing a result. |
| drand | Public randomness and verification material | Do not change the candidate list after freezing it; retry when randomness retrieval fails. |
| LLM service | User-requested form prefill | Send only the target post body; failure does not prevent manual creation or the drawing. |

## Technical Constraints for Verifiable Drawings

A public event must store enough immutable snapshot material for public inspection and independent recomputation of the selection result. When the candidate count exceeds the requested winner count, it must lock a future randomness round only after completing the candidate snapshot. When no random selection is required, it must instead record that the result was determined without drand.
Random selection follows versioned, deterministic, public rules so that the same candidate snapshot and the same drand value produce the same result. The candidate list and digest make the selected input transparent and stable, but they do not independently attest that Mastodon returned a complete interaction set or that the organizer's private block data was applied correctly. Candidate-list construction is an explicit trust boundary of the deployment.

A private event must still retain enough internal evidence for the organizer to inspect the result, but it does not expose the candidate list or random verification
material publicly.

## Reliability and Observability

- Require idempotency for every external write and task execution to prevent retries from publishing duplicate posts or creating duplicate events.
- Protect event advancement with mutual exclusion so the same event cannot be frozen or drawn concurrently.
- Expose liveness and readiness states for `web` and `worker`. The Worker must not report ready while the persistent connection is disconnected, recovery has a backlog, or
  task leases are stalled.
- Record state transitions, connection lifecycles, recovery ranges, external request failures, retries, and administrator alert events, but do not record credentials or
  unnecessary complete candidate payloads.
- Enforce the initiating-account and Bot-wide outbound publication limits at the Mastodon request boundary, and enforce the candidate-count limit during freezing.
- Do not build an administrator dashboard. Provide clear command documentation for manually inspecting state, retrying failed tasks, handling freeze failures, and revoking
  event-scoped authorization.
- The baseline self-deployment documentation must cover image upgrades, database migrations, backup, recovery, logs, TLS, and security updates.

## Pre-Launch Validation Priorities

- On the target Mastodon instance, validate OAuth scopes, OAuth application setup, streaming origin discovery, the Masto.js notification-only WebSocket,
  subprotocol authentication, ping/pong, notification catch-up pagination, block reads, and reply behavior under every visibility level.
- Validate event creation and identity verification for an organizer hosted on a remote Mastodon instance, including a clear failure when the remote instance is unavailable or incompatible.
- Use a test account that the Bot does not follow and, preferably, that does not follow the Bot. Publish a `private` target post that directly mentions the Bot and verify
  that it enters the system through the persistent connection and completes the B/C/D notification chain.
- Deliberately disconnect the network, restart the Worker, and publish multiple mentions during the disconnect window. Confirm that REST catch-up neither loses nor
  processes events twice.
- Simulate a half-open connection with no pong, exhausted Masto.js retries, authentication failure, consecutive `5xx` responses, rate limiting, and streaming origin changes.
  Verify client reconstruction, supervision, backoff, and alerting.
- Confirm that a second Worker cannot acquire the deployment-wide advisory lock and exits before consuming the stream or claiming tasks. Validate task-lease recovery and
  idempotency after Worker restarts, duplicate notifications, duplicate tasks, external API timeouts, and post-publication failures.
- Run authorization tests against public detail and management endpoints. Confirm that the frontend and application APIs cannot read private events, authorization
  material, or internal task information without permission.
- Confirm that the drand input, candidate snapshot digest, and selection rules allow an independent recomputation.
- Perform the baseline Docker Compose deployment from a blank machine, then complete migration, health-check, backup, and recovery exercises.

## Deferred Technical Decisions

- Database schema, fields, indexes, task payloads, and the specific database access library.
- Exact configuration for the application image, Compose file, reverse proxy, and health checks.
- Encryption algorithm and key-management approach for one-time tokens.
- Application session issuance, rotation, invalidation policy, and cookie configuration.
- Remote organizer home-instance discovery and validation, OAuth application registration or configuration, authoritative target-post mapping, compatibility policy, and related security controls.
- Worker process model, pinned Masto.js version, client adapter, WebSocket health supervision, singleton advisory-lock key, and task-claiming SQL implementation.
- Specific selection algorithm, candidate ordering rules, and verification page implementation.
- LLM provider, model, quotas, content retention, and failure-degradation policy.
- Additional locale support, translation-management automation, the complete localization build and release pipeline, monitoring services, and administrator alert channels.
