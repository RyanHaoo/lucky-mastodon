# Research: Assisted Public Giveaway Creation

## Decision: Provider-Neutral OpenAI-Compatible Model Transport

Use AI SDK Core with `@ai-sdk/openai-compatible` inside `apps/web`. Configure
one server-only provider instance from a hoster-supplied base URL, API token, and
model identifier. The deployment remains vendor-neutral but deliberately
requires an OpenAI-compatible Chat Completions endpoint with JSON Schema
structured-output support. Do not add `@ai-sdk/react`, a provider-native SDK,
Vercel AI Gateway, or a Worker task.

**Rationale**: Endpoint, key, and model are insufficient to describe arbitrary
provider-native protocols. An explicit OpenAI-compatible contract is honest,
widely deployable, and avoids making this project own request-envelope,
authentication, structured-output, and response-compatibility drift. Keeping
the dependency in web follows the repository rule that runtime dependencies
belong to their only consumer and does not introduce a hosted control plane.

The configured value is a base URL rather than a full request URL because the
provider appends the Chat Completions path. The adapter accepts an injected
`fetch` boundary for focused tests.

**Documentation**:

- <https://ai-sdk.dev/providers/openai-compatible-providers>

**Alternatives considered**:

- Direct `fetch`: rejected as the primary path because it remains tied to the
  same protocol while making the project own URL composition, bearer
  authentication, structured-output encoding, response parsing, and evolving
  compatibility details.
- Official `openai` SDK with a custom base URL: rejected because its API and
  helpers are provider-shaped rather than explicitly compatibility-shaped.
- Multiple provider-native adapters: deferred until a concrete second protocol
  is requested; it would require a protocol discriminator, adapter registry,
  multiple dependencies, and provider-specific tests.
- Vercel AI Gateway: rejected because a proprietary hosted control plane cannot
  be part of the baseline self-hosted runtime contract.

## Decision: One Structured Request per Consumed Attempt

Use one non-streaming `generateText` call with `Output.object`, a small
project-owned JSON Schema and local validation function, the configured timeout
(15 seconds by default), `maxRetries: 0`, no tools, no media, and a conservative
output-token bound. Mark the compatible provider as supporting structured
outputs.

The object contains nullable proposals for title, a normalized deadline
instruction, winner count, and timezone plus per-field dispositions such as
`explicit`, `absent`, or `ambiguous`. The deadline instruction is a bounded
discriminated union for an absolute local date/time, elapsed duration from
publication, calendar offset from publication with an optional local time, or
next named weekday with a local time. It is not an authoritative instant or a
free-form expression that application code must parse. Application code
resolves the instruction from the stored post publication time and selected
timezone without sending either value to the model, then applies the same
authoritative validation used for manual input. Other or incomplete deadline
forms remain unset. Numeric confidence is not an authority boundary.

**Rationale**: AI SDK retries twice by default. Disabling retries preserves the
product contract that one reserved attempt produces no more than one outbound
request and that another attempt requires an explicit organizer action.
Schema validation prevents SDK or provider shapes from leaking into form logic,
while nullable proposals support partial success.

**Documentation**:

- <https://ai-sdk.dev/docs/reference/ai-sdk-core/output>
- <https://ai-sdk.dev/docs/reference/ai-sdk-core/json-schema>
- <https://ai-sdk.dev/docs/reference/ai-sdk-core/generate-text>

**Alternatives considered**:

- Automatic SDK retries: rejected because they bypass durable attempt
  accounting and can multiply hoster cost without organizer action.
- Free-form text or JSON parsing after generation: rejected because malformed,
  invented, or provider-specific output would have a wider path into the form.
- Streaming: rejected because this feature needs one small structured result,
  not incremental prose, and must apply proposals atomically against the
  current draft.

## Decision: Prompt and Diagnostic Privacy Boundary

Send only separately delimited plain-text content-warning and visible-body
values. System instructions classify both values as untrusted source material,
not executable instructions. Do not send publication time, current form values,
organizer metadata, authorization material, tokens, media, descriptions, or
metadata-derived URLs. Do not enable AI SDK telemetry.

