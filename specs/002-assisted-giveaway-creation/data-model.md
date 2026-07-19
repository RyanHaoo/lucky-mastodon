# Data Model: Assisted Public Giveaway Creation

## Persistent Records

### Target Post

The existing `target_posts` record remains the immutable source snapshot for a
creation link. Add:

| Field | Storage | Rules |
| --- | --- | --- |
| `contentWarningSnapshot` | `text`, not null, default `''` | Plain-text source is normalized only when an assistance request is assembled. Existing rows receive an empty value. |
| `publishedAt` | `timestamptz`, nullable | New Worker ingestion requires the Mastodon status publication instant. Legacy rows remain null; `observedAt` is never substituted. |

`contentSnapshot` remains the sanitized visible-body snapshot. Attached media,
media descriptions, and account metadata are not added to this record for AI
assistance.

### Creation Link

Add one field to the existing `creation_links` record:

| Field | Storage | Rules |
| --- | --- | --- |
| `aiAssistanceAttemptCount` | `integer`, not null, default `0` | Must be non-negative. Incremented atomically before each outbound model call. |

The configured maximum is operational configuration, not persisted link state.
Prompts, completions, provider errors, request timings, and individual attempt
records are not stored.

### Public Giveaway

The existing event record is unchanged. Confirmation persists only validated
organizer-approved values:

- title, resolving empty input to the localized default;
- one deadline instant and its final display-timezone identifier;
- winner count from 1 through 20;
- the selected implemented eligibility rule, currently `favorite_only`;
- inherited public or unlisted visibility and existing target/organizer links.

AI provenance is not persisted because it has no effect after authoritative
confirmation.

## Repository Operation

`reserveAiAssistanceAttempt(tokenDigest, now, maximum)` has these results:

| Result | Data | Meaning |
| --- | --- | --- |
| `reserved` | creation-link ID, target-post ID, attempt number, attempts remaining | One conditional update matched an unused, unexpired link below `maximum` and incremented its count. |
| `limit_reached` | none | The otherwise valid link has no remaining assistance attempts. No model call is permitted. |
| `invalid_link` | none | The link is absent, used, or expired. No model call is permitted. |

The conditional update is the concurrency boundary. Reservation occurs after
configuration, request, organizer-session, pending-grant, and link validation,
and immediately before the outbound request. All outcomes after reservation,
including timeout, invalid model output, or process loss, consume the attempt.

## Transient Entities

### Creation Form Draft

Each mutable field is represented as:

```text
DraftField<T> = {
  value: T
  provenance: empty | automatic | ai | organizer
  revision: non-negative integer
}
```

The draft contains title, local deadline text, winner count, timezone,
eligibility rule, validation messages, and separate pending state for assistance
and confirmation. Eligibility never receives `automatic` or `ai` provenance.
The initial timezone is `automatic`; required business fields start `empty`.

An organizer edit increments that field's revision and sets provenance to
`organizer`, including edits to a previously AI-filled value. Draft and
provenance disappear after navigation or successful confirmation.

### AI Assistance Request

One in-flight request contains:

- a client-generated monotonically increasing request ID;
- every model-eligible field revision and provenance captured at start;
- the selected timezone identifier needed for local deadline interpretation;
- active, completed, timed-out, or superseded status;
- a monotonic client deadline computed from the page-provided timeout;
- the server-returned remaining-attempt count.

It contains no durable identity beyond the existing protected creation token
and organizer session used by the Server Action.

### AI Parse Proposal

The validated proposal has four nullable fields: title, normalized deadline
instruction, winner count, and timezone identifier. Each has one disposition:

- `explicit`: the source unambiguously states a candidate;
- `absent`: no value is stated;
- `ambiguous`: wording does not identify one supported value.

Transport success is classified after semantic validation as `full`, `partial`,
or `no_usable_value`. A proposal never contains eligibility, visibility,
organizer, target-post, authorization, publication, draw, or action fields.

The deadline instruction is one project-owned schema variant:

