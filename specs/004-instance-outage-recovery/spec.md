# Feature Specification: Instance Availability Recovery

**Feature Branch**: `[004-instance-outage-recovery]`

**Created**: 2026-07-23

**Revised**: 2026-07-24

**Status**: Draft

**Input**: User description: "The Bot must handle every received mention and
publish every required Bot message reliably across Bot-host and organizer
instance interruptions and recoverable Lucky Mastodon-to-instance
communication failures. Recoverable failures delay the user-visible outcome
and resume after communication is restored; permanent permission,
authorization, validation, resource, or compatibility failures stop with an
explicit outcome. The supported journey begins when the Worker receives the
mention and ends when the Bot-host instance accepts the final result or failure
post. The candidate-freeze recovery window and creation-link validity are
hoster-configurable and default to 24 and 48 hours respectively."

## Clarifications

### Session 2026-07-24

- Q: When should creation-link validity begin if Bot-host downtime delays
  delivery? → A: Keep the configurable 48-hour validity period, but begin it
  when the Bot-host instance first accepts the creation-link post. Pre-delivery
  Bot-host downtime consumes none of the period; post-delivery organizer
  downtime does not extend it.
- Q: How should instance rate limiting appear in affected user journeys? → A:
  Treat it as temporary and recoverable in every phase. Worker-owned actions
  resume automatically; interrupted interactive actions preserve valid context
  and present retry guidance.
- Q: What user-facing guarantee applies when the Bot-host permanently rejects
  the first creation or unsupported-response post and no event page exists? →
  A: No end-user notification can be guaranteed. Stop the rejected
  publication, expose an operator-visible permanent failure, and do not attempt
  a misleading fallback through the same rejected Bot-host boundary.
- Q: What should the public timeline show while candidate freezing is delayed?
  → A: Show a generic localized drawing-delay state and the recovery-window
  expiry time in the event's selected display timezone, without exposing the
  organizer instance or raw failure details.
- Q: What happens to completed giveaway settings when an interruption causes
  authorization to expire before submission succeeds? → A: Preserve and
  restore every confirmation value across required reauthorization while the
  creation link remains valid. Values that have since become invalid remain
  visible and receive normal validation instead of being silently changed.

### Session 2026-07-23

- The feature boundary begins only after Lucky Mastodon's Worker receives a
  mention notification. A mention that the Bot-host instance never creates or
  that the Worker never receives is outside this guarantee.
- The supported-event boundary ends when the Bot-host instance accepts the
  final result or failure post. Subsequent federation to the organizer or other
  remote recipients is outside this feature.
- Worker-owned steps resume automatically after a recoverable interruption.
  Interactive organizer authorization and confirmation cannot finish without
  the organizer; those steps preserve recoverable context and present a clear
  retry path instead.
- A recoverable instance failure includes instance maintenance or outage and a
  temporary failure while Lucky Mastodon communicates with the Bot-host or
  organizer instance, including a timeout, interrupted or reset connection, or
  temporary unusable response or rate limit. A definitive authorization,
  permission, validation, resource, safety, or compatibility rejection is
  permanent.
- Direct browser communication with the organizer instance may also be blocked
  during interactive authorization. Browser-owned interruption requires the
  organizer to retry; Lucky Mastodon-to-instance interruption receives the same
  temporary user-facing classification rather than an invalid-authorization
  result.
- The candidate-freeze recovery window is hoster-configurable and defaults to
  24 hours from the first freeze attempt blocked by a recoverable organizer-
  instance failure. Recovery within the configured window resumes the event;
  expiry of the window ends it with freeze failure and no winner.
- Creation-link validity is a hoster-configurable deployment value that
  defaults to 48 hours from Bot-host acceptance of the creation-link post.
  Bot-host downtime before acceptance consumes none of the validity period;
  organizer-instance downtime after acceptance does not extend it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Receive Bot Responses After Host Recovery (Priority: P1)

An organizer whose mention has already reached Lucky Mastodon receives the
appropriate Bot response even when the Bot-host instance becomes temporarily
unavailable or communication between Lucky Mastodon and that instance is
temporarily interrupted. Any later creation, event, renewal, failure, or result
post is likewise delayed rather than lost, and appears no more than once after
communication recovers.