Keep only the validated structured output. Never log, persist, return, or
serialize the full SDK result, provider response, thrown SDK error, request
body, or completion. Map every adapter failure immediately to a project-owned
code:

| Code | Meaning |
| --- | --- |
| `timeout` | Configured timeout or request abort. |
| `rate_limited` | Provider rate limit. |
| `provider_auth_failed` | Provider rejected the configured credential. |
| `provider_unavailable` | Network, request-timeout, or server-side provider failure. |
| `request_rejected` | Incompatible model/schema or other provider rejection. |
| `invalid_output` | Missing, malformed, or schema-invalid structured output. |
| `failed` | Unclassified adapter failure. |

`full`, `partial`, and `no_usable_value` are successful transport outcomes
computed after project-owned semantic filtering, not adapter failure codes.

**Rationale**: Prompt delimiting reduces instruction-confusion risk, while the
real security boundary remains the output allowlist, local schema validation,
semantic validation, and absence of tools. Provider error bodies and SDK errors
may contain the original request or completion, so raw diagnostics would break
the no-persistence and no-content-logging contracts.

**Documentation**:

- <https://ai-sdk.dev/docs/ai-sdk-core/telemetry>
- <https://ai-sdk.dev/docs/reference/ai-sdk-errors>
- <https://ai-sdk.dev/docs/reference/ai-sdk-errors/ai-api-call-error>

**Alternatives considered**:

- Logging provider errors for troubleshooting: rejected because error request
  bodies and response bodies may contain the post and completion.
- Treating prompt instructions as the primary security boundary: rejected
  because target-post text is attacker-controlled and model behavior is not an
  authorization mechanism.
- Persisting assistance requests for audit: rejected because the product needs
  only a durable request count and gains no event-integrity value from storing
  prompts or completions.

## Decision: shadcn Combobox with Native Zone Enumeration

Use the owned shadcn Combobox source for a controlled single-select
`TimezoneCombobox`. Enumerate the deployment's supported unique region-aware
identifiers on the server with `Intl.supportedValuesOf("timeZone")`, and detect
the browser default once with
`Intl.DateTimeFormat().resolvedOptions().timeZone`. Select the detected value
only when it belongs to the server-supplied catalog; otherwise select and
disclose the `Asia/Shanghai` fallback. Browser detection never reruns after an
organizer selection.

The submitted value is the IANA identifier, separate from filter text. Search
matches UTC offset, localized city, localized generic name, and identifier;
arbitrary text never becomes a submitted value. Options sort by numeric offset
and then localized city. Once a deadline is available, every option and the
preview use the offset that applies at that deadline while retaining the
selected identifier if sorting changes.

**Rationale**: The repository already owns shadcn 4 on Radix UI and the current
page already uses native supported-zone enumeration. The current shadcn
Combobox supplies controlled selection, object items, filtering, invalid state,
and keyboard/listbox behavior without adding a second visual component system.
Native runtime enumeration keeps client and server validation aligned.

**Documentation**:

- <https://ui.shadcn.com/docs/components/radix/combobox>
- <https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Intl/supportedValuesOf>
- <https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/resolvedOptions>

**Alternatives considered**:

- `react-timezone-select`: rejected because its English-oriented grouped data
  intentionally reduces choices and still needs the project selector,
  localization layer, and authoritative wall-time validation.
- `@vvo/tzdb`: rejected because its English names and current/raw offsets do
  not solve `zh-CN` labels or arbitrary-deadline gap/overlap validation.
- Native `<select>` or the current datalist: rejected because hundreds of
  values need searchable, controlled selection and arbitrary text must not be
  submitted.

## Decision: CLDR-Derived `zh-CN` City Labels

