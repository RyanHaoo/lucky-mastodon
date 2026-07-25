# Docker Compose Operations

This guide covers the local and self-hosted Compose stack. See the repository [agent guide](../../AGENTS.md) for architecture and development ownership.

> [!IMPORTANT]
> The stack implements public/unlisted favorite, boost, reply, and inclusive-OR
> eligibility with deterministic representative coverage across two Mastodon
> origins. Favorite, boost, reply, and inclusive-OR behavior completed
> controlled two-origin live staging validation, including renewal through
> freeze, credential cleanup, and verified Quicknet randomness. The broader MVP
> remains incomplete; process health alone is not a product-readiness signal.

## Prerequisites

Install Docker Engine or Docker Desktop with Docker Compose v2.

## Configure the Environment

Create the local environment file from the tracked example:

```powershell
Copy-Item .env.example .env
```

Review the values before starting the stack:

- `WEB_PORT` selects the host port for the web application.
- `IMAGE_PREFIX`, `APP_VERSION`, and `SOURCE_REVISION` identify both application images from the same release.
- `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD` configure PostgreSQL.
- `APP_ORIGIN` is the externally reachable web origin included in Bot links.
- `MASTODON_ORIGIN`, `MASTODON_CLIENT_ID`, `MASTODON_CLIENT_SECRET`, and
  `MASTODON_BOT_ACCESS_TOKEN` configure the Bot instance. The client ID and
  secret are supplied to both web and Worker: web uses them for OAuth and Worker
  uses them to validate and revoke configured-origin event tokens. Other
  organizer origins are derived from trusted actor/status data and never
  entered by users.
  The configured OAuth application must register the exact callback
  `${APP_ORIGIN}/api/auth/mastodon/callback` and at least
  `read:accounts read:blocks read:statuses`. Favorite, boost, and reply
  collection use `read:statuses`; do not add a new `read:favourites` grant. The application
  requests `read:search` only for an exceptional creation attempt whose bound
  connection lacks a target-status representation; ordinary creation and every
  renewal omit it. Dynamically registered applications include `read:search`
  so they can support that fallback.
- `MASTODON_BLOCKED_ORIGINS` is a comma-separated list of normalized HTTPS
  origins. A block stops new setup and renewal but does not invalidate an
  already-confirmed event's existing credential. Configuration is invalid and
  startup fails if this list contains the configured `MASTODON_ORIGIN`.
- `MASTODON_API_ORIGIN` optionally overrides only server-side Mastodon REST and
  streaming transport for the configured Bot origin. It never routes other
  instance connections. Leave it blank for normal deployments so the canonical
  `MASTODON_ORIGIN` is used for both configured transport and public links.
- `CREDENTIAL_ENCRYPTION_KEY` is a base64-encoded 32-byte server-side key for
  event-scoped credentials.
- `EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS` controls how long before an
  event deadline the one-shot authorization-health task runs. It defaults to
  `86400` (24 hours) and must be a positive signed 32-bit integer. It is passed
  only to `web`, which schedules the durable task during event confirmation;
  Worker executes the persisted schedule without reading this setting.
- `LLM_API_BASE_URL`, `LLM_API_TOKEN`, `LLM_MODEL`, and
  `LLM_ZERO_RETENTION_DECLARED` enable optional model assistance. The base URL
  identifies an OpenAI-compatible API root, `LLM_API_TOKEN` is a server-only
  bearer credential, and the declaration must be exactly `true` to state that
  the selected service neither retains submitted content nor uses it for
  training.
- `LLM_MAX_REQUESTS_PER_CREATION_LINK` defaults to `5`, and
  `LLM_REQUEST_TIMEOUT_MS` defaults to `15000`. Both must be positive signed
  32-bit integers.
- Compose constructs the matching `DATABASE_URL` and supplies it to both application containers.

Changing `EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS` affects only events
confirmed after `web` is recreated. Existing durable task schedules are not
rewritten.

