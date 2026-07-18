# Feature Specification: Public Giveaway Core Path

**Feature Branch**: `[001-public-giveaway-core]`

**Created**: 2026-07-18

**Status**: Draft

**Input**: User description: "Focus on the confirmed MVP Scope: Core Public Giveaway Path, ignoring Suggested Internal Stages / Commit Shape. Leave LLM for later, require manual organizer form submission, explicitly mark this path as the core function path, include an automated end-to-end test covering this path, and treat deployment/manual testing scripts as out of scope."

## Clarifications

### Session 2026-07-18

- Q: Which organizer federation scope belongs in this core path? -> A: Same-instance organizers only; remote organizers receive clear localized unsupported feedback, delivered through the reusable Bot feedback pattern intended for future Mastodon status feedback.
- Q: Should public randomness be required when frozen candidates exceed requested winners? -> A: Public randomness is required for greater-than-winner candidate cases, and automated tests use a controlled randomness double instead of live external services.
- Q: How should the creation link be delivered for supported public and unlisted mentions? -> A: The Bot sends the creation link in a direct organizer-only reply to the target post.
- Q: What result verification material must the public details page expose after drawing? -> A: The page shows full reproducibility material: frozen candidates, candidate count, candidate snapshot digest, randomness round and value when used, application-version draw rule label, and winners.
- Q: Should organizer block exclusion be included in the core path? -> A: Organizer block exclusion is included, and organizer authorization must provide access sufficient to apply it during candidate freezing.
- Q: When are organizer credentials durably stored? -> A: Credentials are committed and stored only alongside successful creation form submission and event creation, never as durable event authorization before the event exists.
- Q: How detailed must external-service failure coverage be in this core path? -> A: Before event creation, OAuth or organizer-authorization failures show localized recoverable feedback without creating an event or persisting event-scoped credentials. After event creation, tests cover the shared boundary that any required external-service interaction failure moves the event to `failed` with a structured `failureCode`; branch-specific retry, monitoring, and per-service failure matrices are deferred.
- Q: What labels the initial draw rule version and candidate order? -> A: The draw rule version is the application version from root `package.json`, and the public result page publishes candidates in the exact canonical order used for drawing.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Complete a Public Favorite Giveaway (Priority: P1)

An organizer creates a public giveaway by mentioning the Bot in a public or unlisted Mastodon post, opens the private creation link, authorizes as the post author, manually confirms the giveaway settings, and later sees the Bot publish the final result after the deadline.

**Why this priority**: This is the core function path for the product. It proves that Lucky Mastodon can turn a Mastodon post into a completed public giveaway without manual candidate collection by the organizer.

**Independent Test**: Can be fully tested by an automated end-to-end scenario that starts with a supported Mastodon mention, completes organizer authorization and manual form confirmation, advances the event past its deadline, freezes favorite candidates, determines winners, publishes the result, and verifies the public details page.

**Acceptance Scenarios**:

1. **Given** a public or unlisted target post that directly mentions the Bot and has no existing giveaway, **When** the Bot receives the mention, **Then** the organizer receives a one-time creation link bound to that target post in a direct organizer-only Bot reply.
2. **Given** the organizer opens a valid creation link, **When** they authorize as the target post author, **Then** they can manually configure and confirm the giveaway.
3. **Given** the organizer opens a valid creation link, **When** OAuth or organizer authorization fails before confirmation, **Then** the web flow shows localized recoverable feedback without creating an event or persisting event-scoped credentials.
4. **Given** the organizer confirms valid giveaway settings, **When** the event is created, **Then** the Bot publishes a localized event notification with a public details link and the same public or unlisted visibility as the target post.
5. **Given** the event deadline has passed and eligible favorites exist, **When** the system freezes the candidate list and determines winners, **Then** the Bot publishes a localized result notification with the target post's public or unlisted visibility and the public details page shows the frozen result.

---