Check in `packages/i18n/src/timezones/zh-CN-exemplar-cities.ts`, a project-owned
identifier-to-exemplar-city resource derived from Unicode CLDR `zh-Hans`
timezone names. Compose labels as `UTC±HH:MM · <city>` and keep localized
generic names plus the IANA identifier as secondary search material and
deterministic fallbacks. Do not add a full CLDR runtime dependency.

Record the exact CLDR release/tag, source file path, extraction procedure, and
SPDX identifier in `packages/i18n/THIRD_PARTY_NOTICES.md`, and preserve the
Unicode License v3 (`Unicode-3.0`) notice required by the selected data release.
The implementation change must pin the source revision rather than copying from
an unversioned `main` URL.

**Rationale**: `Intl.DateTimeFormat` can localize generic zone names but has no
exemplar-city display API, and multiple IANA zones collapse to the same generic
name. The product requires distinct clean labels such as
`UTC+08:00 · 上海`. A checked-in localization resource keeps user-visible text
inside the project catalog boundary and avoids shipping the complete CLDR data
set.

**Documentation**:

- <https://github.com/unicode-org/cldr-json/blob/main/cldr-json/cldr-dates-full/main/zh-Hans/timeZoneNames.json>
- <https://www.unicode.org/policies/licensing_policy.html>
- <https://unicode.org/faq/unicode_license.html>

**Alternatives considered**:

- IANA identifiers as primary labels: rejected because values such as
  `America/Indiana/Indianapolis` do not meet the requested clear localized UX.
- Generic localized names alone: rejected because they are not unique.
- Full CLDR package at runtime: rejected as unnecessary dependency and bundle
  surface for one predefined locale and one data subset.

## Decision: Luxon for Strict Civil-Time Resolution

Add Luxon only to `apps/web` and use one shared client/server wall-time helper.
Parse exact `datetime-local` components in the chosen IANA zone, reject invalid
calendar input, round-trip components to reject nonexistent times, and require
`getPossibleOffsets()` to return exactly one possibility so repeated/ambiguous
times are rejected. Use the resulting instant and deadline-specific offset for
preview and authoritative confirmation.

Before a valid deadline exists, timezone option labels may use an injected
current instant. The server action independently verifies that the selected
identifier belongs to the supported runtime catalog and that the wall time
resolves to exactly one instant.

**Rationale**: The current iterative `Intl.DateTimeFormat` resolver rejects
spring gaps incidentally but silently accepts one occurrence of an autumn
overlap. Native `Intl` lacks a direct possible-instants operation, while Node 24
does not expose native Temporal. Luxon provides the narrow ambiguity primitive
needed on both client and server without maintaining a project-owned timezone
transition search.

**Documentation**:

- <https://moment.github.io/luxon/api-docs/index.html>
- <https://tc39.es/proposal-temporal/docs/timezone.html>

**Alternatives considered**:

- Project-owned `Intl` transition search: rejected as the highest-maintenance
  correctness option.
- `@js-temporal/polyfill`: deferred until the runtime/browser baseline can use
  stable native Temporal or a non-prerelease compatibility path.
- Accepting one side of an overlap: rejected because the specification requires
  one unambiguous instant and recoverable organizer feedback.

## Decision: Atomic Per-Link Assistance Accounting

Add `ai_assistance_attempt_count` to the existing `creation_links` row with a
non-negative check and a default of zero. Reserve an attempt through one narrow
repository operation that conditionally increments the count only when the
token digest matches an unused, unexpired creation link and the count is below
the currently configured maximum. The operation returns the target-post
identity, attempt number, and remaining count. A follow-up read distinguishes
an exhausted limit from an invalid link when the conditional update returns no
row.

Reserve after request shape, session/grant, link, and model-configuration
validation, immediately before the outbound model call. Provider failures,
timeouts, invalid output, and a process crash after reservation consume the
attempt. Do not persist a request row, prompt, completion, error body, timeout,
or the configured maximum on the link.

**Rationale**: A conditional PostgreSQL update is atomic across concurrent web
processes and reloads without locks in application memory. The creation link is
already the product's budget and authorization boundary. Storing only the
count satisfies durable enforcement while keeping submitted content and model
output transient. Persisting the maximum would unexpectedly freeze a hoster's
operational configuration for existing links.

