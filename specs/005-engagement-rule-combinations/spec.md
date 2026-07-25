# Feature Specification: Engagement Rule Combinations

**Feature Branch**: Not created (no branch hook configured)

**Created**: 2026-07-25

**Status**: Complete — implemented and staging-validated

**Input**: User description: "Support additional rules: boost, reply, and
arbitrary OR combinations of favorite, boost, and reply."

## Clarifications

### Session 2026-07-25

- The implemented atomic eligibility rules are favorite, boost, and reply.
- An organizer may select any non-empty subset of the three rules.
- Multiple selected rules use inclusive OR: satisfying any selected rule is
  sufficient.
- Boost means boosting the target post.
- Reply means posting a direct reply to the target post.
- A submission with no selected rule is invalid.
- Q: Which event-associated accounts must be excluded from candidacy? → A:
  The bound Bot account and the organizer are always excluded from new events.
- Q: Which direct-reply visibilities qualify an account? → A: Only public and
  unlisted direct replies qualify.
- Q: What happens when a selected rule is definitively unsupported or lacks
  required permission at confirmation? → A: Reject confirmation, preserve the
  form for correction, and create no event.
- Q: How should the product handle the supported reply source's bounded
  4,096-descendant observation window? → A: Lower the final candidate limit
  for every event to 4,095 so every supported rule set has one complete,
  uniform limit.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Select Participation Rules (Priority: P1)

An organizer creating a public giveaway can choose favorite, boost, reply, or
any combination of those participation methods. The form explains that
multiple selections use OR, starts with no rule selected, and requires at
least one selection before confirmation.

**Why this priority**: The organizer must be able to express the intended
participation paths accurately before the event is published; an unclear or
incorrect rule set would make every later candidate and result untrustworthy.

**Independent Test**: Open the creation form, select and submit each of the
seven valid rule sets, then attempt submissions with no rule and with an
unknown rule. Verify that every valid set is preserved exactly and every
invalid set is rejected without creating an event.

**Acceptance Scenarios**:

1. **Given** an organizer opens a valid creation form, **When** the form first
   appears, **Then** favorite, boost, and reply are available, none is
   preselected, and the form states that satisfying any selected rule is
   sufficient.
2. **Given** the organizer selects one or more available rules, **When** they
   confirm otherwise valid settings, **Then** the event is created with
   exactly those selected rules.
3. **Given** the organizer selects all three rules, **When** they confirm the
   event, **Then** a participant may qualify by favorite, boost, or direct
   reply without having to perform the other two interactions.
4. **Given** no rule is selected, **When** the organizer attempts
   confirmation, **Then** the event is not created and corrective localized
   feedback identifies the missing selection.
5. **Given** a submission contains an unknown, unavailable, or malformed rule
   identifier, **When** confirmation is validated, **Then** the event is not
   created and the unsupported value is not stored.
6. **Given** the organizer requests model assistance, **When** assistance
   proposes other supported form values, **Then** the rule selection remains
   solely under organizer control.
7. **Given** a selected rule is definitively unsupported or lacks required
   permission for this event connection, **When** confirmation is validated,
   **Then** no event is created, the organizer's form values are preserved,
   and localized feedback lets them correct the rule selection.

#### Supported Rule Sets

| Rule set | Favorite selected | Boost selected | Reply selected | A participant qualifies by |
| --- | --- | --- | --- | --- |
| Favorite | Yes | No | No | Favorite |
| Boost | No | Yes | No | Boost |
| Reply | No | No | Yes | Direct reply |
| Favorite or boost | Yes | Yes | No | Favorite or boost |
| Favorite or reply | Yes | No | Yes | Favorite or direct reply |
| Boost or reply | No | Yes | Yes | Boost or direct reply |
| Favorite, boost, or reply | Yes | Yes | Yes | Any of the three |

---

### User Story 2 - Form One Candidate Set From Multiple Interactions (Priority: P1)

After the deadline, the giveaway forms one candidate set from accounts that
satisfy at least one selected rule. An account receives one candidacy even
when it performs several qualifying interactions or repeats the same kind of
interaction.

**Why this priority**: OR combinations provide value only when candidate
collection is complete, deduplicated, and fair across all selected
participation paths.