**Why this priority**: The Bot-host instance is the single messaging boundary
for every organizer and event. Losing or duplicating messages during ordinary
maintenance would make the product unreliable for all users.

**Independent Test**: Receive a supported mention, separately simulate
Bot-host maintenance, communication timeout, connection interruption, and
connection reset before each type of Bot response, restore communication, and
verify that the expected response is accepted exactly once without requiring
another mention or changing the event outcome.

**Acceptance Scenarios**:

1. **Given** the Worker has received a supported public or unlisted mention,
   **When** the Bot-host instance becomes unavailable before the creation
   response is accepted, **Then** the organizer receives no immediate response
   but the response is accepted exactly once within five minutes after service
   restoration without another mention, and the creation link receives its full
   configured validity period from that acceptance.
2. **Given** the Worker has received a private or direct mention, **When** the
   Bot-host instance is temporarily unavailable, **Then** the existing
   localized unsupported feedback is accepted exactly once after restoration.
3. **Given** a creation, event, renewal, failure, or result post is due,
   **When** the Bot-host instance is temporarily unavailable, **Then** the post
   remains pending and is accepted exactly once within five minutes after
   restoration.
4. **Given** a result has already been determined, **When** its Bot publication
   is delayed by a Bot-host interruption, **Then** recovery publishes the same
   result without changing candidates, randomness material, or winners.
5. **Given** the Bot-host instance remains online but Lucky Mastodon's
   communication attempt times out or is interrupted before a definitive
   outcome is received, **When** communication becomes reliable again, **Then**
   the same required Bot post reaches one final accepted outcome without a
   duplicate post.
6. **Given** the Bot-host instance temporarily rate-limits publication,
   **When** the restriction clears, **Then** the same required Bot post resumes
   automatically and reaches one final accepted outcome.
7. **Given** the Bot-host instance definitively rejects the first creation or
   unsupported-response post because of invalid authorization, insufficient
   permission, or invalid content, **When** no event page or alternate
   organizer channel exists, **Then** the publication stops with an
   operator-visible permanent failure and no end-user notification is
   guaranteed.
8. **Given** the Bot-host instance definitively rejects a post for an existing
   event, **When** the rejection is recognized, **Then** the publication stops
   and the event's existing public page exposes its applicable failure state
   without claiming successful Bot publication.

---

### User Story 2 - Complete Interactive Creation Across Organizer Downtime (Priority: P1)

A remote organizer whose instance is temporarily unavailable, or temporarily
unreachable from Lucky Mastodon, can continue from the original creation link
after recovery. Lucky Mastodon distinguishes its own available pages from the
organizer instance's unavailable authorization and validation steps, preserves
safe user input, and never creates a partially verified or duplicate event.

**Why this priority**: A delivered creation link is useful only if temporary
organizer-instance maintenance does not turn ordinary authorization or
confirmation into a misleading permanent failure.

**Independent Test**: Deliver a creation link to a remote organizer, separately
interrupt direct browser access and Lucky Mastodon's communication with the
organizer instance before authorization, during authorization, and during
confirmation submission, then restore communication and verify the organizer
can finish from the same still-valid link without duplicate events.

**Acceptance Scenarios**:

1. **Given** the Worker has received a supported mention but still requires the
   organizer instance before issuing setup, **When** that instance is
   temporarily unavailable, **Then** the creation response is delayed and is
   accepted automatically after recovery without another mention.
2. **Given** a valid creation link has already been delivered, **When** the
   organizer instance is unavailable while the organizer opens the Lucky
   Mastodon page, **Then** the Lucky Mastodon page remains available and clearly
   indicates that authorization cannot currently continue.
3. **Given** the organizer selects authorization while their instance is
   unavailable, **When** authorization cannot begin or complete, **Then** no
   event is created, the failure is presented as temporary, and the organizer
   can restart authorization from the same still-valid creation link after
   recovery.
4. **Given** the organizer has reached confirmation and entered valid settings,
   **When** their instance becomes unavailable or Lucky Mastodon's validation
   communication times out, is interrupted, or is temporarily rate-limited
   during submission, **Then** no partially verified event is reported, all
   submitted settings are preserved, and the organizer can retry submission
   after recovery.
5. **Given** the organizer's authorization remains valid after a failed
   submission, **When** they retry after recovery, **Then** they can continue
   without authorizing again.
