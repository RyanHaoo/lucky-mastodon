# Mastodon Giveaway Bot Feature Specification

## Document Purpose

This document defines the MVP's authoritative user-visible behavior and
business rules. It does not define database tables, APIs, token formats,
algorithm implementations, or deployment methods. See [prd.md](prd.md) for
product context and trade-offs, and [tech.md](tech.md) for the technical
architecture.

## Scope and Terminology

- **Target post A**: The post in which the user directly mentions `@bot`, and the sole object to which the event is bound.
- **Creation notification B**: The Bot's direct reply to A. It mentions only the organizer and contains the creation link.
- **Event notification C**: The Bot notification sent after successful creation. It replies to A using A's public or unlisted visibility.
- **Result notification D**: The Bot notification sent after a draw or failure.
- **Organizer**: The author of target post A and the only user who can create
  the event. The organizer authorizes on the authoritative instance for that
  actor and target, regardless of where the Bot is hosted.
- **Instance connection**: The opaque binding used for OAuth and event API work
  on one normalized Mastodon origin. Its configured or dynamically provisioned
  kind is not a product mode.
- **Public event**: An event whose target post A has `public` or `unlisted` visibility.

## Supported Scope

| Target Post Visibility | Supported | Event Type |
| --- | --- | --- |
| `public` | Yes | Public event |
| `unlisted` | Yes | Public event |
| `private` | No | The Bot sends the localized unsupported-path notice |
| `direct` | No | The Bot sends a direct unsupported-message notice |

At most one event may be created for the same target post. The target post may reply to another post, but the event still applies only to the target post itself.

Every organizer enters the same confirmation flow after connection resolution,
exact actor/status binding, and event-scoped OAuth on the authoritative
instance. Each normalized domain is one independent instance identity; active
events do not follow host/domain changes. Dynamically encountered origins must
pass guarded compatibility discovery before a link is issued. Private events
retain the localized unsupported behavior.

## Localization

The MVP has one predefined locale: `zh-CN`. Every user-visible string in the frontend and every Bot message, including notices, statuses, validation feedback, default display labels, and failure explanations, must resolve through localization resources or message catalogs. User-visible text must not be hard-coded in frontend, server, worker, or Bot logic. Additional locales are deferred and are not part of the MVP.

## User Experience Requirements

- Every user action must provide immediate, visible feedback; network or server-rendering work must not make the interface appear unresponsive.
- Pending feedback must remain scoped to the affected control or region, while unrelated parts of the page remain usable.
- Navigation and slow content must expose clear loading states instead of waiting silently for a complete response.
- Long-running work must be acknowledged quickly and continue asynchronously without holding the initiating request open.
- Recoverable failures must preserve user input and provide a clear retry path.
- Loading, success, and failure states must be communicated accessibly and not through color alone.

## Event Creation

### Trigger and Identity Verification

1. The user publishes target post A and directly mentions the Bot.
2. After receiving and recognizing a supported A through the continuously running notification stream, the Bot sends direct creation notification B as a reply to A.
3. B contains a high-entropy, one-time creation link bound to A. Its
   hoster-configurable validity defaults to 48 hours and begins only when the
   Bot-host instance accepts B.
4. After opening the link, the user signs in through the target post author's Mastodon instance and authorizes the permissions required to create this event.
5. The system must verify that the authorized account is the author of A; otherwise, it refuses to continue.
6. If an unused link is expired, the user must publish a new post mentioning
   `@bot`; it cannot be renewed. A used link does not start another event, but
   the matching organizer session may recover the already-created event after
   a lost confirmation response.

The creation link and OAuth attempt are bound to the same instance connection,
organizer, target post, purpose, and browser nonce. Identity matching prefers
canonical actor/status URIs. When a canonical URI is unavailable, the system
may use only the exact Mastodon numeric-ID representation on the bound
connection. A numeric ID observed on another connection is never sufficient.
Cross-instance target resolution tries the canonical status URI first and the
exact status URL second; an otherwise unresolvable target stops with a stable
unsupported-instance result.