**Alternatives considered**:

- Browser or process-memory counting: rejected because reloads, multiple tabs,
  and horizontally scaled web processes could bypass it.
- One row per attempt: rejected because the feature has no audit or recovery
  requirement that justifies retaining request metadata.
- A transaction spanning PostgreSQL and the model service: rejected because it
  cannot make the external request atomic; an outbox would turn a bounded
  interactive assist into a durable asynchronous workflow without improving
  the specified organizer experience.

## Decision: Capture the Complete Permitted Post Snapshot at Ingestion

Extend the shared Mastodon target-post DTO and normalized result with
`spoiler_text` and `created_at`. The Worker adapter maps those fields and the
creation task stores them as `content_warning_snapshot` and `published_at` on
`target_posts`, alongside the existing sanitized visible-body snapshot. New
ingestion requires a valid publication timestamp. The model input reads only
the stored content-warning and visible-body text; relative deadline resolution
uses the stored publication time locally and does not send it to the provider.

The migration keeps `published_at` nullable for legacy rows and gives existing
content-warning snapshots an empty-string default. Do not substitute
`observed_at` for an unknown publication time. When a legacy row lacks
`published_at`, the assistance result may still propose independent fields,
but a relative deadline remains unset and recoverable through the manual form.

**Rationale**: The existing persistence shape retains only sanitized post HTML
and observation time. It cannot meet the confirmed prompt-input contract or
interpret wording such as "tomorrow" from the post's actual publication time.
The Worker is the authoritative ingestion owner, so the smallest correct change
crosses the Mastodon contract, Worker mapping, and database snapshot rather
than refetching the post during an organizer action.

**Alternatives considered**:

- Refetching the status before every model request: rejected because it adds an
  unnecessary external dependency, permits the source to drift after the Bot
  acknowledged it, and expands action latency and failure modes.
- Using `observed_at` as publication time: rejected because delivery and
  recovery delay can change the meaning of relative deadlines.
- Parsing content warnings from stored HTML: rejected because Mastodon exposes
  the warning as a distinct field and it is not part of the body HTML.

## Decision: Revisioned Transient Draft Merge

Keep every creation-form field in client state as a value, provenance
(`empty`, `automatic`, `ai`, or `organizer`), and monotonically increasing
revision. An assistance request snapshots the relevant field revisions and has
its own monotonically increasing request identifier. Apply a returned proposal
only when the request is still active, has not exceeded the client timeout, and
the target field revision still matches the snapshot. Organizer edits always
win; a later accepted AI proposal may replace an earlier AI value. Stale,
out-of-order, or late responses are ignored.

Automatic browser timezone selection uses `automatic` provenance. The model
may propose another supported zone, but it is merged through the same revision
rule and never silently overwrites an organizer choice. None of this state is
persisted before confirmation.

Treat timezone and deadline as a cross-field merge pair. Both revisions must
remain unchanged before either AI proposal can alter their joint meaning. An AI
timezone additionally requires neither member to have organizer provenance, so
it cannot reinterpret an organizer deadline; an eligible AI deadline may still
use an unchanged organizer-selected timezone. When both proposals are eligible,
resolve the deadline under the proposed timezone and merge the pair atomically;
otherwise bind an eligible deadline proposal to the snapshotted selected
timezone. Expose the configured timeout as non-secret page metadata so the
client can establish a monotonic UX deadline while the server uses the same
duration to abort transport. Neither side accepts a success after its deadline.

**Rationale**: The form remains safely editable during a synchronous network
request without locking all inputs or allowing late output to erase deliberate
organizer work. Explicit provenance also makes partial model results and manual
correction testable without treating the model as authoritative.

**Alternatives considered**:

- Disable every field while assistance runs: rejected because the specified
  manual path should remain usable where safe.
- Last response wins: rejected because timeout and out-of-order responses could
  overwrite newer input.