### User Story 2 - Inspect a Public Giveaway Result (Priority: P2)

A participant or third party opens the public details page for a created giveaway and can understand the rules while the event is active, then inspect the frozen candidates and result after the event is drawn.

**Why this priority**: Public visibility is the trust mechanism for this product. Even in the narrow core path, users need a stable place to inspect what happened.

**Independent Test**: Can be tested by opening the public details page before and after the deadline and verifying that active events hide candidates, while drawn events show the frozen candidate list and result material.

**Acceptance Scenarios**:

1. **Given** a public giveaway is active, **When** anyone opens the public details page, **Then** the page shows the target post, giveaway title, deadline, winner count, and favorite-only rule without showing live candidates or live counts.
2. **Given** a public giveaway has been drawn, **When** anyone opens the public details page, **Then** the page shows the frozen candidate list in draw order, candidate count, candidate snapshot digest, randomness round and value when used, application-version draw rule label, and winners.
3. **Given** any public giveaway state, **When** the details page is rendered on a mobile viewport, **Then** its public history is shown as a single chronological timeline whose stages are expanded by default and can each be folded or expanded independently.
4. **Given** an active giveaway has not reached freezing, **When** its details page is opened, **Then** the timeline shows `event-start`, any future `event-update` entries, and exactly one final `ongoing` stage; no candidate count or candidate identity is shown.
5. **Given** freezing has started but no result exists, **When** its details page is opened, **Then** the timeline shows `event-start`, any future `event-update` entries, and exactly one final `drawing` stage containing all timestamps and progress from freeze start through result generation; it does not expose an incomplete candidate list.
6. **Given** a giveaway completes normally, **When** its details page is opened, **Then** the timeline contains only `event-start`, zero or more future `event-update` entries, `frozen`, `result`, and `published`, in that order.
7. **Given** a giveaway fails or a future feature cancels it, **When** its details page is opened, **Then** one `failed` or `canceled` terminal stage follows the previously completed entries and no later lifecycle stage is shown.

#### Public Details Timeline Contract

- The page is mobile-first and read-only. Its compact header contains only the
  Lucky Mastodon brand and a link to the target toot; it does not contain
  unrelated home, about, management, edit, cancel, retry, boost, or LLM
  controls.
- Every timeline entry is a disclosure section with a familiar expand/fold
  control. Entries are expanded by default, remain independently operable, and
  expose their stage name and timestamp while folded.
- `event-start` contains the complete event information known at creation:
  title, target-post author and link, start time, deadline, display timezone,
  requested winner count, favorite-only eligibility rule, target visibility,
  and target-post snapshot.
- The page architecture reserves `event-update` entries for the complete
  product. Each saved edition appears chronologically after `event-start` and
  presents the update timestamp, actor, and changed values in the same event
  record language. Editing is not implemented by this MVP, so this feature
  MUST NOT fabricate `event-update` entries.
- `frozen` contains freeze start and completion timestamps, the complete
  immutable candidate list in canonical draw order, candidate count, and
  candidate snapshot digest. It does not label winners because the result did
  not exist when the snapshot was frozen.
- `result` contains the result timestamp, outcome and winners, randomness round
  and value when required, and application-version draw rule label. It MUST NOT
  repeat the complete candidate list.
- `published` links to the published result toot, gives its publication
  timestamp, and states that the event is complete and will receive no later
  lifecycle changes.
- After a result is durably generated but before its result toot is published,
  the timeline ends at `result` and MUST NOT claim that the event is complete.
  Successful result publication requires a persisted canonical toot URL.
- `ongoing` is the sole final current stage before freeze and appears directly
  after `event-start` or the latest `event-update`. `drawing` is the sole final
  current stage from freeze start until a result is generated and appears in
  the same position. `failed` and future `canceled` entries are terminal and
  suppress all stages that did not complete before them.