Account display handles are always fully qualified. An already-qualified
Mastodon `acct` is preserved; a bare `acct` is qualified with the instance's
reported WebFinger domain, never with the Bot's host.

If the Bot cannot send B, the system records the failure and retries a limited number of times. It does not expose a separate public creation entry point.

If the notification stream disconnects briefly, the system must reconnect automatically and recover notifications missed during the interruption. The same notification may arrive through both the real-time stream and recovery retrieval but must be processed only once. While the persistent connection is unavailable, creation notifications may be delayed, but the system must not mark an event as handled before it has determined whether events were missed.

Availability handling begins when the Worker receives a mention and ends when
the Bot-host instance accepts the corresponding final result or failure post.
Recoverable Bot-host or organizer-instance failures delay work without requiring
another mention or manual Worker intervention. Definitive authorization,
permission, validation, missing-resource, identity, safety, blocked-origin, and
compatibility failures stop immediately with the existing localized outcome.

Bot posts are accepted at most once. A lost or reset response after a write is
reconciled against the Bot account before another POST is allowed. A permanent
rejection of the first response is retained as an operator-visible outcome; no
notification is claimed. A permanent rejection for an existing event is shown
on its public timeline without changing frozen candidates, randomness, or the
result.

During candidate freezing, recoverable failure shows a public drawing-delayed
stage with the captured recovery boundary and no partial candidate data. The
hoster-configurable recovery window defaults to 24 hours. Recovery before the
boundary resumes the saved cursor; recovery at or after it fails the event with
no winner and never reopens it automatically.

### Configuration and Confirmation

The organizer must explicitly confirm:

- The deadline.
- The number of winners, from 1 to 20.
- The interaction requirement for a public event.
- An optional title.
- The timezone used to display the deadline externally. The browser-reported
  supported region-aware timezone is selected as presentation context, with a
  disclosed `Asia/Shanghai` fallback, and remains editable.

When the title is empty, the product uses the localized `zh-CN` default giveaway title from the message catalog. The deadline is displayed in the timezone selected during organizer confirmation and is handled internally in UTC.

The submitted deadline must be at least five minutes later than the current
server time when the request is validated. Client-side validation may provide
immediate feedback but is not authoritative.

The page initially leaves deadline, winner count, and eligibility blank. The
timezone control is a searchable single selection over supported region-aware
IANA zones and uses an offset-first label such as `UTC+08:00 · 上海`; it never
accepts arbitrary text. The exact preview uses the selected zone's offset at
the entered deadline. Server validation rejects unsupported zones, invalid
calendar values, daylight-saving gaps or overlaps, and deadlines less than five
minutes in the future.

Model assistance is optional and never runs on page load. Before the first
request, the page discloses that the normalized content warning and visible
body, plus the target-post publication datetime and current timezone context,
will be sent to the configured service; media and authorization material are
excluded, and the hoster declares that the configured service neither retains
submitted content nor uses it for training. One request may propose title, a
final local deadline, winner count, timezone, and one or more participation
rules. The model calculates deadline using the post publication datetime, post
text, and the effective timezone: an organizer-selected timezone wins; otherwise
an explicit post timezone wins; otherwise the browser-selected supported timezone
is used. Date-only relative expressions resolve to 00:00 on the target date;
explicit elapsed-hour expressions resolve from the publication instant.

Absent, ambiguous, unsupported, or invalid values leave the corresponding field
unchanged. Field-level AI suggestion markers are never displayed. Organizer edits
always take precedence, later or out-of-order responses cannot overwrite them,
and assistance never submits the form. Participation rules are treated as one
group: assistance may select an untouched group only when the post explicitly
states supported rules; any organizer change to that group prevents assistance
from changing it.

The page distinguishes full, partial, no-usable-value, timeout, exhaustion,
configuration-unavailable, and provider-failure outcomes with localized scoped
feedback. None is represented as event creation, and unrelated fields remain
reviewable and editable while the assistance action is pending.