All four required model values must be valid before assistance is enabled.
Leaving them unset disables assistance; partial or invalid configuration fails
closed only for that capability and does not block manual creation, web startup,
or liveness. Model settings are passed only to `web`, never to Worker,
PostgreSQL, browser code, or health output.

Use an `https:` model endpoint across public or otherwise untrusted networks.
Plain `http:` is accepted only for loopback, a single-label internal service,
or a hoster-controlled private network such as the isolated Compose fake. The
application does not follow model-service redirects. The project does not
verify an external provider's retention behavior: before setting
`LLM_ZERO_RETENTION_DECLARED=true`, the hoster must select and review a service
and model whose actual policy satisfies the declaration shown to organizers.

Production randomness is not runtime-configurable. The Worker pins the complete
Quicknet endpoint, chain hash, and public key in code and always verifies chain
metadata and beacon signatures.

Guarded discovery and dynamically encountered instance traffic reject credentials in URLs, HTTP, IP literals,
custom ports, private/special DNS answers, DNS rebinding, cross-origin
redirects, oversized responses, and incompatible OAuth metadata. Do not place a
general forward proxy, redirector, or DNS override in front of this boundary.
System-test origin mappings are test-only and must never appear
in production environment files or Compose overrides.

Apply the complete migration chain before starting the matched web/Worker
release; the Compose `migrate` service enforces this order. Migration `0006`
backfills historical rule values as favorite with `legacy_favorite_v1`, upgrades
stored confirmation drafts to schema version 2, and leaves frozen draw material
unchanged. Do not reset a database to apply this feature. Resetting any
non-disposable environment, including staging, requires separate authorization
and exact target verification. After completion or freeze failure, cleanup
attempts token revocation through the event connection once and then deletes stored event
credential ciphertext even when revocation cannot be confirmed. Operators may
inspect only the stable cleanup outcome code; tokens, registration secrets,
callbacks, block data, and raw Mastodon responses must not enter diagnostics.

`POSTGRES_PASSWORD` is required and has no default. Generate a URL-safe random
value, such as 24 random bytes represented as 48 hexadecimal characters, and
paste it into `.env`:

```powershell
$bytes = [byte[]]::new(24)
[System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
[Convert]::ToHexString($bytes).ToLowerInvariant()
```

Generate `CREDENTIAL_ENCRYPTION_KEY` independently from the database password:

```powershell
$bytes = [byte[]]::new(32)
[System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
[Convert]::ToBase64String($bytes)
```

Mastodon client secrets, Bot tokens, model API tokens, and encryption keys are
deployment secrets. Never commit populated values or reuse the tracked Compose
validation placeholders outside isolated tests. Do not place `LLM_API_TOKEN`,
authorization headers, prompts, completions, source post text, or complete
provider errors in shell output, tickets, screenshots, or diagnostics.

Compose embeds the same value into `DATABASE_URL`, so do not use characters
that require URL percent-encoding. Validate the resolved configuration before
starting containers:

```powershell
docker compose config --quiet
```

## Start and Inspect

Build the application images and start the stack:

```powershell
docker compose up --build --detach
docker compose ps --all
```

Compose waits for PostgreSQL health, runs the one-shot `migrate` service, and
starts web and Worker only after migration succeeds. Confirm that `migrate`
exited with status `0` and that `web`, `worker`, and `postgres` report
`healthy`.

The migrated schema includes the instance registry, global account and
target identities, connection-scoped representations, non-null event
connection bindings, canonical rule arrays, bound Bot identities, source-neutral
candidate observations, source-tagged freeze cursors, stored source snapshots,
and the per-link assistance-attempt counter. Historical events retain
`legacy_favorite_v1`; new events require `engagement_or_v1` and a bound Bot.
Repository compatibility code also treats pre-feature snapshot/cursor/task
shapes as legacy favorite-only work. Do not start web or Worker against an
older schema.