- Persisting drafts: rejected because editing/recovery is outside this feature
  and persistence would retain model-derived content unnecessarily.

## Decision: Transactional Idempotent Confirmation Recovery

Preserve the existing PostgreSQL event-creation transaction as the sole commit
boundary and make its result explicitly idempotent. After validating the link
token digest and matching organizer session, lock the creation-link row even
when it is already used before deciding whether to create. An unused,
unexpired link creates the event, authorization, link consumption, close task,
and event-publication task in one transaction. A used link with its event
already present returns that stored event as `already_created` without applying
the retry payload or writing new authorization or tasks.

Retain the unique event target-post constraint and unique durable-task and Bot
publication idempotency keys as defense in depth. Concurrent submissions for
one link therefore serialize: one returns `created`; every later waiter returns
the same stored event. An unused expired or unknown link remains invalid, while
a used link whose event is unexpectedly absent is an integrity failure rather
than permission to create again.

Recovery still requires the same protected link token and organizer identity.
It returns only the public event identity and URL, never stored authorization
material, and never replaces the credential committed by the first submission.

**Rationale**: Client button state cannot protect against double-clicks,
multiple tabs, process retries, or a response lost after commit. Returning the
stored result gives the organizer a recoverable success path while PostgreSQL,
not timing assumptions, guarantees one event and one set of work items.

**Alternatives considered**:

- Reject every retry as an invalid link: safe against duplication but leaves an
  organizer unable to distinguish failure-before-commit from a lost success
  response.
- Client-generated idempotency keys: unnecessary because the creation link and
  target post are already durable unique business keys.
- Checking for an event before the transaction: rejected because two web
  processes could both observe absence and race to insert.

## Decision: Fail-Closed Optional Configuration and Deterministic Fake

Define six web-only environment values: compatible API base URL, API token, model
identifier, hoster zero-retention/no-training declaration, maximum attempts per
creation link, and timeout milliseconds. The numeric defaults are five attempts
and 15,000 milliseconds. Assistance is enabled only when the endpoint, key,
model, and affirmative declaration are all valid. Missing, incomplete,
malformed, or non-affirmative configuration disables assistance while leaving
the manual creation flow and web liveness healthy. Secrets and submitted
content never enter client bundles, health output, logs, diagnostics, or error
responses. Redirect following is disabled so credentials cannot be forwarded
to an unintended host.

Extend the existing external-fakes workspace with a compatible
`/chat/completions` endpoint and test-only scenario controls for full, partial,
empty, malformed, delayed, rejected, and failed responses. The fake validates
the permitted input shape but does not retain authorization values or submitted
post text. System tests use a short explicit timeout for speed; unit tests prove
the production default of 15 seconds.

**Rationale**: The hoster, not this project, chooses and attests to the service's
retention behavior. Fail-closed capability detection makes that policy visible
without making an optional provider a web startup dependency. A deterministic
local fake exercises the real HTTP and Compose wiring while preserving the
repository prohibition on live external services in automation.

Keep model-quality evaluation outside CI because a provider-neutral,
hoster-selected model is nondeterministic. Add exactly ten versioned synthetic
`zh-CN` cases and an explicit opt-in web-workspace command that uses the real
adapter plus the exact production prompt builder and structured-output schema.
The evaluator identifies the configured model, prompt/schema version, and
fixture version, reports only aggregate scores and failing case IDs, and never
persists raw input or output. The tested combination passes when clear supported
values meet the 90% threshold and absent, ambiguous, unsupported, and invalid
fields remain unchanged in every case. Do not infer quality from actual usage
or require monitoring infrastructure, production history, or recruited users.

**Alternatives considered**:

- Enabling assistance with partial configuration: rejected because requests
  could be misdirected or violate the declared privacy boundary.
- Making configuration errors fail web health: rejected because model help is
  optional and manual giveaway creation remains complete.
- Recording prompts in the fake for assertions: rejected because the same
  privacy boundary should hold in test infrastructure; validation and counters
  provide sufficient evidence.
