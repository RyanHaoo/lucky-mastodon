# Web Contracts: Engagement Rules

## Creation Form

The existing protected creation route remains unchanged. Its confirmation form
adds one localized fieldset containing three native checkboxes:

```text
name: eligibilityRules
values: favorite | boost | reply
initial selection: none
```

The fieldset includes:

- one accessible legend;
- a localized label/description for each atomic rule;
- an explicit explanation that satisfying any selected rule is sufficient;
- visible focus and keyboard operation; and
- one associated localized error region.

Submission reads `FormData.getAll("eligibilityRules")`. The server:

1. rejects missing, empty, duplicated, malformed, unknown, and unavailable
   values;
2. canonicalizes valid values to favorite → boost → reply;
3. preserves known valid selections with the remaining form on recoverable
   confirmation failure;
4. never stores or re-renders an unknown value as trusted selection; and
5. creates the event with exactly the validated set.

The model-assistance request and response schemas contain no eligibility-rule
field. Assistance cannot select, clear, reorder, or infer rules.

## Confirmation Capability

All atomic rules use the event connection's `read:statuses` permission.
Confirmation does not fetch a full context solely to probe reply support.

Reject before event creation when connection metadata, issued token scopes, or
explicit compatibility policy definitively proves a selected rule
unavailable. Preserve the valid form and pending authorization when safe.
Temporary metadata/target availability follows the existing recoverable
interactive behavior. A migrated creation link awaiting safe bound-Bot
reconciliation is also temporarily unavailable and preserves the form. A
compatibility failure first discovered by Worker after creation follows the
freeze-failure contract.

Stable form/result codes:

```text
eligibility_required
eligibility_invalid
eligibility_rule_unavailable
confirmation_temporarily_unavailable
```

The mapping to `zh-CN` text occurs only at the web boundary. No raw scope list,
origin, endpoint, token, or provider response is exposed.

## Confirmation Draft

Draft schema version 2 stores zero to three known canonical rule values. An
empty selection may be retained for correction; it cannot create an event.
Version-1 favorite-only drafts restore as `favorite`.

Draft expiry, organizer/link binding, cleanup, and private storage remain
unchanged. Rule values do not enter OAuth state, query parameters, logs, queue
payloads, or public read models before event creation.

## Public Giveaway Details

The public projection exposes:

```text
eligibilityRules: non-empty canonical array
```

Rendering uses localized atomic labels and an any-one-is-sufficient template.
All and only selected rules appear in the event summary:

- active: show rules, hide live candidate identities and count;
- freeze delayed/failed: retain the immutable rule summary;
- frozen/drawn/result published: show the same rules with existing frozen
  candidate and reproducibility material.

Do not expose:

- per-candidate qualifying source;
- favorite/boost/reply evidence;
- reply bodies or status IDs;
- private exclusions;
- partial observations; or
- collection/capability internals.

The public final-candidate limit is 4,095 for all rule sets. Existing frozen
events remain readable even if their historical snapshot contains more.

## Event Notification

The Worker-originated event announcement includes the same selected rules and
inclusive-OR meaning through `zh-CN` Worker catalog messages. It must not imply
that every selected interaction is required.

The announcement remains a public/unlisted direct reply to the target under
the existing visibility contract. The bound Bot account is excluded from
candidacy independently of that automatic reply.