The web service publishes the configured `WEB_PORT`. With the example settings, inspect the page and liveness interface at:

- `http://localhost:3000/`
- `http://localhost:3000/api/health/live`

The Worker health port is intentionally not published. Inspect it from inside the container:

```powershell
docker compose exec worker node -e "fetch('http://127.0.0.1:3001/health/live').then(async response => { console.log(response.status, await response.text()); process.exit(response.ok ? 0 : 1); })"
```

These application checks represent process liveness only. PostgreSQL uses `pg_isready`; no application readiness or dependency-state contract exists yet.

## Logs and Shutdown

Follow service logs:

```powershell
docker compose logs --follow migrate web worker postgres
```

Stop containers while preserving PostgreSQL data:

```powershell
docker compose down
```

The named PostgreSQL volume survives ordinary shutdown. `docker compose down --volumes` deletes it and is destructive.

## Interactive Local Full Stack

Use the isolated interactive stack when a developer or agent needs to inspect
the production-image web and Worker flow manually against deterministic local
Mastodon, randomness, and model services:

```powershell
npm run dev:system
```

This is not a hot-reload command and not an automated test. It builds and starts
an isolated Compose project, applies migrations, prints its access information,
and then remains attached to an interactive prompt. Initial application state
is empty: no organizer, creation link, event, or notification is seeded merely
by starting the command.

Do not open the browser until the complete ready block appears:

```text
DEV_SYSTEM_READY
project=<generated-compose-project>
web=<loopback-web-url>
artifacts=<absolute-artifact-directory>
dev-system>
```

The command interface is:

```text
prepare <organizer-origin> <mastodon-scenario> <model-scenario> [delay-ms]
model <model-scenario> [delay-ms]
state
help
stop
```

- `prepare` explicitly prepares one browser-ready creation flow.
  `organizer-origin` is `configured` or `other`; the Mastodon scenario controls
  behavior independently. An optional integer delay from 0 through 60000
  configures the model response delay in milliseconds.
- `model` changes the model scenario and optional delay without preparing a new
  Mastodon creation flow.
- `state` prints the current content-safe fake state; `help` repeats the command
  contract.
- `stop` is the supported shutdown path. It stops the exact generated Compose
  project, removes its disposable volume, generated images, and temporary
  environment file, then prints `DEV_SYSTEM_STOPPED`.

Interactive automation should delimit output with these exact markers:

```text
COMMAND_STARTED <command>
COMMAND_OK <command>
COMMAND_FAILED <command> <code>
DEV_SYSTEM_STOPPED
DEV_SYSTEM_FAILED <code>
```

The harness routes preparation, model configuration, and state reads through
the typed `createLocalTestClient` preparation, `configureMastodon`,
`configureModel`, and `readState` operations. Treat that client and
`@lucky-mastodon/external-fakes/contracts` as the test-control boundary; do not
drive private fake routes directly from browser code or one-off scripts.

### Agent Session Procedure

Start `npm run dev:system` only in a yielded persistent PTY. Wait for
`DEV_SYSTEM_READY`, record the printed `project=`, `web=`, and `artifacts=`
values, and immediately announce readiness. Use a subsequent bounded browser
operation for manual visual inspection and send `prepare`, `model`, `state`, or
`help` through that same PTY's stdin. In a finally-style cleanup, send `stop`
and wait for `DEV_SYSTEM_STOPPED`; do not leave the attached command or its
containers running after inspection.

If the process is lost before graceful cleanup, use only the exact value from
its `project=` marker. In PowerShell, replace the placeholder once and inspect
the value before running the destructive command:

```powershell
$devSystemProject = "<exact project marker value>"
docker compose --env-file "$env:TEMP\$devSystemProject.env" --file compose.yaml --file compose.test.yaml --project-name $devSystemProject down --volumes --remove-orphans --timeout 10
```

