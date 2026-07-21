# Feature Specification: Remote Organizer Support

**Feature Branch**: `[003-remote-organizers]`

**Created**: 2026-07-21

**Status**: Draft

**Input**: User description: "support organizers from remote instances"

## Clarifications

### Session 2026-07-21

- Q: What remote-instance admission policy should this feature require? → A: Any safe, compatible public Mastodon instance is eligible by default; operators may block specific instances.
- Q: When may an HTTPS redirect to a different hostname establish the authoritative organizer instance? → A: Never; cross-origin redirects are unsupported, and every normalized HTTPS origin is a separate instance.
- Q: What should happen when an operator blocks an instance that already has active events? → A: The block prevents new setup and renewal, while confirmed events continue under their existing authorization.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Authorize a Remote Organizer (Priority: P1)

An organizer whose Mastodon account belongs to a different instance from the
Bot can mention the Bot in a public or unlisted target post, open the private
setup link, authorize on the target post author's home instance, and reach the
existing giveaway confirmation experience.

**Why this priority**: Remote identity verification is the capability that
removes the current same-instance restriction. No later event behavior is safe
unless the product can prove that the authorized remote account authored the
target post.

**Independent Test**: Can be tested with a Bot instance and one distinct
compatible organizer instance by publishing a supported mention, opening the
resulting setup link, authorizing as the author, and verifying that the
confirmation form is shown without requiring the organizer to enter an
instance domain or target-post URL.

**Acceptance Scenarios**:

1. **Given** the author of a public or unlisted post belongs to a compatible
   remote Mastodon instance and directly mentions the Bot, **When** the mention
   is processed, **Then** the Bot sends that author one direct setup reply with
   a creation link bound to the remote author, home instance, and target post.
2. **Given** the remote author opens a valid creation link, **When**
   authorization starts, **Then** the organizer is sent to the authoritative
   home instance identified from the target post rather than being asked to
   supply or choose an instance.
3. **Given** the target-post author grants the required event-scoped access on
   the authoritative home instance, **When** the authorization result is
   verified, **Then** the organizer reaches the same manual and optional
   assisted confirmation experience available to a same-instance organizer.
4. **Given** a different account, a same-named account from another instance,
   or an authorization result bound to another creation attempt, **When** that
   user returns from authorization, **Then** access is refused, no event or
   event credential is stored, and localized recovery guidance is shown.
5. **Given** the target post or its author cannot be confirmed by its
   authoritative home instance, **When** the setup attempt is checked, **Then**
   the system does not fall back to the Bot instance's copy or accept
   browser-supplied identity claims.

---

### User Story 2 - Run a Remote Organizer's Giveaway (Priority: P2)

A verified remote organizer can confirm the existing public or unlisted,
favorite-only giveaway. The event then collects favorites and the organizer's
block exclusions from the authoritative home instance, freezes candidates,
draws once, and publishes the same transparent result as a same-instance event.

**Why this priority**: Authorization has value only if the event can complete
correctly across the instance boundary without weakening candidate integrity,
privacy, or reproducibility.

**Independent Test**: Can be tested by confirming a remote organizer's event,
adding eligible favorites and an organizer-blocked account, advancing past the
deadline, and verifying the frozen candidates, result, and Bot publications.

**Acceptance Scenarios**:

1. **Given** a verified remote organizer has a valid creation link, **When**
   they confirm valid settings, **Then** exactly one event is created for the
   authoritative target post and the Bot publishes the existing
   visibility-matched event notification.
2. **Given** a remote organizer's event reaches its deadline, **When**
   favorites and block exclusions are collected, **Then** both are obtained
   under that event's authorization from the authoritative home instance and
   the existing eligibility and exclusion rules are applied.
3. **Given** a remote event has a frozen candidate list, **When** its result is
   determined and published, **Then** the public timeline exposes the same
   candidates, winners, reproducibility material, and publication state as an
   equivalent same-instance event.
4. **Given** duplicate or differently represented federated notifications for
   the same authoritative target post, **When** they are processed or confirmed
   concurrently, **Then** they produce no more than one creation path and one
   event.

---

### User Story 3 - Renew Remote Event Authorization (Priority: P3)