**Independent Test**: For each supported rule set, prepare accounts that
satisfy each selected rule, multiple selected rules, only unselected rules,
and no rules. Include duplicate replies, blocked accounts, and identities
observed through more than one interaction source. Freeze the event and verify
the exact candidate set and one-candidacy limit.

**Acceptance Scenarios**:

1. **Given** favorite, boost, and reply are selected and three different
   accounts each perform one different selected interaction, **When** the
   candidate list freezes, **Then** all three accounts are candidates.
2. **Given** an account both favorites and boosts the target post and posts
   two qualifying direct replies, **When** the candidate list freezes,
   **Then** that account appears exactly once.
3. **Given** only reply is selected and an account only favorites or boosts
   the target post, **When** the candidate list freezes, **Then** that account
   is not a candidate.
4. **Given** reply is selected, **When** an account posts a public or unlisted
   direct reply to the target post that remains observable during collection,
   **Then** the account qualifies unless a fixed exclusion applies.
5. **Given** reply is selected, **When** an account replies only to another
   reply, or posts a private or `direct`-visibility reply, **Then** that
   interaction does not qualify the account.
6. **Given** an account qualifies through one or more selected rules but is
   blocked by the organizer during collection, or is the organizer or bound
   Bot account, **When** exclusions are applied, **Then** the account is
   absent from the frozen candidate list.
7. **Given** reply is selected and the bound Bot posts the public or unlisted
   event notification as a direct reply to the target post, **When** candidates
   are collected, **Then** that automatic reply does not make the Bot a
   candidate.
8. **Given** collection of any selected interaction source cannot complete,
   **When** the event attempts to freeze, **Then** no partial candidate list
   is frozen and no draw uses incomplete data.
9. **Given** the deduplicated candidate set exceeds the 4,095-account event
   limit,
   **When** collection completes, **Then** the event follows the existing
   candidate-limit failure behavior and produces no draw.

---

### User Story 3 - Understand the Published Rule and Result (Priority: P2)

Organizers, participants, and public verifiers can see the exact selected rule
set before participating and after the candidate snapshot is frozen. The
published information makes the OR relationship clear without exposing reply
content or claiming that the public can independently prove collection
completeness.

**Why this priority**: Participants need to know how to qualify, and public
verification depends on the frozen candidate list being interpreted under the
same published rules used by the event.

**Independent Test**: Create events with each valid rule set and inspect the
event notification and public details before and after freezing. Verify that
the selected rules and OR meaning remain consistent, unselected rules are not
presented as requirements, reply contents are absent, and the existing draw
material remains complete.

**Acceptance Scenarios**:

1. **Given** an event is created with more than one selected rule, **When** its
   event summary or active public details are viewed, **Then** all and only the
   selected rules are shown and the text states that any one is sufficient.
2. **Given** an event is active, **When** its public details are viewed,
   **Then** the selected rules are visible but live candidate identities and
   counts remain hidden.
3. **Given** an event has frozen, **When** its public details are viewed,
   **Then** the same rule set appears with the complete frozen candidate list
   and existing reproducibility material.
4. **Given** a candidate qualified by reply, **When** the frozen event is
   viewed, **Then** the candidate identity may appear under the existing
   public-event contract but the reply body and interaction-specific evidence
   are not published.
5. **Given** a participant satisfies multiple selected rules, **When** the
   frozen list and result are viewed, **Then** the participant is shown once
   and receives no extra weight.

---

### User Story 4 - Preserve Existing Events and Recovery Guarantees (Priority: P3)

Existing favorite-only events continue unchanged, while new rule combinations
use the same origin-neutral lifecycle, interruption handling, exclusions,
freezing, and no-redraw guarantees as other supported public events.

**Why this priority**: Adding participation paths must not invalidate active
events, change completed results, or weaken the reliability already promised
across Mastodon instances.

**Independent Test**: Load pre-feature favorite-only events in active, frozen,
completed, and failed states; exercise a new all-three-rules event across both
supported organizer-origin paths and temporary collection interruptions.
Verify unchanged historical interpretation, coherent recovery, and one final
outcome.

**Acceptance Scenarios**:

1. **Given** a favorite-only event created before this feature, **When** it is
   viewed, frozen, recovered, or completed afterward, **Then** it retains
   favorite-only meaning and historical exclusions; unfinished collection
   uses the new global 4,095-candidate limit, while an already frozen snapshot
   or result remains unchanged.