This is fallback cleanup only. Raw Compose `down` removes that project's
containers, network, and disposable volume, but it does not remove the generated
images or temporary environment file; normal `stop` remains the only supported
complete cleanup. Never substitute the normal developer project or a
`lucky-mastodon-test-*` system-test project.

`dev:system` and `npm run test:system` use distinct generated project names,
temporary environments, random loopback ports, volumes, image tags, and artifact
directories. They may run concurrently and must not seed, inspect, stop, or
clean up each other's resources.

## Instance Authorization and Recovery

Creation and renewal use the connection stored with the link or event; never
repair a failure by editing an origin, connection ID, account representation,
or target representation in PostgreSQL. For a scheduled invalid-token result,
use the one-time renewal link delivered by the Bot. A wrong-account, expired,
replayed, purpose-swapped, browser-swapped, or connection-swapped callback must
leave the existing credential unchanged; create a new renewal link only through
the normal idempotent task path.

A blocked origin stops new setup and renewal. It does not authorize an operator
to cancel an existing-token freeze. Unsafe, incompatible, unavailable,
malformed, and identity-mismatch outcomes are stable content-free failure
classes; inspect service health and those codes, not raw response bodies.
Completion and freeze-failure cleanup attempt revocation and always delete the
event credential ciphertext. An unconfirmed revocation is an operational
outcome, not permission to restore the deleted token from logs or artifacts.

## Model Compatibility and Failure Inspection

Before enabling a hoster-selected model for organizers, run the opt-in synthetic
compatibility evaluation. If the six model values are already exported in the
current process, use:

```powershell
npm run evaluate:model --workspace @lucky-mastodon/web
```

For the ignored staging file, Node.js 24 can load it without echoing its token:

```powershell
node --env-file=.env.staging --import tsx apps/web/scripts/evaluate-model.ts
```

The evaluator makes ten live requests using the production prompt, schema,
adapter, and semantic filter. It prints versions, aggregate scores, and failing
case IDs only, and exits nonzero when clear supported-field accuracy is below
90% or any expected omitted value is accepted. It does not print or persist
synthetic source text, prompts, completions, or the token. This command is
explicitly opt-in and is not part of `npm test`, `npm run test:all`, or CI.

For deployment failures, start with the localized page capability state and
safe service status:

```powershell
docker compose ps --all
docker compose logs migrate web
```

`not_configured` means all model settings are absent. `invalid_configuration`
means one or more required categories, the URL, declaration, maximum, or
timeout failed validation; correct the environment and recreate `web`.
Provider authentication, quota, timeout, malformed-output, and availability
failures consume the reserved attempt but preserve manual creation. Exhaustion
is per creation link and is not reset by restarting or reloading the page.

Keep diagnostics content-free. Do not enable provider/SDK body logging or share
raw provider errors. `docker compose config --quiet` is safe for validation;
the non-quiet form expands environment values and its output must be treated as
secret because it can include `LLM_API_TOKEN` and other credentials.

## Automated System Test

Install the pinned Chromium revision once after installing dependencies:

```powershell
npm run test:browser:install
```

Run the isolated end-to-end core-path check from the repository root:

```powershell
npm run test:system
```

`npm run test:compose` remains an alias for compatibility. The harness builds
uniquely tagged production web and Worker images plus a test-only external-fake
image from its own multi-stage Dockerfile. The fake is a private npm workspace
that consumes the repository lockfile, bundles its TypeScript and Express server,
and copies only the resulting JavaScript artifact into its runtime image. The
harness starts isolated PostgreSQL storage, runs the declarative migration
service, verifies network isolation and runtime hardening, runs Playwright and
accessibility checks, then performs destructive Worker shutdown and restart
checks.

The external-fake image provides independently owned Mastodon HTTP/WebSocket,
drand-compatible randomness, and OpenAI-compatible model modules plus
`/health/live`. The system test uses
`MASTODON_ORIGIN` as a canonical host URL while `MASTODON_API_ORIGIN` points the
containers at the internal fake transport. Its Compose overlay starts the same
production Worker image with `--use-system-test-randomness`, selecting the fixed
local randomness fake without exposing a production environment setting. It
never contacts live services.