- Reproducibility material belongs to the stage that produced it. The page MUST
  NOT add a separate verification-information footer that duplicates snapshot,
  randomness, rule, candidate, or result data.
- [public-details-mobile-timeline-reference.png](public-details-mobile-timeline-reference.png)
  is a non-authoritative visual reference only. It illustrates hierarchy and
  mobile composition, but it is not an exact rendering target. This written
  specification is the sole authority for behavior, content, states,
  accessibility, responsiveness, and implementation decisions.

---

### User Story 3 - Keep Unsupported Paths Explicitly Outside the Core Path (Priority: P3)

An organizer who tries to use a target post or option outside this core path receives clear localized feedback instead of the system silently pretending the full product scope is available.

**Why this priority**: The core path must be narrow without creating misleading behavior that conflicts with the final specification.

**Independent Test**: Can be tested by attempting unsupported creation inputs and verifying that the system does not create an event and gives clear localized status.

**Acceptance Scenarios**:

1. **Given** a private or direct target post mentions the Bot during this feature scope, **When** the mention is processed, **Then** no public giveaway is created and the organizer receives or can view a localized not-yet-supported explanation appropriate to the post visibility.
2. **Given** an organizer reaches the confirmation page, **When** they configure the giveaway, **Then** only favorite-based eligibility is available and no LLM-assisted parsing control is offered.

### Edge Cases

- If the same target post mention is received more than once, only one creation path is created and only one event may be confirmed for that target post.
- If the creation link is expired, already used, or not bound to the current authorized organizer, the user cannot continue and must start again from a new Bot mention.
- If the submitted deadline is less than five minutes after validation time, the event is not created and the organizer keeps their form input.
- If the candidate count is zero, the event completes with a no-winner result.
- If the candidate count is less than or equal to the requested winner count, all candidates win and the result states that public randomness was not required.
- If the candidate count is greater than the requested winner count, the result uses public randomness selected only after the candidate list is frozen.
- If a candidate is blocked by the organizer at collection time, that account is excluded from the frozen candidate list.
- If a result has already been determined, later notification publication retries must not change the candidate list or redraw winners.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST treat a public or unlisted Mastodon post that directly mentions the Bot as the target post for one public giveaway.
- **FR-002**: The system MUST allow at most one giveaway to be created for the same target post.
- **FR-003**: The system MUST create a high-entropy one-time creation link for a supported target post, make that link valid for 24 hours, and deliver it in a direct organizer-only Bot reply to the target post.
- **FR-004**: The system MUST require the user opening a creation link to authorize through Mastodon with access sufficient to verify identity, read the target post, collect favorites, and apply organizer block exclusions before confirming the giveaway.
- **FR-005**: The system MUST verify that the authorized account is the author of the target post before allowing confirmation.
- **FR-006**: The organizer MUST manually submit all required configuration values: deadline, winner count, timezone, and favorite-only eligibility; an optional title may be submitted.
- **FR-007**: The system MUST commit and store the event-scoped Mastodon credential only in the same successful confirmation operation that creates the event; it MUST NOT create durable event authorization storage before the event exists.
- **FR-008**: The confirmation form MUST offer no LLM-assisted parsing or automatic form-filling controls in this feature scope.
- **FR-009**: The system MUST reject winner counts outside 1 through 20.
- **FR-010**: The system MUST reject a deadline that is less than five minutes after the current validation time.
- **FR-011**: When the organizer confirms valid settings, the system MUST create an active public giveaway bound to the target post and publish a localized event notification with a public details link.
- **FR-012**: The public details page MUST show active giveaway rules and target-post information without displaying live candidate counts or live candidate lists.
- **FR-013**: After the deadline, the system MUST perform one collection pass for favorite-based participation and freeze the resulting candidate list.
- **FR-014**: Each eligible account MUST receive at most one candidacy, with no weighting or multiple entries.
- **FR-015**: Accounts blocked by the organizer at collection time MUST be excluded from the frozen candidate list; if block exclusions cannot be checked, the event must not produce a winner.
- **FR-016**: A single event MUST fail without drawing if the frozen candidate list would exceed 5,000 candidates.
- **FR-017**: If the frozen candidate count is zero, the system MUST produce a localized no-winner result.
- **FR-018**: If the frozen candidate count is less than or equal to the winner count, the system MUST mark every candidate as a winner and state that public randomness was not required.
- **FR-019**: If the frozen candidate count is greater than the winner count, the system MUST select winners only after freezing the candidate list and associating the result with public randomness material.
- **FR-020**: The system MUST publish a localized result notification after the result is determined.
- **FR-021**: The public details page MUST show full reproducibility material after the event is drawn, including frozen candidates in the exact canonical order used for drawing, candidate count, candidate snapshot digest, randomness round and value when used, application-version draw rule label, and winners.
- **FR-022**: The system MUST provide clear localized not-yet-supported feedback for private events, direct-post mentions, remote organizers, boost-based eligibility, editing, cancellation, and LLM-assisted parsing.
- **FR-023**: The public details page MUST present event history as a mobile-first chronological timeline of independently foldable disclosure sections that are expanded by default.
- **FR-024**: The public details timeline MUST expose full event creation information in `event-start`; it MUST support chronological `event-update` records for future editions without fabricating update records in this MVP.
- **FR-025**: Before freeze, `ongoing` MUST be the only final current stage after the latest configuration entry; from freeze start until result generation, `drawing` MUST replace it as the only final current stage and MUST not expose incomplete candidates.
- **FR-026**: For a normally completed event, the only permitted timeline entry kinds are `event-start`, zero or more `event-update` entries, `frozen`, `result`, and `published`, in chronological order.
- **FR-027**: The `frozen` entry MUST contain the complete immutable candidate list, count, digest, and freeze timestamps; the `result` entry MUST contain the outcome, winners, draw-rule version, and randomness material when used without repeating the candidate list.
- **FR-028**: The `published` entry MUST link to the result toot, expose its publication timestamp, and state that the event is complete.
- **FR-029**: A failed event, or a canceled event introduced by a future feature, MUST end with exactly one terminal `failed` or `canceled` entry after all previously completed entries and MUST show no later stage.
- **FR-030**: Reproducibility data MUST be located in the timeline entry that produced it; the page MUST NOT render a separate duplicative verification-information footer.
- **FR-031**: The public details header MUST contain the brand and target-toot link without unrelated navigation or organizer-only controls.

