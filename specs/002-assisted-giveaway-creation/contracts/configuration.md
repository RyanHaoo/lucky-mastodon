# Configuration Contract

AI assistance is an optional web capability. The manual creation path must
remain healthy and complete for every disabled or invalid configuration state.

## Environment Values

| Variable | Required to enable | Default | Validation and purpose |
| --- | --- | --- | --- |
| `LLM_API_BASE_URL` | Yes | none | Absolute `https:` or `http:` URL. It is the OpenAI-compatible API base URL, not a full completion URL. User information and fragments are rejected. HTTPS is required by operations guidance across untrusted networks; HTTP is reserved for loopback or a hoster-controlled private deployment network, including the isolated Compose fake. |
| `LLM_API_TOKEN` | Yes | none | Non-empty server-only bearer credential. It must never reach client code, logs, health output, diagnostics, or model-visible content. |
| `LLM_MODEL` | Yes | none | Non-empty provider model identifier passed to the compatible provider adapter. |
| `LLM_ZERO_RETENTION_DECLARED` | Yes | none | Must parse as the exact affirmative value `true`. It means the hoster declares that the configured service does not retain submitted content or use it for training. |
| `LLM_MAX_REQUESTS_PER_CREATION_LINK` | No | `5` | Positive PostgreSQL 32-bit integer. It is evaluated when an attempt is reserved and is not persisted on a link. |
| `LLM_REQUEST_TIMEOUT_MS` | No | `15000` | Positive 32-bit integer used as the bounded duration of one outbound model request. |

The provider adapter appends its compatible Chat Completions route to the base
URL. Redirect following is disabled. Provider-specific query parameters,
headers, routing options, and protocol modes are outside this contract.

## Capability States

| State | Page behavior | Manual creation |
| --- | --- | --- |
| `enabled` | Show disclosure and assistance action; enforce configured attempt and timeout values. | Available. |
| `not_configured` | Explain that this deployment has not enabled assistance. | Available. |
| `invalid_configuration` | Explain that assistance is unavailable; emit a content-free structured server diagnostic naming only invalid variable categories. | Available. |

Missing any required value, an invalid URL or number, or a declaration other
than `true` fails closed to an unavailable capability. It does not fail web
startup or liveness. Values are parsed once through a server-only boundary.
Only the non-secret timeout and remaining-attempt capability state are sent to
the authorized page; endpoint, key, model, and raw configuration remain server
only.

## Deployment Wiring

- Define every variable in `.env.example` and `.env.staging.example` with
  comments and safe placeholders; never commit a real key.
- Pass the values only to the web service in `compose.yaml`. The Worker,
  PostgreSQL, browser bundle, and external fake do not receive the hoster's
  credential.
- The isolated Compose environment points the web service at the deterministic
  external fake, uses a non-secret fixture key, and may override the timeout
  with a short value for test speed.
- Healthchecks remain process-liveness checks and do not call or validate the
  configured model service.

## Diagnostics and Secret Handling

Allowed diagnostics include capability state, stable project failure code,
HTTP status class, configured timeout, and attempt number. Diagnostics must not
include:

- API keys or authorization headers;
- request or response bodies;
- post content, content warnings, prompts, or completions;
- full SDK/provider error objects, endpoint query values, or redirected URLs;
- organizer sessions, link tokens, or token digests.

The UI statement is localized and limited to the affirmative hoster
declaration. It does not claim that this project technically verifies an
external service's retention behavior.