6. **Given** the interactive authorization has genuinely expired during the
   interruption but the creation link remains valid, **When** the organizer
   returns after recovery, **Then** they are asked to authorize again without
   publishing another mention, and every previously entered confirmation value
   is restored afterward.
7. **Given** event creation committed but its success response was lost,
   **When** the organizer retries submission, **Then** Lucky Mastodon returns the
   existing event and public URL instead of creating another event.
8. **Given** the creation link expires before the organizer completes
   authorization or confirmation, **When** they return, **Then** the link is
   rejected and they are instructed to publish a new mention.

---

### User Story 3 - Resolve Candidate Freezing After Organizer Recovery (Priority: P2)

An organizer and the public can see that drawing is delayed when the
authoritative organizer instance is unavailable or temporarily unreachable
from Lucky Mastodon at the deadline. The event waits for the configured
recovery period, resumes automatically if possible, and otherwise ends
transparently without fabricating candidates or winners.

**Why this priority**: Candidate and exclusion data must come from the
authoritative organizer instance. Maintenance should receive a reasonable
recovery window, but an event must not remain unresolved indefinitely or claim
an unverifiable result.

**Independent Test**: Make the organizer instance unavailable or interrupt
Lucky Mastodon's communication before and during candidate freezing. Restore
communication once within the default 24-hour recovery window and once after
that window, repeat with one non-default configured window, and verify the
corresponding resumed-result and freeze-failure outcomes.

**Acceptance Scenarios**:

1. **Given** an active event reaches its deadline, **When** the organizer
   instance is temporarily unavailable or its communication with Lucky
   Mastodon is temporarily interrupted before candidate freezing can complete,
   **Then** the public event shows a localized freeze-delayed state and exposes
   the recovery-window expiry time in the event's selected display timezone,
   while exposing no partial candidate list or winner.
2. **Given** an event is freeze-delayed, **When** the organizer instance
   recovers within the configured recovery window, which defaults to 24 hours
   from the first blocked freeze attempt, **Then** the event resumes
   automatically, completes one candidate freeze, determines one result, and
   requires no organizer action.
3. **Given** candidate freezing started before the interruption, **When** the
   organizer instance recovers within the window, **Then** the event completes
   one coherent candidate snapshot rather than exposing or drawing from a
   partial snapshot.
4. **Given** the organizer instance remains unavailable or unreachable for the
   full configured recovery window, **When** the window expires, **Then** the
   event enters freeze failure, produces no winner, and proceeds to its
   localized failure publication.
5. **Given** freezing was delayed, **When** the public timeline is viewed,
   **Then** it distinguishes the configured deadline from the recovery-window
   expiry and actual freeze start and completion times without naming the
   unavailable instance or exposing raw failure details.
6. **Given** candidates and a result have already been frozen and determined,
   **When** the organizer instance later becomes unavailable, **Then** the
   frozen candidates and result remain unchanged.

---

### User Story 4 - Stop Clearly on Permanent Instance Failures (Priority: P3)

An organizer receives an explicit stopping point when an instance is reachable
but permanently rejects the required action, instead of seeing an endless
maintenance state or being asked to retry an action that cannot succeed.

**Why this priority**: Temporary unavailability and permanent rejection require
different user actions. Conflating them creates false hope, repeated requests,
and unclear event outcomes.

**Independent Test**: Exercise invalid authorization, insufficient permission,
invalid request, missing target, identity mismatch, unsafe destination, and
unsupported-instance cases and verify each stops with its existing localized
renewal, unsupported, or failure outcome.

**Acceptance Scenarios**:

1. **Given** an instance definitively rejects authorization or required
   permission, **When** the rejection is recognized, **Then** the organizer
   receives the applicable authorization, renewal, or event-failure outcome
   without automatic repetition of the same rejected action.
2. **Given** the authoritative target was deleted, became unsupported, or no
   longer matches its bound organizer, **When** validation occurs, **Then** setup
   or the event stops explicitly and no winner is produced from guessed data.
3. **Given** the organizer instance is unsafe, blocked, or incompatible,
   **When** setup or renewal is attempted, **Then** the organizer receives the
   existing localized stopping guidance and no partial setup or credential
   replacement is reported.