### Privacy, Federation, and Localization Requirements *(mandatory where applicable)*

- **PFL-001**: Event authorization material, creation-link secrets, and organizer-only state MUST NOT be exposed on the public details page or in public Bot messages; the one-time creation link may appear only in the direct organizer-only setup reply.
- **PFL-002**: OAuth callback handling before confirmation MUST NOT commit durable event authorization material; credential persistence begins only with the created event.
- **PFL-003**: Public giveaway notifications MUST preserve the target post's public or unlisted visibility semantics.
- **PFL-004**: This core path is limited to same-instance organizers whose authorization can be verified on the Bot deployment's supported Mastodon instance; remote organizers must receive clear localized unsupported feedback rather than being silently treated as successful.
- **PFL-005**: Every user-visible frontend string and Bot message introduced by this feature MUST resolve through the predefined `zh-CN` localization resources.
- **PFL-006**: Private-event data, participant lists for private posts, and organizer management links are out of scope and MUST NOT be exposed by this public core path.

### Reliability and Recovery Requirements *(mandatory where applicable)*

- **RR-001**: Duplicate mention notifications, duplicate task execution, or repeated page submissions MUST NOT create duplicate giveaways, duplicate Bot event notifications, duplicate candidates, or duplicate result notifications.
- **RR-002**: Once the candidate list is frozen, the system MUST NOT change the frozen list because of later favorites, unfavorites, account renames, account deletion, or result-notification retry.
- **RR-003**: Once a result is determined, the system MUST NOT redraw winners because notification delivery failed or was retried.
- **RR-004**: Before an event is created, OAuth or organizer-authorization failure MUST show localized recoverable feedback and MUST NOT create an event or persist event-scoped credentials.
- **RR-005**: After an event is created, failure of any required external-service interaction, including target-post access, favorite collection, blocked-account exclusion, public randomness, or Bot publication, MUST move the event to the visible `failed` state with a structured `failureCode` instead of fabricating success.
- **RR-006**: Long-running work after confirmation MUST continue asynchronously; the organizer's confirmation request must not remain open until candidate collection or drawing is complete.
- **RR-007**: This core path MUST test the shared post-creation external-failure boundary, but branch-specific retry behavior, monitoring behavior, and separate per-service failure matrices are deferred.