Mastodon fake controls keep `organizerOrigin` (`configured` or `other`)
independent from `mastodonScenario`. Behavior names describe the outcome rather
than an origin placement, including `oauth-author-mismatch`, `oauth-denied`,
`status-mismatch`, `authorization-invalid`, `metadata-incompatible`,
`pkce-unsupported`, `scope-unsupported`, `response-malformed`, `rate-limited`,
`outage`, `cross-origin-redirect`, and `actor-uri-missing`.
The typed client separately selects `favorite`, `boost`, `reply`,
`all-overlap`, `limit-4095`, `limit-4096`, `reply-refresh`, or
`reply-saturated` engagement fixtures. Source faults use `favorite_page`,
`boost_page`, or `reply_context`; an explicit oversized-response fault proves
the 64 MiB reply guard. Content-safe state reports only source read counters and
whether a reply refresh remains pending. It never returns reply bodies.

The model fake supports deterministic successful, partial, empty, malformed,
failure, and delayed responses. Its test controls retain scenario state and
counters only; they do not retain submitted post text or authorization headers.
Compose assertions verify that only `web` receives model configuration and that
the fake remains on the private application network.

Every run uses generated credentials, random web, fake-service, and PostgreSQL
host ports, disposable storage, and a unique Compose project. PostgreSQL is
published only by the test overlay so the E2E helper can advance the event
deadline and close-task schedule; the real Worker performs subsequent product
work. Failure diagnostics are written to
`artifacts/compose/` with generated secrets redacted. Automated assertions also
reject OAuth callback fragments/codes/state, fixture credentials, target
content, candidate handles and actor URIs, and organizer block fixtures. Keep
manual diagnostics to stable content-free result codes and aggregate service
state. The harness removes its
containers, networks, volume, environment file, and images from a finally path,
including after interruption.

The system test captures explicit Playwright checkpoint screenshots as
Playwright attachments by default. Playwright also captures failure screenshots
by default. Set `TEST_SCREENSHOTS=0` before invoking the system test to disable
both screenshot paths. Screenshots are inspection artifacts only and are not
compared or uploaded.

## Image and Release Coupling

Compose builds separate web and Worker images because their runtime artifacts differ. Both image names derive from one `IMAGE_PREFIX`, and both receive the same `APP_VERSION` and `SOURCE_REVISION`. Treat them as inseparable artifacts of one application release and upgrade them together.

The production Dockerfile uses BuildKit cache mounts for npm downloads and the
Next.js build cache. The system harness deliberately does not prune the shared
machine-wide builder cache. Inspect it with `docker buildx du` and prune it only
as an explicit local maintenance action.

## Build Once and Deploy to Staging

The unified baseline requires a staging data reset, but this guide does not
authorize one. Before any reset or deployment, obtain explicit authorization,
resolve and display the exact remote Compose project and PostgreSQL volume, and
verify that matched web and Worker images come from the same source revision.
Do not reuse a generic project name or infer the target from an environment
variable alone. The deployment helper does not reset PostgreSQL; an authorized
reset must be completed and verified separately before it applies the baseline.

The release helper creates environment-neutral web and Worker images and saves
them as one reusable release directory:

```sh
npm run release:build
```

The default platform is `linux/amd64`; pass `-- --platform linux/arm64` when a
different target is required. Dirty worktrees are allowed and receive a
timestamped `dirty` suffix. Artifacts are written under the Git-ignored
`artifacts/releases/<version>/` directory and contain `images.tar`, the exact
`compose.yaml` paired with the images, and `.env.release` with the application
version and source revision.

Create the ignored staging configuration from the tracked template, then fill
the Mastodon application and Bot credentials:

```sh
cp .env.staging.example .env.staging
```

