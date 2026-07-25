# Data Model: Engagement Rule Combinations

## Eligibility Rule Set

A framework-neutral value owned by `packages/domain`.

```text
EligibilityRule = favorite | boost | reply
EligibilityRuleSet = non-empty canonical tuple of EligibilityRule
canonical order = favorite, boost, reply
```

Validation:

- accept exactly the seven non-empty subsets;
- reject missing, empty, duplicated, unknown, non-string, or malformed values;
- canonicalize only after raw duplicate/unknown checks;
- evaluate multiple values with inclusive OR;
- do not expose a default value for a newly opened form.

The rule set becomes immutable with event creation.

## Creation Link

The existing creation-link capability gains the immutable deployment Bot
identity observed when the link is prepared.

| Field | Type | Rules |
| --- | --- | --- |
| `boundBotAccountId` | UUID nullable FK to Account | Required for newly prepared links; nullable only for migrated historical links that cannot create an `engagement_or_v1` event until safely reconciled |

Preparation rules:

- Worker startup must have normalized one configured Bot Account;
- a new supported mention copies that Account ID onto its creation link;
- startup reconciliation backfills unused migrated links before they may
  create a new-policy event;
- the Bot representation visible through the organizer's authoritative
  connection is bound to the same global Account before confirmation;
- an identity collision fails closed;
- event creation copies this value; later Bot configuration changes cannot
  alter it.

## Public Giveaway

Replace the scalar favorite-only rule with a rule array and explicit policy.

| Field | Type | Rules |
| --- | --- | --- |
| `eligibilityRules` | PostgreSQL `text[]` | Non-empty canonical subset of `favorite`, `boost`, `reply`; immutable |
| `candidatePolicyVersion` | text | `legacy_favorite_v1` or `engagement_or_v1`; immutable |
| `boundBotAccountId` | UUID nullable FK to Account | Required for `engagement_or_v1`; null permitted for legacy policy |

Checks:

```text
legacy_favorite_v1:
  eligibilityRules = [favorite]
  boundBotAccountId may be null

engagement_or_v1:
  eligibilityRules is one of the seven canonical arrays
  boundBotAccountId is non-null
```

All unfinished events use the global final eligible-candidate limit of 4,095.
The policy version changes exclusion semantics, not the limit:

- `legacy_favorite_v1`: preserve historical exclusions;
- `engagement_or_v1`: exclude organizer and bound Bot in addition to organizer
  blocks.

Existing state transitions remain:

```text
active -> freeze_delayed -> frozen -> drawn -> result_published
active/freeze_delayed -> freeze_failed
```

Rule set, policy, and Bot binding do not change during any transition.

## Confirmation Draft

Evolve the private creation-link-bound draft to schema version 2.

| Field | Type | Rules |
| --- | --- | --- |
| `schemaVersion` | integer | `2` for the new shape |
| `eligibilityRules` | PostgreSQL `text[]` | Zero to three known unique values in canonical order |

An empty array is valid for a draft because the organizer may need to correct
the missing-selection error; it is never valid for an event. Unknown,
malformed, or duplicated values are rejected before draft persistence and are
not echoed as trusted selections.

Migration converts version-1 `favorite_only` drafts to version 2
`["favorite"]`. Existing title, deadline, timezone, winner-count, binding,
expiry, and cleanup rules remain unchanged.

## Configured Bot Account Identity

No separate product entity is required. Reuse:

- Account for the canonical global actor;
- AccountRepresentation for each connection-scoped Mastodon identity; and
- creation-link/event foreign keys for immutable event-time binding.

Startup verification returns the normalized Bot account rather than only its
configured-origin numeric ID. The repository upserts canonical URI plus the
configured connection representation. Mention preparation/confirmation then
binds the representation visible on the event connection to the same Account.

Candidate exclusion always uses the global Account ID. Comparing display
handles or reading the current configured Bot during freeze is prohibited.

## Candidate Snapshot Progress

Keep the existing one-snapshot-per-event entity and `collectionCursor` field.
The cursor grammar becomes:

```text
blocks:<opaque-max-id-or-empty>
favorites:<opaque-max-id-or-empty>
boosts:<opaque-max-id-or-empty>
replies:
ready
```

Rules:

- phase routing is derived from immutable event rules and canonical order;
- an unselected source is skipped;
- existing cursor values remain accepted;
- favorite/boost cursors come only from validated same-origin Link headers;
- replies have no pagination cursor;
- pending async refresh leaves the cursor at `replies:` and persists no reply
  observations;
- a response containing 4,096 descendants is saturated and fails as an
  incomplete source before reply observations are persisted;
- `ready` means blocks and every selected source completed;
- only `ready` may finalize the snapshot.

The durable queue payload remains an internal event/snapshot identifier. The
existing task discriminator remains accepted for queued-job compatibility.

## Candidate Observation and Exclusion

The existing entities remain rule-neutral.

```text
CandidateObservation(snapshotId, accountId)
  primary key: (snapshotId, accountId)

CandidateExclusion(snapshotId, accountId)
  primary key: (snapshotId, accountId)
```

Every favorite, boost, or qualifying reply author is normalized through:

1. canonical ActivityPub actor URI when supplied; otherwise
2. exact `(instanceConnectionId, mastodonAccountId)` representation.

All sources insert into the same observation relation. No rule, reply status
ID, reply body, or interaction evidence is stored.

Before candidate observations:

1. create/reuse the snapshot;
2. for `engagement_or_v1`, insert organizer and bound Bot exclusions;
3. collect and insert organizer blocks; and
4. begin selected interaction phases.

After each persisted candidate page, calculate:

```text
eligibleCount =
  count(distinct observations.accountId)
  anti-joined with exclusions
```

`eligibleCount <= 4095` is required. The final domain canonicalizer repeats the
limit check before completing the snapshot.

## Frozen Candidate and Draw

Existing candidate rows, canonical material, positions, snapshot digest, draw
rule version, randomness, and winner relationships are unchanged.

Rules:

- one Account appears at most once;
- source/rule membership does not affect position or weight;
- rule set is projected from the owning event, not embedded into digest
  material;
- frozen/completed historical rows are never regenerated;
- partial observations are never public or drawable.

## Public Read Model

Replace hardcoded favorite-only projection with persisted:

```text
eligibilityRules: EligibilityRuleSet
```

Active timelines may expose the immutable rule set but not candidate count or
identity. Frozen/completed timelines expose the same rule set alongside
existing snapshot, candidates, randomness, and result. They expose no
interaction source, reply body, exclusions, credentials, or raw failures.

## Migration Sequence

Use the next generated Drizzle migration and snapshot:

1. Add nullable transformation columns for event rules, policy version, and
   Bot bindings.
2. Backfill every existing event with `["favorite"]` and
   `legacy_favorite_v1`; leave its Bot binding null.
3. Add/copy creation-link Bot bindings where a verified identity can be
   established; let Worker startup reconcile remaining unused migrated links
   before confirmation, and require the value for newly prepared links.
4. Convert confirmation drafts from scalar version 1 to array version 2.
5. Add final event array/policy/Bot checks and not-null constraints.
6. Remove the old scalar `eligibility_rule` columns and checks.
7. Update schema, migration journal/snapshot, repository mappings, and public
   read models in the same change.

Compatibility verification must include active, collecting/delayed, frozen,
completed, and failed events. Existing snapshot cursors and queued
`freeze_favorite_candidates` jobs remain readable. Already frozen candidate
sets and results are unchanged; unfinished rows adopt the new global 4,095
limit.