A remote organizer receives the existing event-bound warning when a longer
event's authorization becomes invalid and can renew access on the same
authoritative home instance before freezing.

**Why this priority**: Remote credentials are more exposed to independent
instance policy and availability changes. Renewal preserves a valid event
without turning event-scoped access into permanent account access.

**Independent Test**: Can be tested by invalidating a remote event credential,
running the scheduled health check, completing the one-time renewal flow on the
original home instance, and then freezing the event successfully.

**Acceptance Scenarios**:

1. **Given** a remote event has at least 24 hours remaining and its scheduled
   authorization check finds invalid access, **When** the warning is published,
   **Then** the organizer receives one localized direct notification containing
   an event-bound, one-time renewal link.
2. **Given** the organizer opens a valid renewal link, **When** the original
   target-post author authorizes on the event's authoritative home instance,
   **Then** the event's credential is replaced without changing the event,
   target post, organizer identity, deadline, or candidate state.
3. **Given** renewal is attempted from another instance or account, **When**
   the result returns, **Then** the existing credential is not replaced and the
   event remains subject to normal freeze-time authorization validation.
4. **Given** remote authorization is invalid when freezing begins, **When** it
   cannot be validated or renewed, **Then** the event enters the existing
   visible freeze-failure path and produces no winner.

---

### User Story 4 - Understand Unsupported Remote Instances (Priority: P4)

An organizer on an unsafe, unreachable, or incompatible remote instance gets a
clear localized explanation and a safe stopping point instead of a broken
redirect, partial event, or misleading success state.

**Why this priority**: Federation is an external compatibility boundary. Clear
failure behavior prevents partial records and makes the supported scope honest
without promising universal compatibility.

**Independent Test**: Can be tested with unreachable, unsafe-destination,
incompatible, denied-access, and malformed-authorization scenarios and by
verifying that each stops before event creation without exposing secrets.

**Acceptance Scenarios**:

1. **Given** the authoritative home instance is unreachable or lacks a required
   capability, **When** setup or renewal is attempted, **Then** the organizer
   sees localized instance-specific recovery guidance and no event is created
   or falsely renewed.
2. **Given** target-post metadata resolves to an unsafe network destination or
   fails identity consistency checks, **When** it is evaluated, **Then** no
   organizer credential is requested and no privileged request is sent to that
   destination.
3. **Given** a compatible remote instance temporarily fails after event
   creation, **When** event work is attempted, **Then** bounded recovery follows
   the existing event failure rules without changing the frozen list or
   redrawing a determined result.

### Edge Cases

- Two accounts with the same username on different instances are distinct
  organizers and cannot authorize each other's creation links or events.
- Numeric account and post identifiers are scoped to their issuing instance;
  equal identifiers from different instances do not establish identity or
  target-post equivalence.
- Instance origins that differ only by hostname case, a trailing dot, or the
  implicit default HTTPS port are compared consistently. Same-origin redirects
  cannot change the bound organizer, target post, or authorization destination;
  redirects to another origin are rejected.
- If the author renames, migrates, or replaces their account after the creation
  link is issued, the new identity does not silently inherit the old link. The
  organizer must start a new supported mention when authorship can no longer be
  proven for the bound identity.
- If the remote target post is deleted, becomes unsupported visibility, changes
  authoritatively in a way that invalidates the source snapshot, or becomes
  inaccessible before confirmation, no event is created.
- If a remote instance becomes unreachable after confirmation, event work
  retries only within the existing bounded policy and never substitutes data
  from another instance's federated copy.
- If an operator blocks an instance after an event is confirmed, that event may
  continue its existing authorization lifecycle and privileged requests. The
  block prevents new setup and renewal for that instance but does not bypass
  destination-safety checks or existing event failure rules.
- If remote revocation cannot be acknowledged after completion or freeze
  failure, local credential deletion is not postponed indefinitely and the
  revocation failure remains diagnosable without retaining the plaintext
  credential.
- Candidate accounts may themselves belong to any federated instance; their
  identity remains instance-scoped and duplicate representations of the same
  account receive at most one candidacy.
- A callback copied from one browser session, creation link, instance, or event
  cannot complete another authorization or renewal attempt.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST accept a direct Bot mention in a public or
  unlisted target post when the author belongs to a different compatible
  Mastodon instance from the Bot.