The hoster configures a per-link request maximum, defaulting to five, and a
request timeout, defaulting to 15 seconds. A transmitted attempt consumes its
durably reserved allowance regardless of outcome. Exhaustion, failure, invalid
output, or timeout preserves the complete draft and leaves manual confirmation
available; a response arriving after timeout is ignored.

Confirmation is transactionally idempotent. The first valid request creates
the event, consumes the creation link, stores its event-scoped authorization,
and schedules the close and visibility-matched publication work. A concurrent
submission or a retry after a committed but unacknowledged response returns the
same event and public URL without creating or replacing authorization, event,
or task records.

### Successful Creation Notification

- Public event: The Bot replies to A with C. Its localized content includes a giveaway summary and a link to the public details page, and its reply visibility follows A.

## Eligibility and Snapshot

### Public Event Interaction Requirements

The organizer must choose one or more rules from favorite, boost, and direct
reply. No rule is preselected. The seven non-empty combinations are canonical
rule sets, and an account qualifies when it satisfies any selected rule. An
account receives exactly one candidacy even when it satisfies several rules or
appears repeatedly within a source. Missing, empty, duplicated, unknown, or
malformed selections are rejected before persistence.

A qualifying reply must directly reply to target post A, have `public` or
`unlisted` visibility, and identify its author. Replies to another reply,
`private` or `direct` replies, and malformed statuses do not qualify. Reply
content is neither needed nor retained for eligibility.

### Fixed Exclusions and Limits

- Accounts blocked by the organizer are always excluded from the candidate list.
- The organizer and the Bot account bound to the event are always excluded.
- Muted status does not affect eligibility.
- No additional threshold such as requiring users to follow the organizer is available.
- A single event accepts at most 4,095 candidates. Observing a 4,096th unique
  eligible account fails the event and no draw occurs.

### Deadline and Freeze

After the deadline, the system performs one resumable collection pass over
blocks and each selected source in canonical favorite, boost, reply order, then
freezes the inclusive union after fixed exclusions. An account that satisfies
at least one selected interaction when its source is observed and retains it
until the pass completes must be included unless a fixed exclusion applies.
When an eligibility-relevant interaction or the organizer's block state changes
after the pass begins, the MVP does not guarantee either inclusion or
exclusion; the observed result may depend on when the relevant API page or
reply context is fetched. The system does not track interaction history or
determine eligibility from interaction timestamps.

A public event must not display the candidate list until after it is frozen. While the event is active, it displays neither a real-time count nor a real-time list.

## Editing and Cancellation

Editing and cancellation are not exposed by the current product. A confirmed
event proceeds through the existing durable close, freeze, draw, and
publication flow. These organizer-management capabilities require a separate
feature specification before implementation.

## Draw and Results

### Event States

The event follows the logical state sequence below. These are internal state keys; each corresponding user-visible label is resolved from the `zh-CN` localization catalog:

```txt
pending_confirmation -> active -> freezing -> awaiting_randomness -> drawn -> result_published
```

An expired creation link, freeze failure, randomness-source failure, or
result-notification failure must appear as an explicit terminal or retry-pending
state. A determined result is never redrawn because notification delivery
failed.

### Candidate Count Handling

- If the candidate count is 0, publish a localized no-winner result.
- If the candidate count does not exceed the winner count, every candidate wins, and the result states that no randomness source was used.
- If the candidate count exceeds the winner count, freeze the candidate list, lock a drand round that has not yet occurred, and select winners after its random value becomes available.

After the candidate list is frozen, deletion or renaming of a candidate account, or loss of connectivity to its instance, does not change the result. Frozen draw material uses the canonical actor URI when available and otherwise a stable connection-scoped Mastodon identity. If the Bot cannot mention a winner, it does not redraw.

### Draw Reproducibility

A public event provides a reproducible draw from its published frozen candidate list: only after the candidate list is frozen does the system select a future drand round. The public details page displays the complete candidate list, candidate count, candidate snapshot digest, drand information, selection-rule version, and winner result so that a third party can reproduce the selection result. Candidate-list construction remains a trust boundary: the public material does not independently prove the completeness of Mastodon API responses or the application of the organizer's private block data.