4. **Given** one organizer instance or one event encounters a permanent
   failure, **When** unrelated organizers and events continue, **Then** their
   journeys remain unaffected.

### Edge Cases

- The Bot host and organizer use the same instance and that instance becomes
  unavailable, delaying both organizer-authoritative work and Bot publication.
- The Bot-host instance recovers before the organizer instance, or the
  organizer instance recovers before the Bot host.
- Either instance alternates repeatedly between available and unavailable
  while one user-visible action remains pending.
- Bot-host downtime delays the creation response for longer than the configured
  creation-link validity period; the validity period still begins only when the
  Bot-host instance accepts the response.
- A delivered creation link expires during organizer-instance maintenance. Its
  configured expiry remains authoritative and is not silently extended.
- An authorization attempt expires while its 48-hour-by-default creation link
  remains valid.
- A preserved deadline becomes too soon while the organizer completes required
  reauthorization; the original value remains visible and receives the normal
  deadline validation.
- Organizer-instance failure occurs after submission committed but before the
  organizer received the success response.
- Organizer-instance failure occurs after some candidate observations but
  before a complete frozen snapshot exists.
- The organizer instance recovers at or after the configured freeze recovery
  boundary; the event remains failed and is not reopened.
- The organizer instance remains online, but Lucky Mastodon's communication
  repeatedly times out or is reset throughout the configured freeze recovery
  window.
- The result is determined while the Bot-host instance is unavailable.
- The Bot-host instance permanently rejects the first response for a received
  mention, leaving no existing event page or alternative organizer channel.
- The Bot-host instance accepts the result or failure post but federation to the
  organizer's instance is delayed or fails; that downstream delivery is outside
  this feature.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The availability guarantee for a supported giveaway MUST begin
  when Lucky Mastodon's Worker receives the mention and MUST end when the
  Bot-host instance accepts the final result or failure post.
- **FR-002**: Every received mention MUST reach exactly one existing product
  outcome: supported public or unlisted setup, or localized unsupported
  feedback for private or direct mentions. If permanent Bot-host rejection
  prevents that first response, the outcome MUST instead be the
  operator-visible permanent failure defined by FR-027.
- **FR-003**: Recoverable Bot-host failure, including instance unavailability,
  communication timeout, interruption, reset, temporary unusable response, or
  rate limit, MUST delay rather than discard any required creation,
  unsupported, event, renewal, failure, or result post.
- **FR-004**: A Bot post delayed by recoverable Bot-host unavailability MUST be
  accepted no more than once after service restoration.
- **FR-005**: Recoverable Bot-host unavailability MUST NOT require an organizer
  to publish another mention for a mention the Worker already received.
- **FR-006**: Delayed result publication MUST NOT change frozen candidates,
  randomness material, or winners.
- **FR-007**: Recoverable organizer-instance failure before setup is ready,
  including unavailability or interrupted Lucky Mastodon-to-instance
  communication or rate limiting, MUST delay setup and resume automatically
  from the received mention after communication is restored.
- **FR-008**: A delivered creation link MUST continue to open its Lucky Mastodon
  page while the organizer instance is unavailable, provided the link itself
  remains valid and Lucky Mastodon remains available.
- **FR-009**: If organizer-instance unavailability prevents interactive
  authorization from beginning or completing, Lucky Mastodon MUST present a
  localized temporary failure and allow authorization to restart from the same
  still-valid creation link.
- **FR-010**: A failed interactive authorization attempt MUST NOT create an
  event, report successful authorization, or persist an event credential.
- **FR-011**: If a recoverable organizer-instance or communication failure
  interrupts confirmation submission before event creation, Lucky Mastodon
  MUST preserve every submitted setting and present a retry path.
- **FR-012**: A recoverable organizer-instance or communication failure during
  confirmation MUST NOT be presented as invalid authorization. Reauthorization
  MAY be required only when the authorization has expired or is definitively
  invalid. While the creation link remains valid, every confirmation value MUST
  be restored after required reauthorization.
- **FR-013**: A retry after event creation committed but its response was lost
  MUST return the existing event and public URL without creating another event.
- **FR-014**: Creation-link validity MUST be hoster-configurable through
  deployment configuration and MUST default to 48 hours.
- **FR-015**: Each creation link's validity period MUST begin when the Bot-host
  instance first accepts the creation-link post. Bot-host unavailability before
  acceptance MUST NOT consume that period.
