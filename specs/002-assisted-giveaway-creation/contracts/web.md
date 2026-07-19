# Web Contracts

## Creation Page Capability

The authorized page resolves the protected creation context and returns:

- immutable target-post, organizer, and inherited visibility presentation;
- all supported region-aware timezone choices;
- exactly one eligibility option, `favorite_only`, with no initial selection;
- AI capability state: `enabled`, `not_configured`, or
  `invalid_configuration`;
- remaining assistance attempts when the link is valid and assistance is
  enabled;
- configured assistance timeout milliseconds as non-secret capability metadata
  when assistance is enabled;
- localized disclosure and capability text without exposing server
  configuration.

Opening the page never contacts the model service or consumes an attempt.

## Assistance Action

### Input

The protected Server Action accepts only:

- the existing creation-link token through the established protected flow;
- the client request ID;
- current selected timezone identifier;
- every model-eligible draft-field revision and provenance;
- confirmation that the organizer proceeded after the localized disclosure.

It does not accept arbitrary post content from the browser. The server loads the
stored target-post snapshot so the client cannot change what is sent.

### Processing Boundary

The action, in order:

1. validates request shape, organizer session/pending grant, link state, and
   enabled model configuration;
2. verifies the selected timezone against the server-supported catalog;
3. normalizes the stored content warning and visible body and returns a
   no-source-content result without contacting the provider when both are empty;
4. atomically reserves one attempt immediately before transport;
5. sends only the two normalized source values;
6. validates structured output and resolves normalized deadline instructions
   locally from the stored publication instant and an effective timezone: the
   valid proposed timezone when it is eligible to replace an automatic/AI
   selection, otherwise the request-snapshot timezone;
7. returns allowlisted proposals and remaining-attempt state.

The model never receives the selected timezone or publication timestamp. Those
values are local context for resolving the returned normalized deadline
instruction.

### Output

```text
AssistanceActionResult =
  | { kind: full | partial | no_usable_value,
      requestId,
      proposals,
      attemptsRemaining }
  | { kind: failed,
      requestId,
      code,
      attemptsRemaining }
  | { kind: limit_reached,
      requestId,
      attemptsRemaining: 0 }
  | { kind: unavailable | no_source_content | invalid_link,
      requestId }
```

`proposals` may contain only title, local deadline, winner count, and timezone.
It contains already filtered values plus field-specific reasons for an omitted
candidate. Stable codes map to localized UI copy. Raw provider output, SDK
objects, endpoint details, and server exceptions are never serialized.

`no_source_content` is an unavailable result before reservation: it means both
permitted source values normalize to empty, so no outbound request is made and
no attempt is consumed.

### Client Merge

The form applies proposals only to matching unmodified revisions from the
active, non-timed-out request. Organizer-provenance fields are immutable to AI.
Accepted values receive a visible non-color AI marker. Any organizer edit then
changes provenance to `organizer`.

Timezone and deadline are cross-field dependent. Either proposal requires both
snapshotted revisions still to match. A proposed timezone additionally requires
neither timezone nor deadline to have organizer provenance, so it cannot
reinterpret a deadline the organizer had already entered. A deadline proposal
requires non-organizer deadline provenance, but an unchanged organizer-selected
timezone remains valid resolution context. When both proposals are eligible,
the server resolves the deadline with the proposed timezone and the client
merges or rejects the pair atomically. When the timezone proposal is absent or
ineligible, an eligible deadline is bound to the snapshotted timezone ID and
revision. Other fields may still merge independently.

The enabled page supplies the non-secret configured timeout. The client records
a monotonic deadline at action initiation and ignores a result observed at or
after it. The server independently aborts the provider call after the same
duration and returns terminal `timeout`; it never converts later provider
completion into success. A timed-out, superseded, or late response is ignored
in full.

Pending and result announcements belong only to the assistance action. Safe
form fields remain editable. Failure, empty output, timeout, and exhaustion
preserve the complete draft and leave confirmation available.

## Timezone Control

The controlled single-select Combobox:

- starts with the browser-reported supported region-aware identifier or the
  disclosed `Asia/Shanghai` fallback;
- never reruns detection after organizer interaction;
- displays `UTC±HH:MM · localized city` and recalculates the offset for a valid
  entered deadline;
- searches offset, localized city/region, localized generic name, and IANA ID;
- submits only a catalog identifier, never search text;
- supports keyboard opening, filtering, navigation, selection, escape, focus
  return, labels, descriptions, invalid state, and announced result counts.

Timezone ordering is numeric offset then localized city. Reordering after a
deadline change does not change the controlled selection.

## Confirmation Action

### Input

- optional title, maximum 200 characters;
- local deadline text;
- selected supported timezone identifier;
- winner count from 1 through 20;
- required eligibility identifier, currently only `favorite_only`;
- existing protected creation context and idempotency boundary.

No eligibility option is preselected. An absent value or any identifier not in
the server-owned implemented-rule list is rejected.

### Authoritative Validation

The server independently:

- rechecks the session, pending grant, link, target, organizer, inherited
  visibility, and existing-event state;
- resolves empty title to the single localized default;
- validates the title and integer winner count;
- validates the eligibility allowlist;
- validates timezone catalog membership;
- resolves the local deadline to exactly one instant, rejecting invalid
  calendar values, DST gaps, DST overlaps, and instants less than five minutes
  after authoritative server time.

Field failures preserve submitted values, identify fields programmatically,
announce a summary, and focus or link directly to the first issue. AI-filled
and manual values use identical confirmation rules.

### Success and Idempotency

Success creates at most one active event for the target post, consumes the
existing creation boundary, schedules exactly one visibility-appropriate Bot
publication through the existing durable flow, and returns the public event
URL. The confirmation result distinguishes:

```text
ConfirmationSuccess =
  | { kind: created, eventId, publicUrl }
  | { kind: already_created, eventId, publicUrl }
```

After the action validates the protected link token and matching organizer
session, the repository locks the creation link even when it is already used.
The first valid submission creates the event, authorization, consumes the link,
and enqueues the close and publication tasks in one transaction. A concurrent
or retried submission that observes the committed used link returns the
associated stored event as `already_created`; it ignores changed retry form
values and creates no authorization, event, or task. Unknown or unused expired
links remain invalid, and a used link without an associated event is an
integrity failure.

Retry recovery returns only the stored event identity and public URL. It never
returns authorization material or replaces the credential committed by the
first submission.

The unique event target-post constraint and unique task/publication idempotency
keys are defense in depth. Client pending/button state is UX only, never the
correctness boundary. Both success kinds produce localized success feedback and
the same public URL. Once either succeeds, the draft is terminal and later AI
or browser-timezone responses are ignored.

## Accessibility and Responsive Contract

- Every control has a programmatic `zh-CN` label, requirement cue, and
  persistent description where formats or privacy need explanation.
- Pending, success, partial, limit, timeout, and failure messages use appropriate
  live regions and do not rely on color.
- AI provenance includes text/icon semantics available to assistive technology.
- The one-option eligibility list remains a real single-selection list, not a
  hidden constant or read-only label.
- The form, Combobox popover, disclosure, preview, validation summary, and
  action layout remain operable at the supported mobile viewport without
  horizontal page scrolling.