### Result Notifications

- Public event: The Bot publishes D under the latest event notification and mentions the organizer and winners. When there is no winner, it mentions only the organizer.
- The Bot does not mention non-winning participants or send additional direct messages to winners.

All result-notification content resolves from the predefined `zh-CN` localization resources.

## Pages and Visibility

### Creation and Confirmation Page

Only a user who holds a valid creation link and is signed in as the author of A may enter. This page handles configuration, authorization-result feedback, and creation confirmation.

### Public Details Page

This page is accessible to anyone. It always displays the selected rules as an
explicit localized OR statement, plus the target-post link, deadline, and
number of winners. After freezing, it displays candidates
and verification material; after the draw, it displays the result. A failed
event displays only the necessary localized status and reason.

### Organizer Management Page and My Events List

Organizer management, editing, cancellation, and a personal event list remain
deferred. Confirmation success links directly to the public event details page.

## Authorization and Failure Handling

Each event uses separate authorization and a required opaque instance
connection; it provides no persistent-storage toggle. The credential is
attached to that event and is not shared with other events created by the same
organizer. After draw completion or freeze failure, the system attempts
revocation through the same connection and transactionally deletes the
event-specific credential ciphertext even when revocation cannot be confirmed.

When an event has at least the configured authorization-check lead time
remaining, the system schedules one authorization-health check for that lead
time before its deadline. The lead time defaults to 24 hours. If an event has
less than the configured lead time remaining at creation, authorization is
validated during freezing instead.

If the scheduled check finds that authorization is invalid, the Bot sends the organizer one localized direct notification containing an event-bound, one-time reauthorization link. Successful reauthorization verifies the same organizer representation and replaces the event's stored credential atomically at most once. Wrong-account, expired, replayed, or connection-swapped callbacks do not replace it. The freezing operation always validates authorization again. If authorization is invalid when freezing begins, the existing freeze-failure behavior applies and no winner is produced.

A newly configured operator block stops setup and renewal for that instance but
does not interrupt freeze work that already holds an event token. Unsafe,
incompatible, malformed, unavailable, or identity-inconsistent instance
responses stop safely with localized content-free recovery guidance and no
partial event state.

If authorization is revoked, the target post becomes inaccessible, an instance API remains unhealthy, or the candidate limit is exceeded, the event fails and produces no winner. The Bot posts a localized public explanation under the latest event notification and mentions the organizer. A notification-stream interruption is a recoverable ingestion failure: after reconnecting, the system first recovers missed events and does not interpret the interruption itself as event failure. If the randomness source or post publication fails temporarily, the system retains the frozen list and determined result and retries without changing the list, changing the locked randomness round, or redrawing.

## Abuse Controls

- Every attempt to publish a Bot status is attributed to the account that initiated the event and is checked immediately before the Mastodon network request.
- One initiating account may consume at most 10 publication attempts per UTC hour and 50 publication attempts per UTC calendar day.
- The Bot as a whole may consume at most 50 publication attempts per UTC hour and 200 publication attempts per UTC calendar day.
- The system does not maintain an event-level publication counter.
- A permitted attempt consumes both applicable allowances before the request is sent, regardless of whether Mastodon ultimately accepts the request or returns an error. If either allowance is exhausted, the request is not sent and the publishing adapter reports an ordinary integration failure. The business flow applies its normal request-specific failure handling and does not create a special limit state or recovery path.
- UTC window boundaries receive no special treatment.
- Repeated mentions in the same target post do not create duplicate events or intentional duplicate publication work.

## Explicitly Deferred Capabilities

- Private target posts, editing, cancellation, and organizer/domain migration.
- User defaults and a list of giveaways in which the user participated.
- Persistent user-level authorization and authorization management.
- Voting, weighting, follow requirements, and muted-account filtering.
- An administrator dashboard and a complete dispute arbitration process.
- Locales other than the predefined MVP `zh-CN` locale.