2. **Given** a new event selects rules on an organizer instance different
   from the Bot-host instance, **When** it reaches collection, **Then** the
   same rule meaning and candidate behavior apply as for a configured-origin
   organizer.
3. **Given** collection is interrupted after one selected interaction source
   has been observed, **When** recovery occurs within the existing recovery
   policy, **Then** the event completes one coherent snapshot without exposing
   or drawing from the partial observation.
4. **Given** an event has frozen, **When** a participant later adds or removes
   a favorite, boost, or reply, **Then** the frozen candidate set and winner
   result do not change.
5. **Given** result publication is retried, **When** the event used any rule
   combination, **Then** it publishes the same candidate snapshot and result
   without a redraw or duplicate candidacy.

### Edge Cases

- The same account qualifies through all three selected rules, creates
  multiple direct replies, or appears through different connection-scoped
  representations; it still receives one candidacy.
- A favorite is removed, a boost is undone, or a qualifying reply is deleted
  before it is observed during the collection pass, leaving the account with
  no other selected interaction.
- A direct reply changes visibility or becomes unavailable before collection.
- An account replies to a qualifying direct reply but never replies directly
  to the target post.
- A private or `direct`-visibility reply is visible to an authorized organizer
  but is not eligible for a public event.
- The organizer or bound Bot account satisfies one or more selected rules,
  including the Bot's automatic event-notification reply.
- An interaction is added or removed while paginated collection is underway.
  The existing one-pass guarantee applies: interaction state must not be
  reconstructed from timestamps, and changes during the pass have no
  guaranteed inclusion or exclusion outcome.
- One selected interaction source succeeds while another is temporarily or
  permanently unavailable.
- The union contains exactly 4,095 distinct eligible accounts, exceeds 4,095
  only before deduplication or exclusions, or exceeds 4,095 afterward.
- A reply source reaches its 4,096-descendant observation boundary even though
  visibility, relationship, duplication, or exclusions might reduce the final
  eligible set below 4,096.
- A submitted selection repeats a known rule, contains all known rules plus an
  unknown value, or changes order between submission and display.
- A selected rule is known to be unsupported or permanently unauthorized at
  confirmation, compared with a temporary capability check failure or an
  incompatibility discovered only after event creation.
- A completed favorite-only event is read after the additional rules become
  available.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The creation form MUST expose favorite, boost, and reply as
  independently selectable eligibility rules and MUST start with none
  selected.
- **FR-002**: The system MUST accept exactly the seven non-empty subsets of
  favorite, boost, and reply as supported rule sets.
- **FR-003**: The system MUST reject missing, empty, unknown, unavailable,
  duplicated, or malformed rule selections before creating or changing an
  event.
- **FR-021**: When a selected rule is definitively unsupported or lacks
  required permission at confirmation, the system MUST create no event,
  preserve the organizer's valid form values, and provide localized corrective
  feedback; a temporary capability-check failure MUST follow the existing
  recoverable interactive behavior instead of being classified as
  unsupported.
- **FR-004**: When multiple rules are selected, the system MUST apply
  inclusive OR semantics so that satisfying any selected rule is sufficient
  for eligibility.
- **FR-005**: Favorite and boost eligibility MUST apply only to interactions
  with the target post; reply eligibility MUST apply only to public or
  unlisted direct replies to the target post.
- **FR-006**: Replies to descendants, private replies, `direct`-visibility
  replies, and interactions with other posts MUST NOT satisfy the reply rule.
- **FR-007**: The system MUST grant each eligible account no more than one
  candidacy regardless of how many selected rules or repeated interactions
  that account satisfies.
- **FR-008**: An interaction type that is not selected for an event MUST NOT
  make an account eligible for that event.
- **FR-009**: After the deadline, the system MUST use the existing one-pass
  collection model to form the union of accounts observed through every
  selected rule and MUST NOT reconstruct eligibility from interaction
  timestamps.
- **FR-010**: For every event created under this feature, existing blocked-
  account exclusions MUST apply to the deduplicated union, and the organizer
  and bound Bot account MUST always be excluded, without revealing private
  exclusion data or introducing rule-specific exceptions.
- **FR-011**: A 4,095-candidate limit MUST apply uniformly to the final
  deduplicated, excluded candidate set; exceeding it MUST prevent a draw.
- **FR-012**: Candidate freezing MUST require complete collection for every
  selected rule and MUST NOT freeze or draw from a partial union.