- **FR-016**: An expired creation link MUST remain unusable and MUST direct the
  organizer to publish a new mention. Organizer-instance unavailability after
  Bot-host acceptance MUST NOT extend the delivered link's validity.
- **FR-017**: When a recoverable organizer-instance or communication failure
  prevents candidate freezing, the event MUST show a localized freeze-delayed
  state and the recovery-window expiry time in the event's selected display
  timezone, without exposing partial candidates or a winner.
- **FR-018**: The freeze recovery window MUST be hoster-configurable through
  deployment configuration and MUST default to 24 hours. The value in effect
  when the first freeze attempt is blocked MUST determine that event's recovery
  boundary.
- **FR-019**: Recovery within the freeze recovery window MUST resume the event
  automatically and produce no more than one complete frozen candidate
  snapshot and one result.
- **FR-020**: If the organizer instance remains unavailable or unreachable
  when the configured freeze recovery window expires, the event MUST enter
  freeze failure and MUST produce no winner.
- **FR-021**: An event that reaches freeze failure because the recovery window
  expired MUST NOT be reopened automatically by later instance recovery.
- **FR-022**: The public timeline for a delayed freeze MUST distinguish the
  configured deadline, recovery-window expiry, and actual freeze start and
  completion times.
- **FR-023**: Definitive authorization, permission, request-validation,
  missing-resource, identity, safety, blocked-origin, and compatibility
  failures MUST stop with the applicable existing outcome instead of remaining
  in a temporary-unavailability state.
- **FR-024**: A failure associated with one organizer instance or event MUST NOT
  change the user-visible progress of unrelated healthy origins or events.
- **FR-025**: When the Bot host and organizer share one instance, each affected
  stage MUST retain the same user-visible temporary or permanent failure
  semantics defined for separate instances.
- **FR-026**: Acceptance by the Bot-host instance MUST define successful Bot
  publication for this feature. Subsequent federation delivery MUST NOT cause
  another Lucky Mastodon publication.
- **FR-027**: If the Bot-host instance permanently rejects the first response
  for a received mention and no event page or alternate organizer channel
  exists, Lucky Mastodon MUST stop the publication, record an operator-visible
  permanent failure, and MUST NOT claim or guarantee that the organizer was
  notified.
- **FR-028**: If permanent Bot-host rejection affects an existing event, its
  public page MUST expose the applicable failure state and MUST NOT claim that
  the rejected Bot post was published.

### Privacy, Federation, and Localization Requirements

- **PFL-001**: Temporary and permanent failure messages MUST use localized,
  stable user-facing outcomes and MUST NOT expose credentials, authorization
  codes, internal work state, raw provider errors, or unnecessary instance
  diagnostics.
- **PFL-002**: Creation and renewal links MUST retain their existing
  organizer-only delivery and binding rules throughout delayed publication and
  recovery.
- **PFL-003**: Public and unlisted event, result, and failure posts MUST retain
  the target post's existing visibility semantics after an interruption.
- **PFL-004**: Organizer-instance recovery MUST continue through the same
  authoritative instance. Lucky Mastodon MUST NOT substitute another
  federated representation to obtain privileged event data.
- **PFL-005**: Federation from an accepted Bot-host publication to remote
  recipient instances is outside this feature and MUST NOT be represented as a
  second Lucky Mastodon delivery guarantee.
- **PFL-006**: All new temporary-unavailability, freeze-delayed,
  recovery-guidance, and freeze-failure text MUST resolve through the predefined
  `zh-CN` localization resources.
- **PFL-007**: Lucky Mastodon MUST NOT attempt to bypass a permanent Bot-host
  authorization, permission, or validation rejection by publishing a fallback
  post through the same rejected boundary.
- **PFL-008**: The public freeze-delayed state MUST NOT expose the organizer
  instance, raw connection failures, provider responses, or internal recovery
  details.
- **PFL-009**: Preserved confirmation values MUST remain bound to the same
  creation link, organizer, and interactive journey and MUST NOT be exposed on
  public pages or to another organizer.

### Reliability and Recovery Requirements

- **RR-001**: Interruption recovery MUST NOT create duplicate creation links,
  events, Bot posts, candidate snapshots, results, or winners.