- **FR-002**: The system MUST bind each creation link to one authoritative
  target post, organizer identity, and organizer home instance before the link
  is delivered.
- **FR-003**: The system MUST determine the authorization destination from
  trusted federated target-post and author information; an organizer MUST NOT
  need to enter an instance hostname or target-post URL to use a valid link.
- **FR-004**: The system MUST treat any safe, compatible public Mastodon
  instance as eligible without prior operator approval, while allowing an
  operator to block specific instances. It MUST validate that a remote
  authorization destination is permitted and supports the capabilities
  required for the event before accepting its authorization result. A block
  MUST prevent new setup and renewal for that instance but MUST NOT interrupt a
  confirmed event's use of its existing event-scoped authorization.
- **FR-005**: The system MUST require event-scoped authorization on the bound
  organizer home instance before showing the confirmation form.
- **FR-006**: The system MUST verify that the authorized account is the
  authoritative author of the bound target post using identity that is scoped
  to its issuing instance; a display name, username alone, or coincident local
  identifier MUST NOT be sufficient.
- **FR-007**: The system MUST resolve the target post to its authoritative
  home-instance representation and MUST NOT treat differing local copies or
  identifiers as different events when they represent the same authoritative
  post.
- **FR-008**: The system MUST revalidate the authoritative target post's author
  and supported visibility before the first valid confirmation creates an
  event.
- **FR-009**: A verified remote organizer MUST receive the existing
  confirmation behavior, including manual entry, optional configured model
  assistance, validation, exact deadline preview, and explicit favorite-only
  eligibility selection.
- **FR-010**: The first valid remote confirmation MUST atomically create one
  event, consume the creation link, retain that event's authorization, and
  schedule the existing event work; concurrent or recovered submissions MUST
  return the same event.
- **FR-011**: Each remote event authorization MUST remain bound to one event,
  one organizer identity, and one authoritative home instance and MUST NOT be
  shared with another event or used as persistent user authorization.
- **FR-012**: Favorite collection, organizer-block exclusions, authorization
  health checks, and freeze-time authorization validation for a remote event
  MUST use the event's authoritative home instance and event-scoped access.
- **FR-013**: The system MUST apply the existing candidate limit, deduplication,
  exclusion, freezing, draw, publication, and public-timeline rules without
  weakening them for remote events.
- **FR-014**: Bot setup, event, failure, and result notifications MUST continue
  to originate from the deployment's Bot account and preserve the target
  post's supported visibility semantics across the instance boundary.
- **FR-015**: At most one creation path and one event may exist for the same
  authoritative target post, including when federation exposes multiple local
  representations or delivers duplicate notifications.
- **FR-016**: Publication limits MUST attribute a remote organizer by an
  instance-scoped identity so unrelated same-named accounts neither share nor
  evade an organizer's allowance.
- **FR-017**: When scheduled renewal applies and the bound instance is not
  operator-blocked, the system MUST send one direct, event-bound renewal link
  and accept replacement authorization only from the event's bound organizer
  on its authoritative home instance. An operator-blocked instance MUST NOT
  receive or complete renewal.
- **FR-018**: Completion, freeze failure, expired setup links, and expired
  renewal links MUST follow the existing credential revocation and deletion
  lifecycle for remote authorizations.
- **FR-019**: An unsafe, unreachable, incompatible, or identity-inconsistent
  instance MUST be rejected with a stable failure outcome before event creation;
  the system MUST NOT fall back to less authoritative federated data.
- **FR-020**: Private and direct target posts, boost or combined eligibility,
  editing, cancellation, persistent user authorization, additional locales,
  and non-Mastodon Fediverse platforms MUST remain outside this feature.

### Privacy, Federation, and Localization Requirements *(mandatory where applicable)*

- **PFL-001**: Creation-link secrets, renewal-link secrets, authorization
  results, event credentials, and privileged remote-instance responses MUST NOT
  appear in public pages, public Bot messages, client-visible state,
  operator-facing diagnostics, or logs.
- **PFL-002**: A remote event credential MUST be presented only to the
  authoritative instance that issued it and MUST NOT be sent to the Bot's
  instance, another remote instance, or the configured model service.
