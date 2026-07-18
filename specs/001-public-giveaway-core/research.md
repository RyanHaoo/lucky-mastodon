# Research: Public Giveaway Core Path

## Decision: Same-Instance Organizer Scope

Use same-instance organizers only for this core path. The authorized organizer
account must be verified against the Bot deployment's supported Mastodon
instance and the target post author.

**Rationale**: This keeps the first complete path narrow while avoiding the
remote-instance OAuth, account discovery, and authoritative status-mapping
work that belongs in a later feature.

**Alternatives considered**:

- Full remote support: rejected for this unit because it expands federation and
  OAuth compatibility scope.
- Silent remote fallback: rejected because it would mislead organizers and
  conflict with the final product behavior.

## Decision: Direct Organizer-Only Creation Link

Deliver the one-time creation link in a direct organizer-only Bot reply to the
target post.

**Rationale**: Public or unlisted setup links would expose organizer-only state.
A direct reply preserves the target-post anchor while keeping authorization
setup private.

**Alternatives considered**:

- Public setup reply: rejected because creation-link leakage is unnecessary.
- Web-only pending list: rejected because the product starts from a Mastodon
  mention and should give the organizer an immediate next step.

## Decision: Server-Side Sessions and Event-Scoped Authorization

Use a server-side web session identified by a secure HttpOnly cookie. The OAuth
callback verifies the organizer and prepares the confirmation flow, but durable
event authorization is committed only in the same successful operation that
creates the giveaway from the submitted form. Event authorization is bound to
one giveaway and deleted or revoked when the core path completes or fails
terminally.

**Rationale**: This matches the product requirement that browser login and
event authorization are separate, and it prevents orphaned event credentials
from existing before the organizer actually creates an event. It also keeps
privileged Mastodon tokens out of the browser.

**Alternatives considered**:

- Browser-held OAuth tokens: rejected for token exposure risk.
- Persistent user-level authorization: rejected because it is outside this core
  path and the MVP non-goals.

## Decision: OAuth, Session, Token, and Crypto API Choices

Use platform APIs instead of OAuth/session/crypto helper dependencies. Same-
instance Mastodon OAuth uses `fetch`, `URL`, `URLSearchParams`, and PKCE in
Next Route Handlers. Web sessions use opaque server-side session tokens in
secure HttpOnly cookies and PostgreSQL session references. Creation links,
session tokens, OAuth state, PKCE verifiers, token digests, and credential
encryption use `node:crypto`.

**Rationale**: The core path has one fixed same-instance OAuth flow and
server-side session storage. Helper libraries such as Auth.js, `arctic`,
`iron-session`, `jose`, `uuid`, or `nanoid` add abstractions or state models
that are broader than the application currently needs.

**Documentation**:

- Mastodon OAuth endpoints and token handling: <https://docs.joinmastodon.org/methods/oauth/>
- Mastodon OAuth scopes: <https://docs.joinmastodon.org/api/oauth-scopes/>
- Next.js cookies API: <https://nextjs.org/docs/app/api-reference/functions/cookies>
- Node.js 24 crypto API: <https://nodejs.org/docs/latest-v24.x/api/crypto.html>

**Alternatives considered**:

- Auth.js and `arctic`: rejected as over-scoped for one fixed same-instance
  event authorization flow.
- `iron-session`, JWT, or JWE session state: rejected because the design uses
  opaque server-side sessions, not browser-held claims or encrypted client
  state.
- `uuid` or `nanoid`: rejected because `node:crypto` can generate high-entropy
  bearer tokens directly.
- `jose` or `libsodium-wrappers`: rejected because AES-256-GCM through
  `node:crypto` is sufficient for the versioned credential envelope.

## Decision: Token Encryption Boundary

Store event-scoped Mastodon credentials encrypted with a runtime application
key only when the confirmation form creates the event. Logs, task payloads,
URLs, and error summaries must not contain plaintext tokens or complete
callback parameters.

**Rationale**: The technical design already requires encrypted event tokens and
server-only secrets. Choosing this boundary now prevents pre-event durable
credential records, task payloads, and repositories from becoming credential
transport channels.

**Alternatives considered**:

- Plain database storage: rejected because database disclosure would expose
  organizer authorization.
- Task-payload credential copies: rejected because durable task diagnostics and
  retries would spread sensitive data.

