# Worker Task Contracts: Engagement Rules

## Global Rules

- Durable payloads contain internal IDs only.
- Every handler loads immutable rules, policy version, bound Bot, target,
  organizer, authorization, and authoritative connection from PostgreSQL.
- Partial observations are private and never drawable.
- Every selected source must reach completion before snapshot finalization.
- Candidate identity and one-entry semantics use global Account IDs.
- Logs contain task/internal IDs, phase, safe counts, and stable codes only.

## Freeze Candidate Union

The existing queue discriminator remains accepted:

```text
freeze_favorite_candidates
payload: { eventId }
singleton: freeze_favorite_candidates:<eventId>
```

Internal interfaces and handler names may become rule-neutral, but queued jobs
and singleton compatibility must not be broken by this feature.

### Start

1. Lock/reuse the event's one candidate snapshot.
2. Load canonical `eligibilityRules` and `candidatePolicyVersion`.
3. For `engagement_or_v1`, insert organizer and `boundBotAccountId` into
   `candidate_exclusions`.
4. For `legacy_favorite_v1`, retain historical fixed-exclusion behavior.
5. Begin or resume the persisted cursor.

### Phase machine

```text
blocks -> favorites? -> boosts? -> replies? -> ready
```

`?` means run only when selected. Each transition persists atomically with
the page observations/exclusions it accepts.

Blocks, favorites, and boosts:

- use `limit=80`;
- normalize and upsert all accounts;
- insert Account IDs into exclusions or the shared observation union;
- persist the validated opaque next cursor; and
- advance when no next cursor remains.

Replies:

- fetch context through the bounded account-only adapter;
- if async refresh is pending, persist no accounts and defer at `replies:`;
- if the 4,096-descendant response is saturated, persist no accounts and fail
  the whole snapshot as incomplete;
- otherwise insert every qualifying author Account ID and advance to `ready`;
- do not persist status IDs, bodies, source evidence, or reply counts.

After each candidate page/context completion, calculate the distinct
observation union excluding `candidate_exclusions`:

```text
0..4095: continue/finalize
4096 or more: fail candidate limit; no draw
```

The domain finalizer repeats this invariant.

### Recovery

Definite recoverable reads retain the exact cursor and use the existing
connection-scoped `organizer_freeze` recovery episode. Recovery resumes the
same snapshot; completed phases are not recollected. Pending async refresh
honors its safe retry boundary within the same recovery window.

A permanent source failure or recovery-window expiry marks the snapshot/event
failed, exposes no partial candidates, produces no winner, and enqueues the
existing localized failure publication and credential cleanup.

Retries and duplicate pages must converge on one observation per Account, one
snapshot, one draw, and one result publication.

## Finalization and Draw

Finalization is permitted only at `ready`. It:

1. loads the exclusion-filtered Account union;
2. applies the domain 4,095 limit;
3. canonicalizes and sorts using existing actor material;
4. completes the existing snapshot material/digest;
5. performs existing randomness and winner selection; and
6. schedules existing result publication.

Rule membership and interaction source do not change canonical candidate
material, weight, digest, or draw behavior.

Frozen/completed historical snapshots are returned unchanged. An unfinished
legacy favorite event runs only favorites with historical exclusions, accepts
old cursor values, and uses the new 4,095 limit.

## Event Announcement Publication

The existing event publication payload remains internal-ID-only. Rendering
loads the immutable rule set and uses localized atomic labels plus an
inclusive-OR template.

The automatic public/unlisted Bot reply never creates candidacy because the
event's immutable bound Bot Account is excluded before interaction collection.

## Fake Boundary

Extend the typed local Mastodon fake and `createLocalTestClient` only:

- configure favorite and boost account pages/cursors;
- configure context descendants with parent ID, visibility, and normalized
  author but no persisted body;
- configure pending async refresh and retry boundary;
- add operation fault phases for boost pages and reply context;
- expose content-safe state/counters needed for assertions.

Do not add direct test-control fetches in harness or browser code. Automated
tests never call a live Mastodon service.
