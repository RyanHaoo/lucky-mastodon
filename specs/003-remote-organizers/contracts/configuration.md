# Configuration Contract

## Operator Admission Block Set

| Variable | Required | Default | Consumers | Purpose |
| --- | --- | --- | --- | --- |
| `MASTODON_BLOCKED_ORIGINS` | No | empty | Web and Worker | Comma-separated normalized HTTPS origins denied for new remote setup and renewal |

Parsing rules:

- split on commas, trim surrounding whitespace, and ignore empty segments;
- require an absolute HTTPS origin without credentials, path beyond `/`,
  query, fragment, IP-literal host, or non-default port;
- normalize hostname case, IDNA form, trailing dot, and implicit port;
- reject invalid values and values that duplicate after normalization;
- parse once during process startup; malformed configuration fails startup
  with the variable name and a content-free reason, never the full configured
  value;
- an empty set means every otherwise safe, compatible public Mastodon origin is
  eligible.

Worker checks the set before compatibility probing, registration, or issuing a
new creation link. Web checks it again before setup start, confirmation, renewal
start, and renewal completion. Confirmed event reads, health checks, freeze,
revocation, and result work do not consult the admission set.

## Existing Mastodon Configuration

- `MASTODON_ORIGIN` remains the configured Bot's canonical origin.
- `MASTODON_API_ORIGIN` remains only the configured Bot's optional server-side
  transport override. It must never become a generic remote-origin proxy or
  alter public links/OAuth destinations.
- `MASTODON_CLIENT_ID` and `MASTODON_CLIENT_SECRET` remain the configured
  Bot-origin OAuth application used for same-instance organizers.
- `APP_ORIGIN` supplies the exact callback and public link origin registered on
  remote instances.
- `CREDENTIAL_ENCRYPTION_KEY` encrypts remote application secrets, event user
  tokens, creation tokens, and renewal tokens. It remains server-only and must
  be identical in web and Worker.

No operator supplies remote client IDs or client secrets. Successful dynamic
registrations are encrypted in PostgreSQL and bound to their exact origin,
callback URI, scope set, and registration version.

## Test-Only Transport Isolation

The isolated Compose workflow needs two logical Mastodon origins without
contacting the internet. It may select an origin-aware fake transport only
through the system-test overlay and injected adapter boundary.

Requirements:

- `compose.yaml`, production images, `.env.example`, and staging configuration
  expose no general remote-origin transport override;
- `compose.test.yaml` may set a clearly test-only mode and exact organizer fake
  canonical/transport origins;
- runtime rejects the bypass unless the explicit system-test mode is set, the
  public app URL is loopback, the configured Bot already uses the external fake,
  and the requested canonical origin exactly matches the harness value;
- the bypass is injected below origin/identity policy but replaces guarded DNS
  connection only; cross-origin redirects, URI matching, scopes, callback
  binding, credential placement, timeouts, and response validation remain
  active;
- ordinary unit/integration tests inject Fetch/DNS collaborators directly and
  do not read process environment;
- healthchecks never call either fake Mastodon origin.

## Deployment Wiring

- Pass `MASTODON_BLOCKED_ORIGINS` to both web and Worker in `compose.yaml`.
- Document an empty safe default in `.env.example` and
  `.env.staging.example`; do not place real origins in tracked examples.
- The database migration must run before either updated app starts because both
  read canonical URI and registration fields.
- Remote registration requires outbound HTTPS and DNS. Operations guidance must
  recommend defense-in-depth egress denial for private, link-local, and cloud
  metadata ranges without making a cloud firewall part of the baseline.
- App origin or required-scope changes create a new registration key. Existing
  event authorizations retain their old registration until cleanup.

## Diagnostics

Allowed configuration diagnostics:

- whether the block set is empty;
- count of normalized blocked origins;
- invalid field category and stable code;
- remote registration version;
- whether system-test transport mode is enabled in the isolated test stack.

Prohibited diagnostics:

- complete blocked-origin values;
- client IDs or secrets;
- registration responses;
- event/creation/renewal tokens or digests;
- OAuth state, code, verifier, callback query, or access token;
- target content, candidate lists, organizer blocks, or remote response bodies.