`STAGING_SSH_TARGET` refers to an alias in the user's OpenSSH config. The
remote account must be able to run Docker without `sudo`, and
`STAGING_REMOTE_DIRECTORY` must already exist and be writable by that account.
All blank values, including the PostgreSQL password and credential encryption
key, must be filled before deployment. The helper reads but never modifies this
file.

Deploy an existing release directory without rebuilding it:

```sh
npm run deploy:staging -- artifacts/releases/<version>
```

Use `--env <path>` after the release directory to select another staging file.
The deployer uploads the release over SSH, validates Compose, and verifies the
code-pinned Quicknet chain before installing the configuration. It also uses
the candidate Worker image and the configured Bot token to verify the Mastodon
application's base scopes and exact callback URI. Either preflight fails before
the installed Compose files or running services are changed. The deployer then
waits for PostgreSQL health, runs migrations, starts web and Worker, waits for
their healthchecks, prints service status, and verifies the public web health
URL. It never removes the PostgreSQL volume or prunes old images. Configured
connection policy is reconciled in place during Worker startup, preserving
existing event and representation bindings.

The staging web port should remain bound to `127.0.0.1` until a TLS reverse
proxy is configured. Production promotion should consume the same release
directory with a separate environment file; it must not rebuild the release.

## Instance Availability and Queue Operations

The Worker receives these optional settings:

```dotenv
CREATION_LINK_VALIDITY_SECONDS=172800
FREEZE_RECOVERY_WINDOW_SECONDS=86400
```

Both must be positive integer seconds. The first defaults to 48 hours and is
captured when the Bot-host accepts or reconciles the creation-link post. The
second defaults to 24 hours and is captured when freezing is first blocked.
Changing either setting affects only boundaries captured afterward.

Run `npm run db:migrate` before updated web/Worker containers. Migration owns
the pg-boss schema and named queues; runtime must not create or migrate them.
During the rollback window, retain the legacy task table for old binaries, but
the updated runtime neither writes nor executes it.

Use content-free aggregate queries when diagnosing recovery:

```sql
SELECT name, state, count(*) FROM pgboss.job GROUP BY name, state;
SELECT operation_family, state, count(*)
  FROM instance_operation_recoveries
 GROUP BY operation_family, state;
SELECT kind, state, count(*) FROM bot_publications GROUP BY kind, state;
```

An `ambiguous` publication must be reconciled; do not manually repost it.
`permanent_failed` is terminal. A `freeze_delayed` event may resume only before
its stored `freeze_recovery_expires_at`; never clear that boundary to reopen an
expired event. Source-tagged cursors must resume the same favorite, boost, or
reply phase; do not rewrite a cursor or replace the stable freeze task key to
skip a failed source. Restart the single Worker normally after restoring
connectivity: durable observations, jobs, and recovery episodes remain in
PostgreSQL. Graceful shutdown waits for the pg-boss worker to stop before
closing the database connection.

Rollback must use a binary compatible with the retained application and queue
schemas. Do not drop `pgboss`, truncate job tables, delete recovery episodes, or
reset the PostgreSQL volume as part of rollback.

## Deployment Boundaries

- PostgreSQL is attached only to an internal database network. Web and Worker
  join both the application and database networks. The isolated test overlay
  makes that network and a random PostgreSQL host port reachable only for its
  disposable harness.
- Application containers use read-only root filesystems, drop all Linux
  capabilities, and prevent privilege escalation.
- The Worker health port remains internal to the Compose network.
- Terminate TLS in an external reverse proxy or ingress before exposing the web application.
- The Worker owns Mastodon streaming, durable core-path tasks, candidate freeze,
  drawing, publication, recovery, and unsupported-interaction feedback.
- Database migrations run through the declarative one-shot Compose service.
  Backups, restore testing, production upgrades, and disaster recovery
  procedures are not defined by this core-path feature.
- Healthchecks remain liveness-only; dependency readiness and broader production
  operations are not defined by this core-path feature.