## Decision: External Client Dependency Placement

Add `masto` only to `apps/worker` because the Worker owns the streaming client.
Keep Masto.js types behind the Worker adapter. Add `drand-client` only when the
Worker randomness boundary is implemented and verification/failover behavior is
needed. Keep `packages/mastodon` dependency-free unless it directly imports a
client.

**Rationale**: Runtime dependencies belong to the workspace that imports them.
The technical design already selects Masto.js for streaming and keeps shared
Mastodon DTOs/adapters project-owned.

**Documentation**:

- Masto.js `createStreamingAPIClient`: <https://neet.github.io/masto.js/functions/createStreamingAPIClient.html>
- Masto.js WebSocket config: <https://neet.github.io/masto.js/interfaces/_internal_.WebSocketConfigProps.html>
- Masto.js notification stream resource: <https://neet.github.io/masto.js/interfaces/mastodon.streaming.UserNotificationResource.html>
- Mastodon Streaming API: <https://docs.joinmastodon.org/methods/streaming/>
- drand HTTP API: <https://docs.drand.love/developer/http-api/>
- drand client libraries: <https://docs.drand.love/developer/clients/>

**Alternatives considered**:

- Hand-rolled Mastodon WebSocket parsing and reconnect: rejected by the
  technical design.
- Adding Masto.js to web or `packages/mastodon` preemptively: rejected unless
  those workspaces directly import it.
- Plain `fetch` only for production drand: acceptable for fakes/prototypes, but
  rejected for the complete public-verification path if it would require
  reimplementing signature verification and failover.

## Decision: Durable Task Lifecycle

Represent long-running work as durable PostgreSQL tasks: process mention,
publish creation link, activate event, close event, freeze favorites, wait for
randomness when required, and publish result.

**Rationale**: Web requests must not wait for long-running work, and Worker
crashes must not lose event advancement. Durable tasks align with the existing
one-Worker architecture and future retry needs.

**Alternatives considered**:

- In-process timers: rejected because they disappear on restart.
- Web fire-and-forget work: rejected because the web process does not own
  background execution.

## Decision: Candidate Snapshot, Ordering, and Rule Label

Freeze candidates into immutable rows, publish the candidate list in the exact
canonical order used for drawing, and compute a candidate snapshot digest from
that ordered material. Label the draw rule version with the application version
from the root `package.json`.

**Rationale**: Public transparency depends on stable inputs that can be
inspected and reproduced after the deadline. Using the application version
avoids inventing a separate rule-version registry for the core path.

**Alternatives considered**:

- Display current favorites dynamically: rejected because it conflicts with
  frozen transparency.
- Store only winners: rejected because third parties could not inspect the
  candidate pool.

## Decision: drand-Compatible Public Randomness for Greater-Than-Winner Cases

When frozen candidates exceed requested winners, lock drand-compatible public
randomness only after freezing the ordered candidate list, store the randomness
round/value, and select winners with the deterministic draw rule labeled by the
application version.

**Rationale**: This preserves the final product fairness model in the first
completed public path.

**Alternatives considered**:

- Temporary deterministic local draw: rejected because it would create a weaker
  public trust model.
- Deferring greater-than-winner scenarios: rejected because the core path would
  miss the most common draw case.

## Decision: Reusable Localized Bot Feedback Pattern

Unsupported and failure feedback for Mastodon statuses uses a reusable,
localized Bot feedback pattern that can be extended by later features.

**Rationale**: The core path defers several final-spec capabilities. A shared
feedback pattern prevents one-off message assembly and keeps future status
feedback consistent.

**Alternatives considered**:

- Inline status text in handlers: rejected because user-visible copy must live
  in catalogs.
- Silent unsupported behavior: rejected because organizers need clear outcomes.

## Decision: Controlled External Fakes for Automation

Extend the existing external fake workspace with deterministic Mastodon and
drand-compatible public-randomness modules used by integration/system tests.
Automated tests must not contact live services.

**Rationale**: The testing guide requires deterministic automation and already
has a private external-fake workspace ready for protocol modules.

**Alternatives considered**:

- Live Mastodon/drand in CI: rejected by the constitution and testing guide.
- Module mocking application code in E2E: rejected because system tests should
  exercise production containers and adapters.