- **PFL-003**: Remote-instance discovery and redirects MUST reject destinations
  that are not permitted public network services. Server-side discovery,
  authorization, token, and privileged API requests MUST reject cross-origin
  redirects and preserve the bound instance and identity across every
  authorization round trip. Browser navigation through an external login page
  MUST NOT change the bound origin or the destination for privileged requests.
- **PFL-004**: The system MUST use authoritative remote-instance data for
  target-post ownership, supported visibility, favorites, and organizer block
  exclusions; a potentially stale Bot-instance copy MUST NOT override it.
- **PFL-005**: Remote support remains limited to public and unlisted target
  posts. It MUST NOT expose private-event data, organizer block data, creation
  links, or authorization material through public event surfaces.
- **PFL-006**: Optional model assistance for a remote target post MUST retain
  the existing disclosure, content minimization, attempt limit, and manual
  fallback rules; remote-instance metadata and authorization material MUST NOT
  be added to model input.
- **PFL-007**: Every new setup, compatibility, identity, renewal, and failure
  message visible to an organizer or published by the Bot MUST resolve through
  the predefined `zh-CN` localization resources.

### Reliability and Recovery Requirements *(mandatory where applicable)*

- **RR-001**: Duplicate federated delivery, alternate local representations,
  repeated callbacks, concurrent confirmation, and task retries MUST NOT create
  duplicate links, events, candidates, authorization replacements, or Bot
  publications.
- **RR-002**: A remote-instance timeout, denial, malformed response, redirect,
  or compatibility failure before confirmation MUST leave no event or durable
  event credential and MUST preserve a safe retry or restart path where one is
  possible.
- **RR-003**: A remote-instance failure after confirmation MUST use the existing
  bounded retry and visible event-failure behavior and MUST NOT obtain the
  missing data from a different instance.
- **RR-004**: Once a candidate list is frozen, later remote-instance changes or
  outages MUST NOT change it; once a result is determined, recovery or
  publication retries MUST NOT redraw it.
- **RR-005**: A renewal callback MUST replace authorization at most once and
  only after all event, organizer, instance, and callback bindings are
  revalidated.
- **RR-006**: After event completion or freeze failure, the system MUST attempt
  remote revocation and MUST delete locally retained event authorization even
  when the remote instance cannot confirm revocation.
- **RR-007**: Compatibility or security failures MUST identify a stable,
  content-free reason suitable for organizer feedback and operator diagnosis
  without exposing target-post content, block information, or credentials.

### Verification and Maintainability Requirements *(mandatory)*

- **VM-001**: Focused automated tests MUST prove instance-scoped identity
  comparison, authoritative target-post equivalence, hostname normalization,
  unsafe-destination rejection, callback binding, and same-named account
  separation.
- **VM-002**: Automated integration coverage MUST exercise successful and
  failing remote authorization, confirmation, renewal, favorites, block
  exclusions, revocation, duplicate delivery, and remote-instance outage
  behavior using distinct controlled Bot and organizer instances.
- **VM-003**: One isolated automated end-to-end scenario MUST prove the complete
  remote path from a federated mention through authorization on the organizer's
  home instance to a published, inspectable result without contacting live
  external services.
- **VM-004**: Existing same-instance automated scenarios MUST remain passing so
  remote support does not regress the local organizer path.
- **VM-005**: The compatibility policy and release evidence MUST document the
  supported Mastodon expectations and a bounded live cross-instance staging
  exercise; the feature does not claim compatibility with every server version
  or non-Mastodon Fediverse platform.
- **VM-006**: Product, feature, technical, testing, operations, localization,
  and component guidance MUST be updated wherever the implementation changes
  supported scope, authorization setup, diagnostics, configuration, or
  verification procedures.

### Key Entities *(include if feature involves data)*

- **Federated Organizer Identity**: The target-post author identified by an
  authoritative, instance-scoped identity rather than a username or local
  numeric identifier alone.
- **Remote Organizer Instance**: The organizer's authoritative Mastodon service,
  identified by one normalized HTTPS origin and including its compatibility
  status and the safety decision that permits or denies event authorization.
  Another origin is a different instance even when one redirects to the other.