### Verification and Maintainability Requirements *(mandatory)*

- **VM-001**: The feature MUST include one automated end-to-end test that covers the full core function path from supported Bot mention through public result details, including a greater-than-winner candidate case that uses a controlled randomness double rather than live external services.
- **VM-002**: Behavior that can be tested below the end-to-end level MUST also have focused automated coverage at the lowest practical layer.
- **VM-003**: The relevant product, testing, localization, and component guidance MUST be updated in the same change if implementation changes user-visible behavior, commands, environment expectations, or repository ownership boundaries.
- **VM-004**: This task MUST NOT add a separate manual deployment exercise or manual test script as a deliverable.
- **VM-005**: Localized unsupported feedback for this feature MUST use a reusable Bot feedback pattern suitable for future Mastodon status feedback.

### Key Entities *(include if feature involves data)*

- **Target Post**: The Mastodon post that directly mentions the Bot and uniquely anchors the giveaway.
- **Organizer**: The author of the target post and the only account allowed to confirm the giveaway.
- **Creation Link**: A one-time, time-limited invitation that lets the organizer start authorization and confirmation for a specific target post.
- **Public Giveaway**: The active or completed event configured from a public or unlisted target post.
- **Candidate Snapshot**: The frozen list of eligible favorite participants after deadline collection and exclusions.
- **Winner Result**: The determined outcome for a giveaway, including winner identities and whether public randomness was required.
- **Bot Notification**: A Mastodon status published by the Bot for creation, event publication, result publication, or visible failure feedback.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A supported organizer can complete confirmation for a public favorite giveaway in one web flow after opening the creation link.
- **SC-002**: The automated end-to-end test proves the complete core path from supported Bot mention to public result details without contacting live external services.
- **SC-003**: Before the deadline, the public details page exposes zero live candidate names and zero live candidate counts.
- **SC-004**: After drawing, the public details page displays 100% of frozen candidates in draw order, 100% of winners, the candidate snapshot digest, the application-version draw rule label, and any randomness round and value used for the completed event.
- **SC-005**: Duplicate delivery of the same target-post mention results in no more than one confirmed giveaway for that target post.
- **SC-006**: In candidate-count scenarios of zero, not more than winner count, and greater than winner count, the result clearly states the correct outcome and whether public randomness was used.

## Assumptions

- This feature is the core function path MVP, not the full product MVP described in `doc/init/spec.md`.
- Public and unlisted posts are included; private events and direct-post behavior are deferred except for clear not-yet-supported feedback.
- Favorite-only eligibility is the only participation rule in this feature scope.
- LLM-assisted parsing is deferred; organizers manually fill and submit the confirmation form.
- Editing and cancellation are deferred.
- Remote-organizer support is deferred; remote organizers must receive clear localized unsupported feedback.
- Real deployment exercises and manual testing scripts are out of scope for this task.
- Automated tests must not contact live Mastodon, public randomness, LLM, developer databases, developer environment files, or persistent deployment volumes.
