# Mastodon Giveaway Bot Initial Feature Specification

## Document Purpose

This document defines the MVP's user-visible behavior and business rules and serves as the input foundation for a later `speckit specify` workflow. It does not define database tables, APIs, token formats, algorithm implementations, or deployment methods. See [prd.md](prd.md) for product context and trade-offs, and [tech.md](tech.md) for the technical architecture.

## Scope and Terminology

- **Target post A**: The post in which the user directly mentions `@bot`, and the sole object to which the event is bound.
- **Creation notification B**: The Bot's direct reply to A. It mentions only the organizer and contains the creation link.
- **Event notification C**: The Bot notification sent after successful creation. It replies to A for a public event and directly replies to A for a private event.
- **Result notification D**: The Bot notification sent after a draw or failure.
- **Organizer**: The author of target post A and the only user who can create, edit, or cancel the event. The organizer may belong to a Mastodon instance other than the Bot's instance.
- **Public event**: An event whose target post A has `public` or `unlisted` visibility.
- **Private event**: An event whose target post A has `private` visibility.

## Supported Scope

| Target Post Visibility | Supported | Event Type |
| --- | --- | --- |
| `public` | Yes | Public event |
| `unlisted` | Yes | Public event |
| `private` | Yes | Private event |
| `direct` | No | The Bot sends a direct unsupported-message notice |

At most one event may be created for the same target post. The target post may reply to another post, but the event still applies only to the target post itself.

An organizer from a remote Mastodon instance has the same supported event capabilities as an organizer on the Bot's instance. If the organizer's home instance cannot complete the required identity verification or authorization flow, the system must present a clear failure rather than silently treating remote organizers as unsupported.

A private event does not require the Bot and organizer to follow each other. Once A directly mentions the Bot, the Bot is an explicit recipient of that `private` post. B, C, and D are direct replies to the organizer and explicitly mention the organizer. Account-level or client-level notification filtering may affect whether the user sees a notification immediately, but it does not change the post's access scope.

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
3. B contains a high-entropy, one-time creation link bound to A and valid for 24 hours.
4. After opening the link, the user signs in through the target post author's Mastodon instance and authorizes the permissions required to create this event.
5. The system must verify that the authorized account is the author of A; otherwise, it refuses to continue.
6. If the link is expired or already used, the user must publish a new post mentioning `@bot`. An old link cannot be renewed.

If the Bot cannot send B, the system records the failure and retries a limited number of times. It does not expose a separate public creation entry point.

If the notification stream disconnects briefly, the system must reconnect automatically and recover notifications missed during the interruption. The same notification may arrive through both the real-time stream and recovery retrieval but must be processed only once. While the persistent connection is unavailable, creation notifications may be delayed, but the system must not mark an event as handled before it has determined whether events were missed.

### Configuration and Confirmation

The organizer must explicitly confirm:

- The deadline.
- The number of winners, from 1 to 20.
- The interaction requirement for a public event.
- An optional title.
- The timezone used to display the deadline externally.

When the title is empty, the product uses the localized `zh-CN` default giveaway title from the message catalog. The deadline is displayed in the timezone selected during organizer confirmation and is handled internally in UTC.

For both initial confirmation and later edits, the submitted deadline must be at least five minutes later than the current server time when the request is validated. Client-side validation may provide immediate feedback but is not authoritative.

The page initially provides no business defaults. The user may explicitly select the LLM-assisted parsing action. The system then sends only the target post body to the model service, attempts to fill content that the model identifies clearly, and marks the automatically populated fields. It does not send authorization tokens and does not confirm or submit on the user's behalf. If parsing fails, the user can still complete creation manually.

### Successful Creation Notification

- Public event: The Bot replies to A with C. Its localized content includes a giveaway summary and a link to the public details page, and its reply visibility follows A.
- Private event: The Bot directly replies to A with C, mentions only the organizer, and includes a localized giveaway summary and an organizer management link.

## Eligibility and Snapshot

### Public Event Interaction Requirements

The organizer must choose one of four eligibility requirements:

- Favorite only.
- Boost only.
- Favorite and boost.
- Favorite or boost.

Each eligible user receives exactly one candidacy, with no weighting or additional draw entries.

### Private Event Interaction Requirements

A private event always uses favorite-based participation. It cannot be selected or edited to use a boost requirement.

### Fixed Exclusions and Limits

- Accounts blocked by the organizer are always excluded from the candidate list.
- Muted status does not affect eligibility.
- No additional threshold such as requiring users to follow the organizer is available.
- A single event accepts at most 5,000 candidates. If it exceeds the limit, the event enters failure handling and no draw occurs.

### Deadline and Freeze

After the deadline, the system performs one paginated collection pass over the required interaction and exclusion data, then freezes the resulting candidate list. An account that satisfies the selected interaction requirement when the pass begins and retains every required interaction until the pass completes must be included unless a fixed exclusion applies. When an eligibility-relevant interaction or the organizer's block state changes after the pass begins, the MVP does not guarantee either inclusion or exclusion; the observed result may depend on when the relevant API page is fetched. The system does not track interaction history or determine eligibility from interaction timestamps.

A public event must not display the candidate list until after it is frozen. While the event is active, it displays neither a real-time count nor a real-time list.

## Editing and Cancellation

### Editable Fields

While an event is active, the organizer may change:

- The deadline.
- The number of winners.
- The title.
- The interaction requirement for a public event.

The favorite-only requirement of a private event is fixed and cannot be changed. The target post, organizer, event visibility, and event type cannot be changed. The system does not listen for or synchronize the target post's edit history.

Deadline edits use the same server-authoritative five-minute minimum defined for initial confirmation.