- **FR-013**: Active event details MUST show all and only the selected rules
  and their OR meaning while continuing to hide live candidate counts and
  identities.
- **FR-014**: Frozen and completed event details MUST preserve the exact
  selected rule set alongside the existing frozen candidate and
  reproducibility material.
- **FR-015**: User-visible event summaries and rule descriptions MUST clearly
  distinguish favorite, boost, and direct reply and MUST NOT imply that all
  selected interactions are required.
- **FR-016**: Public event details MUST NOT publish reply bodies or
  per-candidate interaction evidence as part of eligibility or draw
  verification.
- **FR-017**: Model assistance MUST NOT select, add, remove, or reinterpret
  eligibility rules.
- **FR-018**: The selected rule set MUST become immutable when the event is
  created under the existing no-editing scope.
- **FR-019**: Existing favorite-only events MUST remain valid and retain their
  original rule meaning throughout every lifecycle state.
- **FR-020**: Winner count, fixed exclusions, candidate ordering, randomness,
  drawing, and result publication MUST behave identically regardless of which
  supported rule set produced the candidate set.

### Privacy, Federation, and Localization Requirements *(mandatory where applicable)*

- **PFL-001**: Event credentials, private exclusion data, creation-link
  secrets, and raw interaction-collection data MUST NOT be exposed through
  public details, Bot messages, or diagnostics.
- **PFL-002**: Rule validation and candidate eligibility MUST be
  origin-neutral: the same selected rule set MUST have the same meaning for
  configured-origin and other-origin organizers and for local and remote
  participant accounts.
- **PFL-003**: Only public or unlisted direct replies may satisfy reply
  eligibility; private or `direct`-visibility reply content MUST NOT be used
  to place an account on a publicly disclosed candidate list.
- **PFL-004**: Reply bodies and interaction-specific evidence MUST NOT be
  persisted or republished merely to prove candidate eligibility; the public
  candidate list remains the draw input and collection completeness remains a
  stated trust boundary.
- **PFL-005**: Every rule label, explanation, validation message, event
  summary, status, and Bot message introduced or changed by this feature MUST
  resolve through the predefined `zh-CN` localization resources.
- **PFL-006**: The permissions requested for an event MUST remain limited to
  identity verification, target access, selected-interaction collection, fixed
  exclusions, and existing event publication needs; authorization material
  remains event-scoped.

### Reliability and Recovery Requirements *(mandatory where applicable)*

- **RR-001**: Duplicate notifications, collection pages, retries, or repeated
  interactions MUST NOT create duplicate candidates, events, snapshots,
  draws, or result publications.
- **RR-002**: A temporary interruption affecting any selected interaction
  source MUST use the existing per-connection recovery behavior and MUST NOT
  expose or commit a partial candidate snapshot.
- **RR-003**: A permanent inability to collect any selected interaction
  source first discovered after event creation MUST stop freezing with the
  existing visible failure behavior and MUST NOT fabricate candidates or a
  winner from the remaining sources.
- **RR-004**: Once frozen, a candidate snapshot MUST remain unchanged by later
  favorites, unfavorites, boosts, unboosts, replies, reply deletion, account
  changes, retries, or publication failures.
- **RR-005**: Retrying or resuming collection MUST preserve the selected rule
  set and produce at most one coherent final snapshot and one result.

### Verification and Maintainability Requirements *(mandatory)*

- **VM-001**: Automated rule-validation tests MUST cover all seven supported
  rule sets, empty and malformed selections, unknown values, repeated values,
  OR evaluation, and one-candidacy deduplication at the lowest behavior-owning
  layer.
- **VM-002**: Automated collection tests MUST cover favorite, boost, and
  direct-reply discovery; pagination; public and unlisted reply visibility;
  descendant and private-reply rejection; union and identity deduplication;
  blocked-account, organizer, and bound-Bot exclusions; the automatic Bot
  event-notification reply; the candidate limit; source failure; retry; and
  immutable freezing.
- **VM-003**: Creation-flow tests MUST verify no default selection,
  keyboard-operable multi-selection, accessible labels and OR explanation,
  localized validation, exact persisted selection, definitive unsupported and
  missing-permission rejection, temporary capability-check recovery, preserved
  form values, and the prohibition on model-selected eligibility.