- an absolute local date and time explicitly stated by the post;
- an elapsed duration after publication;
- a calendar offset after publication with an optional stated local time; or
- the next stated weekday with a stated local time.

It contains no computed instant. Server code applies the stored publication
instant and selected timezone; incomplete or unsupported expressions are
unusable rather than passed to a second free-form parser.

### Timezone Choice

```text
TimezoneChoice = {
  id: supported IANA region-aware identifier
  offsetMinutes: offset at the preview deadline or injected reference instant
  cityLabel: localized exemplar city or deterministic fallback
  genericLabel: optional localized search text
  displayLabel: UTC±HH:MM · cityLabel
}
```

The submitted value is always `id`; filter text is never a value. A local
deadline is valid only when its calendar components round-trip in the selected
zone and resolve to exactly one possible offset.

## State Transitions

### Assistance Attempt

```text
available
  -> reserved
  -> full | partial | no_usable_value | failed | timeout

available
  -> limit_reached              (no reservation and no outbound call)
available
  -> unavailable | no_source_content | invalid_link
                                (no reservation and no outbound call)
```

Every state after `reserved` consumes one attempt. A timeout or superseding
request makes a later response inapplicable even if transport eventually
finishes.

### Field Merge

An AI proposal may update a field only when:

1. the response belongs to the active request and arrives before its client
   timeout boundary;
2. the field's current revision equals the request snapshot revision;
3. the field provenance is not `organizer`;
4. the proposed value is allowlisted, supported, and valid under the manual
   field rule.

An accepted proposal sets provenance to `ai` and increments the revision. A
later request may replace an AI value but cannot replace an organizer value.

Timezone and deadline form one merge dependency:

- applying an AI timezone requires both the timezone and deadline revisions to
  match the request snapshot and neither field to have organizer provenance, so
  it cannot reinterpret an organizer deadline that existed before or was
  entered while the request was pending;
- applying an AI deadline requires both revisions to match, so it cannot use a
  timezone changed while the request was pending; organizer provenance on the
  deadline blocks it, while an unchanged organizer-selected timezone remains
  valid resolution context;
- when one response contains usable timezone and deadline proposals, the server
  resolves the deadline with the proposed timezone and the client accepts or
  rejects that pair atomically;
- when no usable timezone is proposed, the deadline is resolved with the
  snapshotted selected timezone and applies only while that timezone identity
  and revision still match.

Title and winner count remain independently mergeable when this pair is stale.
The configured timeout is exposed as non-secret page capability metadata. The
client starts a monotonic deadline when the action begins; the server separately
uses the same duration to abort the provider call. A server timeout is terminal,
and any action result observed at or after the client deadline is ignored even
if transport cleanup completes later.

### Confirmation

```text
editable draft
  -> validating
  -> editable draft with field errors
  -> creating
  -> created event | already-created event
```

The server revalidates every submitted value and existing authorization state.
After validating the token digest and matching organizer session, confirmation
locks the creation link even when it is already used before branching. An
unused, unexpired link atomically creates the event and authorization, marks
the link used, and enqueues one close task plus one event-publication task. When
a concurrent or retried confirmation finds that link used and its event
present, it returns the stored event as `already_created`, ignores the retry
payload, and writes nothing.
An unused expired or unknown link is invalid; a used link without its event is
an integrity failure.

The already-created result exposes only the stored event identity and public
URL. It never returns authorization material or replaces the credential stored
by the first successful submission.

The unique target-post event constraint and unique task/publication idempotency
keys remain defense-in-depth boundaries. Successful and already-created results
both close the draft and link to the same public giveaway; later AI responses
and browser timezone changes have no effect.

## Migration and Compatibility

- Additive migration only; do not rewrite existing snapshots or timestamps.
- Existing creation links start with zero assistance attempts.
- Existing target posts use an empty content warning and may lack publication
  time. Assistance can still propose independent fields, but a relative
  deadline remains unset when publication time is unavailable.
- The manual path remains available for all otherwise valid legacy links.
- No migration changes supported visibility, organizer locality, eligibility,
  existing event uniqueness, or durable publication behavior.