### Edit Notifications

- After every successful edit to a public event, the Bot adds a new localized event update notification under A instead of silently modifying an earlier notification.
- For a private event, the Bot sends the organizer a localized direct notification.

The result notification for a public event always replies to the latest creation or edit event notification.

### Cancellation

The organizer may cancel the event before the deadline. Cancellation is unavailable after freezing begins. After cancellation, the system terminates the event, revokes the event-specific authorization, and publishes a localized cancellation notification that matches the event's visibility.

## Draw and Results

### Event States

The event follows the logical state sequence below. These are internal state keys; each corresponding user-visible label is resolved from the `zh-CN` localization catalog:

```txt
pending_confirmation -> active -> freezing -> awaiting_randomness -> drawn -> result_published
```

An expired creation link, organizer cancellation, freeze failure, randomness-source failure, or result-notification failure must appear as an explicit terminal or retry-pending state. A determined result is never redrawn because notification delivery failed.

### Candidate Count Handling

- If the candidate count is 0, publish a localized no-winner result.
- If the candidate count does not exceed the winner count, every candidate wins, and the result states that no randomness source was used.
- If the candidate count exceeds the winner count, freeze the candidate list, lock a drand round that has not yet occurred, and select winners after its random value becomes available.

After the candidate list is frozen, deletion or renaming of a candidate account, or loss of connectivity to its instance, does not change the result. If the Bot cannot mention a winner, it does not redraw.

### Draw Reproducibility

A public event provides a reproducible draw from its published frozen candidate list: only after the candidate list is frozen does the system select a future drand round. The public details page displays the complete candidate list, candidate count, candidate snapshot digest, drand information, selection-rule version, and winner result so that a third party can reproduce the selection result. Candidate-list construction remains a trust boundary: the public material does not independently prove the completeness of Mastodon API responses or the application of the organizer's private block data. A private event does not publish this verification material.

### Result Notifications

- Public event: The Bot publishes D under the latest event notification and mentions the organizer and winners. When there is no winner, it mentions only the organizer.
- Private event: The Bot publishes D directly under A, mentions the organizer and winners, and includes no event link.
- The Bot does not mention non-winning participants or send additional direct messages to winners.

All result-notification content resolves from the predefined `zh-CN` localization resources.

## Pages and Visibility

### Creation and Confirmation Page

Only a user who holds a valid creation link and is signed in as the author of A may enter. This page handles configuration, authorization-result feedback, and creation confirmation.

### Public Details Page

This page applies only to public events and is accessible to anyone. It displays event rules, the target-post link, deadline, number of winners, and change history. After freezing, it displays candidates and verification material; after the draw, it displays the result. For a failed or canceled event, it displays only the necessary localized status and reason and does not display a candidate list for a canceled event.

### Organizer Management Page and My Events List

These views require sign-in with minimum permissions. Organizers can view events they created and edit or cancel events that remain actionable. Private event data is available only through the organizer management page; no public details page is generated.

## Authorization and Failure Handling

Each MVP event uses separate authorization and provides no persistent-storage toggle. The credential is attached to that event and is not shared with other events created by the same organizer. After cancellation, draw completion, or freeze failure, the system revokes and deletes the event-specific authorization.

When an event has at least 24 hours remaining, the system schedules one authorization-health check for 24 hours before its deadline. Creating or editing an event reschedules this check against the current deadline. If an event has less than 24 hours remaining after creation or editing, the system removes any pending pre-freeze check and does not perform a replacement check; authorization is validated during freezing instead.

If the scheduled check finds that authorization is invalid, the Bot sends the organizer one localized direct notification containing an event-bound, one-time reauthorization link. Successful reauthorization replaces the event's stored credential. The freezing operation always validates authorization again. If authorization is invalid when freezing begins, the existing freeze-failure behavior applies and no winner is produced.

If authorization is revoked, the target post becomes inaccessible, an instance API remains unhealthy, or the candidate limit is exceeded, the event fails and produces no winner. For a public event, the Bot posts a localized public explanation under the latest event notification and mentions the organizer. For a private event, the Bot directly sends the organizer a localized explanation. A notification-stream interruption is a recoverable ingestion failure: after reconnecting, the system first recovers missed events and does not interpret the interruption itself as event failure. If the randomness source or post publication fails temporarily, the system retains the frozen list and determined result and retries without changing the list, changing the locked randomness round, or redrawing.

## Abuse Controls

- Every attempt to publish a Bot status is attributed to the account that initiated the event and is checked immediately before the Mastodon network request.
- One initiating account may consume at most 10 publication attempts per UTC hour and 50 publication attempts per UTC calendar day.
- The Bot as a whole may consume at most 50 publication attempts per UTC hour and 200 publication attempts per UTC calendar day.
- The system does not maintain an event-level publication counter.
- A permitted attempt consumes both applicable allowances before the request is sent, regardless of whether Mastodon ultimately accepts the request or returns an error. If either allowance is exhausted, the request is not sent and the publishing adapter reports an ordinary integration failure. The business flow applies its normal request-specific failure handling and does not create a special limit state or recovery path.
- UTC window boundaries receive no special treatment.
- Repeated mentions in the same target post do not create duplicate events or intentional duplicate publication work.

## Explicitly Deferred Capabilities

- User defaults and a list of giveaways in which the user participated.
- Persistent user-level authorization and authorization management.
- Voting, weighting, follow requirements, and muted-account filtering.
- A public verification page or participant-wide notifications for private events.
- An administrator dashboard and a complete dispute arbitration process.
- Locales other than the predefined MVP `zh-CN` locale.