- **Authoritative Target Post Reference**: The stable association between the
  target post as observed by the Bot and the representation controlled by the
  organizer's home instance; it is the uniqueness boundary for creation and the
  source of authorship and visibility verification.
- **Remote Authorization Attempt**: A short-lived setup or renewal attempt bound
  to one link, browser session, organizer, authoritative instance, target post,
  and intended purpose.
- **Remote Event Authorization**: The event-scoped credential and issuing
  instance used only for one event's verification, favorites, block exclusions,
  health checks, renewal, and revocation lifecycle.
- **Remote Compatibility Outcome**: A stable, content-free result stating
  whether an instance is usable or why setup, renewal, or event work stopped.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In the supported remote-organizer scenario, the author reaches the
  confirmation form after one authorization round trip without entering an
  instance hostname or target-post URL.
- **SC-002**: The complete controlled cross-instance acceptance scenario
  produces exactly one event, one frozen candidate snapshot, one result, and
  one published result for one remote target post.
- **SC-003**: Across tests for a wrong account, a same-named account on another
  instance, a swapped callback, and an inconsistent target-post authority,
  100% of attempts are refused and zero events or event credentials are stored.
- **SC-004**: For a completed remote event, the public timeline displays 100%
  of the frozen candidates and winners plus all reproducibility material
  required for the equivalent same-instance event.
- **SC-005**: Duplicate and alternate-representation delivery of one remote
  target post results in no more than one creation path and one event.
- **SC-006**: In every tested unsafe, unreachable, incompatible, denied, and
  malformed remote-instance case, the organizer receives a localized failure
  outcome, no partial event is created, and no secret appears in public output
  or diagnostics.
- **SC-007**: In all tested normal-completion and freeze-failure cases, zero
  usable event credentials remain locally retained after credential cleanup
  finishes, including when remote revocation cannot be confirmed.
- **SC-008**: All existing same-instance acceptance scenarios continue to pass
  unchanged after remote-organizer support is introduced.

## Assumptions

- The existing public/unlisted, favorite-only giveaway flow, optional model
  assistance, candidate rules, draw behavior, and public timeline remain the
  baseline; this feature changes organizer-instance reach, not event rules.
- A compatible remote instance is a publicly reachable Mastodon service that
  can authoritatively identify the organizer and target post and grant the
  event-scoped access required by the existing lifecycle. Universal Mastodon
  version compatibility is not assumed.
- The Bot receives enough trusted federated metadata with a supported mention
  to identify the target post author's home instance without asking the
  organizer to type an arbitrary destination.
- The organizer's home instance is authoritative for authorship, target-post
  visibility, favorites, organizer blocks, event authorization, and revocation;
  the Bot instance remains authoritative for its own outbound notifications.
- Account migration or identity replacement does not transfer an existing
  creation or renewal link. A newly authoritative identity starts from a new
  mention rather than inheriting a credential or pending event.
- Each normalized HTTPS origin is a separate instance. Cross-origin redirects
  and instance-domain migration are unsupported; an organizer on a new origin
  must start from a new supported mention. Same-origin redirects and external
  browser login pages may be used only when they do not alter the bound origin
  or the destination of privileged requests.
- Any safe, compatible public Mastodon instance is eligible without prior
  operator approval unless the operator has blocked it. How a deployment
  establishes trust with each eligible remote instance and represents operator
  blocks is a planning decision. After a supported setup link is issued, the
  organizer must not need operator intervention, and the chosen approach must
  preserve event-level authorization isolation and self-hosting without
  requiring a persistent user-level grant.
- Operator blocks are prospective admission controls: they prevent new setup
  and renewal but do not interrupt confirmed events or invalidate their
  existing event-scoped authorization. Runtime destination-safety,
  compatibility, authorization, and bounded failure checks still apply.
- One deployment still binds one Bot account and runs one Worker. Remote
  organizers do not connect or coordinate separate Lucky Mastodon deployments.
- Private events, additional eligibility rules, editing, cancellation,
  additional locales, persistent organizer accounts, non-Mastodon platforms,
  and an unbounded live compatibility matrix remain deferred.
- Automated verification uses controlled external services. Live validation is
  a separate, bounded release exercise and does not use real user content as a
  fixture.
