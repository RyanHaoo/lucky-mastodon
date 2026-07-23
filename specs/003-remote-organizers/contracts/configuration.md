# Configuration Contract

## Operator Admission Block Set

| Variable | Required | Default | Consumers | Purpose |
| --- | --- | --- | --- | --- |
| `MASTODON_BLOCKED_ORIGINS` | No | empty | Web and Worker | Comma-separated normalized public HTTPS instance origins denied for new setup and renewal |

Parsing rules:

- split on commas, trim whitespace, and ignore empty segments;
- require an absolute HTTPS origin without credentials, path beyond `/`,
  query, fragment, IP literal, or non-default port;
- normalize hostname case, IDNA form, trailing dot, and implicit port;
- reject invalid or duplicate normalized values at startup with only the
  variable name and a content-free reason;
- reject startup when the set contains the normalized configured Bot origin;
- an empty set admits every otherwise safe and compatible instance.

Worker checks admission before compatibility probing, dynamic registration,
or creation-link issuance. Web checks it before setup start, confirmation,
renewal start, and renewal completion. Existing event health reads, freeze,
revocation, result publication, and cleanup do not consult the set.

## Existing Mastodon Configuration

- `MASTODON_ORIGIN` is the configured Bot's public canonical origin and the
  origin of its required instance connection.
- `MASTODON_API_ORIGIN` is an optional server-side transport override for that
  configured connection only. It never changes public identity, OAuth
  destinations, callback bindings, or event business behavior.
- `MASTODON_CLIENT_ID` and `MASTODON_CLIENT_SECRET` provision the configured
  origin's connection. Its secret is not copied into PostgreSQL.
- `APP_ORIGIN` supplies the exact callback and public-link origin for every
  instance connection.
- `CREDENTIAL_ENCRYPTION_KEY` encrypts dynamically registered application
  secrets, event user tokens, creation tokens, and renewal tokens. Web and
  Worker require the same key.

No operator supplies credentials for other origins. Their OAuth applications
are dynamically registered and encrypted in PostgreSQL. Business code sees
only an opaque `instanceConnectionId`; configured versus dynamic provisioning
is private to the connection registry.

## Test-Only Transport Isolation

The isolated Compose workflow may emulate multiple logical Mastodon origins
through an injected, origin-aware fake transport.

- Production Compose, images, `.env.example`, and staging configuration expose
  no general instance transport override.
- `compose.test.yaml` may enable a clearly test-only mode and enumerate exact
  fake canonical/transport origins.
- Runtime accepts the bypass only in explicit system-test mode with a loopback
  public app URL and the configured Bot already using the external fake.
- The bypass replaces guarded DNS/socket connection only. Origin validation,
  redirects, identity matching, OAuth scopes, callback binding, timeouts, and
  response limits remain active.
- Unit and integration tests inject Fetch/DNS collaborators directly.
- Healthchecks never contact a fake Mastodon origin.

Fake configuration separates `organizerOrigin` from behavior/failure scenario.
It must not use local/remote mode flags or scenario-name prefixes as product
state.

## Deployment Wiring

- Pass `MASTODON_BLOCKED_ORIGINS` to both applications.
- Keep tracked example values empty; never include real blocked origins.
- Apply the fresh unified-schema baseline before starting either updated app.
  Local and staging databases are reset rather than migrated.
- Dynamic registration requires outbound HTTPS and guarded DNS/socket access.
  Operations may recommend defense-in-depth egress denial for private,
  link-local, and cloud-metadata ranges.
- Dynamic callback, scope, or registration-version changes create a new active
  connection and retire the prior one. Existing events retain their bound
  connection through cleanup.
- Configured application policy is environment-owned. After the Bot token
  proves the exact callback and base event scopes, a policy-key change updates
  the configured connection in place so existing event and representation
  foreign keys remain valid.

## Diagnostics

Allowed diagnostics include whether the block set is empty, its normalized
count, stable invalid-field category, registration version, connection UUID,
and whether isolated test transport is active.

Never log complete configured block values, client credentials, registration
responses, user tokens, token digests, OAuth callback data, target content,
candidate/block pages, or provider response bodies.