- **RR-002**: Worker-owned mention processing, scheduled event work, and Bot
  publication MUST resume without organizer action after the required instance
  recovers.
- **RR-003**: Interactive authorization and confirmation MAY require the
  organizer to retry the interrupted action, but MUST preserve all context that
  remains valid and MUST clearly distinguish retry from starting a new mention.
  Required reauthorization MUST restore every confirmation value while the
  creation link remains valid.
- **RR-004**: Recoverable instance and communication failures MUST remain
  distinguishable from definitive authorization, permission, validation,
  resource, safety, and compatibility failures in every affected user journey.
- **RR-005**: Instance rate limiting MUST use temporary-unavailability behavior.
  Worker-owned actions MUST resume automatically, while interactive actions
  MUST preserve valid context and present a retry path.
- **RR-006**: No partial candidate snapshot may become public or be used to
  determine a winner.
- **RR-007**: Once candidates or a result are frozen, later instance
  interruptions and publication recovery MUST NOT modify them.
- **RR-008**: The same target post and received mention MUST remain the
  organizer's recovery anchor until setup succeeds, the creation link expires,
  or a permanent stopping condition is reached.
- **RR-009**: A permanent first-response publication failure with no
  user-accessible event page MUST remain distinguishable from recoverable
  delayed delivery and MUST NOT be represented as an organizer-notified
  outcome.

### Verification and Maintainability Requirements

- **VM-001**: Automated system verification MUST cover Bot-host interruption
  before mention response and before each existing Bot publication category,
  followed by recovery and exactly-once user-visible outcomes.
- **VM-002**: Automated system verification MUST cover organizer-instance
  interruption before setup, when authorization begins, when authorization
  returns, during confirmation submission, before freezing, and during
  freezing. Submit-time interruption that expires authorization MUST verify
  restoration of every confirmation value after reauthorization.
- **VM-003**: Verification MUST cover organizer recovery both within and after
  the default 24-hour freeze recovery window and one non-default configured
  window, including public timeline behavior and the absence of partial
  candidates or duplicate results. It MUST verify the localized recovery
  deadline in the event's selected display timezone and the absence of raw
  failure details.
- **VM-004**: Verification MUST cover definitive invalid authorization,
  insufficient permission, invalid request, missing target, identity mismatch,
  unsafe destination, blocked origin, and incompatible-instance outcomes as
  non-recoverable user journeys.
- **VM-005**: Verification MUST cover instance rate limiting during one
  Worker-owned Bot publication, one Worker-owned organizer-instance operation,
  and interactive confirmation, proving the corresponding automatic or
  organizer-driven recovery behavior.
- **VM-006**: Verification MUST run equivalent same-origin and different-origin
  organizer scenarios and confirm that unrelated origins remain unaffected.
- **VM-007**: Automated configuration verification MUST prove the 48-hour
  default creation-link validity, the 24-hour default freeze recovery window,
  and one non-default hoster-configured value for each setting.
- **VM-008**: The relevant product, testing, operations, localization, and
  component guidance MUST be updated with the new availability behavior,
  creation-link configuration, and verification procedures.
- **VM-009**: Verification MUST cover permanent Bot-host rejection both before
  an event page exists and after an event exists, proving the respective
  operator-visible-only and public-page failure outcomes.

### Key Entities

- **Bot-Host Instance**: The Mastodon instance that supplies received Bot
  notifications and accepts all Lucky Mastodon posts.
- **Organizer Instance**: The authoritative Mastodon instance that verifies the
  organizer and target and supplies the event's candidate and exclusion data.
- **Received Mention**: The start of this feature's guarantee and the stable
  trigger for one supported or unsupported handling outcome.
- **Creation Link**: Organizer-only setup capability with an expiry fixed at
  Bot-host acceptance from a hoster-configurable validity period that defaults
  to 48 hours.
- **Interactive Authorization**: Organizer-driven verification journey that
  may need to be restarted after an interruption but cannot be completed
  automatically without the organizer.
- **Freeze Recovery Window**: Hoster-configurable interval, defaulting to 24
  hours, during which a freeze-delayed event may resume automatically after
  organizer-instance communication recovers.
- **Pending Bot Post**: A required creation, unsupported, event, renewal,
  failure, or result message awaiting acceptance by the Bot-host instance.