- **VM-004**: Isolated full-lifecycle verification MUST exercise each atomic
  rule and at least one all-three-rules event, include both supported organizer
  origin relationships, and contact no live Mastodon service, developer
  database, developer environment file, or persistent deployment volume.
- **VM-005**: Compatibility verification MUST cover pre-feature
  favorite-only events in active, frozen, completed, and failed states.
- **VM-006**: Implementation MUST update the authoritative product
  requirements and feature specification, technical design, testing guidance,
  localization catalogs, affected component guidance, and the README roadmap
  only when the full user-visible behavior and required verification are
  complete.

### Key Entities *(include if feature involves data)*

- **Eligibility Rule**: One implemented interaction predicate—favorite, boost,
  or direct reply—that can qualify an account for candidacy.
- **Eligibility Rule Set**: A non-empty subset of the three eligibility rules,
  interpreted as inclusive OR and fixed when the event is created.
- **Interaction Observation**: Evidence available during the one collection
  pass that an account currently satisfies one selected rule; it contributes
  identity to candidate formation but does not grant extra weight.
- **Candidate Identity**: The canonical or stable connection-scoped account
  identity used to merge observations from multiple selected rules into one
  candidacy.
- **Candidate Snapshot**: The immutable, deduplicated, excluded, and ordered
  candidate list frozen only after every selected interaction source has been
  collected successfully.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Organizers can create an event with each of the seven valid rule
  sets in one confirmation flow.
- **SC-002**: In 100% of rule-validation tests, all seven non-empty subsets are
  accepted exactly, while empty, unknown, unavailable, duplicated, and
  malformed selections create no event.
- **SC-003**: Across the complete interaction matrix for every rule set, 100%
  of accounts satisfying at least one selected rule are included unless
  excluded, and 100% of accounts satisfying only unselected rules are absent.
- **SC-004**: In 100% of multi-interaction and repeated-interaction tests, each
  eligible account receives exactly one candidacy and no additional draw
  weight.
- **SC-005**: In 100% of selected-source interruption and permanent-failure
  tests, no partial candidate snapshot or winner is published.
- **SC-006**: Before and after freezing, 100% of tested event summaries and
  public details show all and only the selected rules and communicate OR
  semantics consistently.
- **SC-007**: Before publication, 100% of automated rule-selection and
  public-summary checks plus the controlled staging walkthrough confirm that
  performing any one selected interaction is sufficient. External organizer
  comprehension research is deferred until the product has a release audience.
- **SC-008**: In 100% of compatibility tests, pre-feature favorite-only events
  retain their rule meaning, historical exclusions, display, recovery, and
  immutable frozen/result data; unfinished events use the new global
  4,095-candidate limit.
- **SC-009**: In 100% of reply-eligibility tests, descendant, private, and
  `direct`-visibility replies produce no public-event candidacy and no reply
  body appears in public event material.

## Assumptions

- The target post is the organizer-authored post that directly mentioned the
  Bot and already anchors the event; rules apply to that post, not to the Bot's
  creation, event, or result notifications.
- A qualifying reply is a public or unlisted direct reply to the target post.
  Replies to replies, private replies, and `direct`-visibility replies are
  outside reply eligibility to avoid turning non-public participation into a
  publicly listed candidacy.
- Multiple selected rules always mean inclusive OR. AND combinations,
  thresholds, weighting, and multiple entries remain out of scope.
- The existing one-pass collection semantics remain authoritative. The system
  does not maintain interaction history or decide eligibility from precise
  favorite, boost, or reply timestamps.
- New events always exclude the organizer and bound Bot account in addition to
  existing blocked-account exclusions. Pre-feature favorite-only events retain
  their historical exclusion semantics.
- The global candidate limit changes from 5,000 to 4,095 for every unfinished
  event so reply eligibility stays below the supported bounded observation
  window. Reaching that reply-source boundary is an incomplete-source failure,
  even when later filtering might produce fewer candidates. Candidate
  ordering, randomness, winner selection, existing frozen snapshots, public
  frozen-list disclosure, and no-redraw behavior remain unchanged.
- Supported events remain public or unlisted. Private events, editing,
  cancellation, and additional locales remain deferred.
- Model assistance continues to propose only its existing allowlisted form
  values and does not infer participation rules from post content.
- Existing availability recovery applies independently to every selected
  interaction source and authoritative connection; this feature adds no new
  operator dashboard or manual recovery control.