- **Frozen Result**: Immutable candidate and winner outcome that publication
  delay cannot redraw or modify.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In controlled recoverable-outage scenarios, 100% of retained
  mentions already received by the Worker produce exactly one appropriate Bot
  response within five minutes after Bot-host service restoration.
- **SC-002**: In controlled recoverable-outage scenarios, 100% of pending
  creation, unsupported, event, renewal, failure, and result posts are accepted
  no more than once within five minutes after Bot-host service restoration.
- **SC-003**: In every tested organizer-instance interruption during
  authorization or confirmation, Lucky Mastodon creates zero partial events,
  preserves 100% of submitted confirmation values, and provides a path to
  continue from the same still-valid creation link. When reauthorization is
  required, 100% of those values are restored afterward.
- **SC-004**: In every tested organizer-instance recovery within the configured
  freeze recovery window, the event resumes within five minutes, produces
  exactly one complete candidate snapshot, and determines exactly one result.
- **SC-005**: In every tested organizer-instance failure that reaches the
  configured freeze recovery boundary, the event produces zero winners,
  exposes zero partial candidates, and reaches the explicit freeze-failure
  outcome.
- **SC-006**: Across all interruption and recovery tests, there are zero
  duplicate events, Bot posts, candidate snapshots, results, or winner changes.
- **SC-007**: With default configuration, a newly issued creation link remains
  valid before 48 hours from Bot-host acceptance and is rejected at or after 48
  hours; a tested non-default hoster value changes the validity of newly
  accepted links accordingly.
- **SC-008**: In every tested permanent authorization, permission, validation,
  missing-resource, identity, safety, blocked-origin, and compatibility
  failure, the journey leaves temporary-unavailability state and records its
  applicable explicit outcome without claiming notification that did not
  occur.
- **SC-009**: With default configuration, a freeze-delayed event may recover
  before 24 hours and fails at or after the 24-hour boundary; a tested
  non-default hoster value changes that boundary for newly delayed events
  accordingly.
- **SC-010**: In every tested rate-limit scenario, Worker-owned work reaches its
  expected outcome after the restriction clears without organizer action, and
  interactive confirmation preserves 100% of submitted values while presenting
  a retry path.
- **SC-011**: In every tested permanent first-response rejection, Lucky
  Mastodon reports zero successful organizer notifications, attempts zero
  fallback publications through the rejected boundary, and records one
  operator-visible permanent failure.
- **SC-012**: Every tested freeze-delayed public timeline shows the exact
  recovery-window expiry in the event's selected display timezone and exposes
  zero organizer-instance identifiers or raw failure details.

## Assumptions

- The feature covers public and unlisted favorite-only giveaways and the
  existing private/direct unsupported feedback; it does not introduce private
  events or additional eligibility rules.
- A recoverable outage means the required instance later returns with the
  notification or event data needed to continue. Data the instance never
  created or permanently discarded cannot be reconstructed.
- The five-minute recovery targets are measured in controlled validation after
  the affected instance is fully available and are subject to the product's
  existing publication safety limits.
- The configured freeze recovery window begins at the first freeze attempt that
  cannot proceed because of a recoverable organizer-instance or communication
  failure. The default is 24 hours.
- Candidate eligibility continues to follow the existing observation-based
  freeze rule. A delayed freeze reports its actual start and completion times;
  the feature does not reconstruct interaction state as it existed exactly at
  the deadline.
- The creation-link validity setting applies when the Bot-host instance accepts
  the creation-link post. Changing the hoster configuration affects only links
  accepted afterward.
- Creation-link expiry remains authoritative. If it expires during an
  organizer-instance outage after delivery, the organizer must publish a new
  mention.
- Authorization attempts and pending authorization may expire sooner than the
  creation link for security. A still-valid creation link permits the organizer
  to authorize again and recover every confirmation value.
- A restored value that no longer passes validation remains visible and
  receives the normal field-level error; Lucky Mastodon does not silently
  replace it.
- Lucky Mastodon's own web availability, Worker or database failures, public
  randomness failures, model-service failures, and downstream federation
  delivery are outside this feature.
- The implementation plan will define the environment-variable names,
  validation, recovery mechanism, and operational diagnostics for both
  configurable durations without changing the user-visible rules in this
  specification.
