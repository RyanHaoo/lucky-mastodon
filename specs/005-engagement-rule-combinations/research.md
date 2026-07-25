# Research: Engagement Rule Combinations

Research was completed on 2026-07-25 against the current repository, local
Masto.js 7.12 type declarations, and the upstream Mastodon documentation
linked below.

## Decision: Model Rules as One Canonical Non-Empty Set

Define domain-owned atomic values `favorite`, `boost`, and `reply`, with
canonical order favorite → boost → reply. One validator accepts exactly the
seven non-empty subsets, rejects unknown, malformed, empty, or duplicated
values, and returns the canonical order.

This keeps inclusive-OR behavior and validity at the lowest
framework-independent layer. Persistence, display, task routing, and
idempotency cannot differ merely because browser values arrived in another
order.

Alternatives considered:

- seven combined strings were rejected because they hide set membership and
  multiply parsing/display cases;
- three independent booleans were rejected because they allow invalid
  all-false values throughout the system; and
- web-only validation was rejected because repositories and Worker contracts
  could then persist invalid rules.

## Decision: Use the Event's Authoritative Mastodon Connection for Every Source

Collect through:

```http
GET /api/v1/statuses/:id/favourited_by?limit=80
GET /api/v1/statuses/:id/reblogged_by?limit=80
GET /api/v1/statuses/:id/context
```

Favorite and boost return account pages. Reply context returns descendants;
retain only statuses whose `in_reply_to_id` equals the authoritative target
status ID and whose visibility is `public` or `unlisted`. Use
`in_reply_to_id`, not `in_reply_to_account_id`, because the latter may identify
an account beyond the immediate parent. Every read remains bound to the
event's opaque `instanceConnectionId`.

This is the documented final-state REST boundary and matches the existing
one-pass collection model. See Mastodon's [status methods][status-methods],
[Status entity][status-entity], and [Context entity][context-entity].

Alternatives considered:

- organizer notifications were rejected because notification policies and
  retention do not provide a complete final interaction set;
- account timelines/search cannot enumerate all target replies; and
- direct ActivityPub collection traversal would add an undocumented
  compatibility/security surface outside the current instance gateway.

## Decision: Set One Global Final-Candidate Limit of 4,095

Mastodon's authenticated context endpoint returns at most 4,096 descendants
and has no pagination. A reply-only 5,000-candidate contract therefore cannot
be completely observed through the supported API.

Use 4,095 as the final deduplicated, exclusion-filtered limit for every
unfinished event and every rule set. Exactly 4,095 succeeds; 4,096 fails
without a draw. A context response containing the full 4,096 descendants also
fails as a saturated, incomplete reply source even if direct-parent,
visibility, identity, or exclusion filtering would leave fewer than 4,096
eligible accounts. Existing frozen snapshots and completed results are not
rewritten.

The one-item margin keeps every valid result below the source ceiling. The
separate saturation check prevents a ceiling-sized response from being
accepted as complete when nonqualifying descendants or duplicates would mask
possible omitted replies. See the [context endpoint limit][context-limit].

Alternatives considered:

- a reply-only lower ceiling was rejected because the product should expose
  one predictable limit;
- accepting 4,096 was rejected because a ceiling-sized context might hide
  more descendants;
- keeping 5,000 for favorite/boost combinations was rejected by the requested
  uniform policy; and
- ActivityPub traversal was rejected as a materially larger feature.

## Decision: Extend the Existing Sequential Cursor

Use one snapshot cursor with canonical phases:

```text
blocks -> selected favorites -> selected boosts -> selected replies -> ready
```

Skip unselected phases. Favorite and boost persist only the opaque `max_id`
obtained from a validated same-origin `Link` response. Reply is one
non-paginated phase. Preserve existing `blocks:`, `favorites:<cursor>`, and
`ready` values and retain the durable task discriminator
`freeze_favorite_candidates` so already queued work remains executable.

The existing expected-cursor compare-and-swap and snapshot row lock make each
page restart-safe and keep partial observations private. See Mastodon's
[pagination guidance][pagination].

Alternatives considered:

- parallel per-rule progress rows were rejected as unnecessary schema and
  reconciliation complexity;
- deriving cursors from returned IDs was rejected because Mastodon treats IDs
  as opaque and directs clients to Link headers; and
- restarting all sources after interruption was rejected because it weakens
  the existing coherent one-pass boundary.

## Decision: Wait for Pending Context Refresh Without Persisting Replies

When a context response contains `Mastodon-Async-Refresh`, persist no reply
observations. Defer the same `organizer_freeze` operation until at least the
provided retry boundary and fetch context again. A response without the
pending marker defines the instance-observable source boundary; it does not
claim federation-global completeness.

Mastodon documents async refresh as an indicator of background work, not a
guarantee that more remote results will appear. See [async refreshes][async].

Alternatives considered:

- accepting the first response was rejected because the server explicitly
  signals possible incompleteness;
- persisting each retry as a page was rejected because context has no stable
  pagination boundary; and
- querying experimental refresh records was rejected because it adds scope
  and protocol surface without improving completeness guarantees.

## Decision: Project Reply Context to Accounts Only

The shared Mastodon adapter parses enough status data to validate direct
parent and visibility, then returns normalized author accounts plus refresh
metadata and a 4,096-descendant saturation flag. It does not expose reply HTML,
content warnings, media, attachments, or per-status evidence to Worker
orchestration.

Give context its own 30-second request timeout and 64-MiB decoded-response
ceiling. This permits an average of roughly 16 KiB per maximum-size descendant
while bounding one sequential Worker read. Timeout remains a recoverable
definite read; exceeding the byte ceiling is a permanent content-free
compatibility failure.

This makes PFL-004 enforceable at the boundary and avoids accidental
persistence/logging of user content.

Alternatives considered:

- returning full normalized statuses was rejected as unnecessary sensitive
  data propagation;
- reusing the 10-second/4-MiB account-page guard was rejected as incompatible
  with the documented context cardinality;
- removing response-size protection was rejected by guarded-origin safety; and
- persisting reply IDs for audit was rejected because cursor recovery needs
  only phase state and the account union.

## Decision: Use Existing Status Permission and Remove New `read:favourites`

Identity verification uses `read:accounts`, exclusions use `read:blocks`, and
target/favorite/boost/context reads use `read:statuses`. No separate boost or
reply scope exists. New and renewed authorizations should stop requesting
`read:favourites`, which protects the authenticated user's own favourites
collection rather than `favourited_by`. Existing tokens with that extra scope
remain valid because required-scope checking is subset-based.

`read:search` remains application-only and resolution-only when exact target
search is needed. See Mastodon's [OAuth scopes][oauth-scopes].

Confirmation rejects a selected rule only when metadata, issued scopes, or
explicit connection policy proves it unavailable. It does not download a
potentially large context as a capability probe. Temporary metadata or target
checks use existing interactive recovery; incompatibility discovered during
freeze fails the whole snapshot.

Alternatives considered:

- adding `read:notifications` was rejected because collection does not use
  notifications;
- rule-specific authorization was rejected because all three sources share
  `read:statuses`; and
- probing every endpoint during confirmation was rejected as duplicate and
  potentially expensive federation work.

## Decision: Version Event Policy and Bind the Bot Immutably

Persist canonical `eligibility_rules`, `candidate_policy_version`, and
`bound_bot_account_id` on events. Migrate pre-feature rows to
`legacy_favorite_v1` plus `["favorite"]`; new rows use `engagement_or_v1`.
Legacy policy retains historical exclusions. New policy requires a bound Bot
and always excludes organizer plus Bot.

Worker startup normalizes the configured Bot into global Account identity.
Mention preparation stores that Account ID on the creation link and safely
binds the Bot representation visible through the event connection.
Confirmation copies the link binding onto the event. Freeze uses the immutable
event value, not current deployment credentials.

This is necessary because rule membership alone cannot distinguish historical
favorite-only semantics from new favorite-only semantics, and acct strings are
not durable identity.

Alternatives considered:

- inferring policy from creation timestamps was rejected as brittle;
- comparing candidate handles was rejected because aliases/domains can change;
- resolving the current Bot at freeze was rejected because configuration drift
  could change event eligibility; and
- embedding policy in rule names was rejected because exclusions are not rule
  membership.

## Decision: Reuse the Observation Union and Apply the Limit After Exclusions

Keep `candidate_observations(snapshot_id, account_id)` and
`candidate_exclusions(snapshot_id, account_id)`. Every source normalizes its
accounts through canonical actor URI first and exact connection
representation second, then inserts the same global Account ID. The existing
observation primary key provides inclusive-OR and repeated-interaction
deduplication without source evidence.

Collect blocks and seed fixed policy exclusions before candidate sources.
After a page, count distinct observations anti-joined against exclusions and
fail only when that eligible union exceeds 4,095. Retain the domain finalizer's
limit as defense in depth.

Alternatives considered:

- source-specific observation tables were rejected as duplicate schema;
- storing `(snapshot, account, rule)` was rejected as unnecessary interaction
  evidence and another deduplication stage; and
- the current raw observation count was rejected because blocked/organizer/Bot
  accounts must not cause a false limit failure.

## Decision: Preserve Snapshot and Draw Material

Do not add rules or source evidence to candidate snapshot digest material.
Rules determine collection, not canonical ordering or winner selection.
Expose rules alongside the event and linked snapshot, while keeping
`lucky-mastodon-candidate-snapshot-v1`, canonical candidate ordering, and
existing draw inputs unchanged.

This preserves byte-for-byte reproducibility of already frozen events and
ensures identical candidate sets are drawn identically regardless of which
selected interaction produced them.

Alternatives considered:

- including rules in the digest was rejected because it would change draw
  inputs without improving candidate-list verification; and
- versioning snapshot material solely for this feature was rejected because
  its representation is unchanged.

## Decision: Use Native Checkboxes and Atomic Localized Summaries

Render three unchecked semantic checkboxes in one fieldset. Submit repeated
`eligibilityRules` fields with `FormData.getAll()`, validate raw values before
canonicalization, and store only known selections in draft schema v2. Model
assistance continues to omit eligibility fields.

Public details and Bot event messages compose localized atomic labels with an
explicit any-one-is-sufficient template. Active pages show no live candidate
data. Frozen/completed pages show the existing candidate list and
reproducibility material without reply bodies or source evidence.

Alternatives considered:

- a custom multi-select widget was rejected because native checkboxes provide
  clearer keyboard and accessibility behavior; and
- seven localized combination strings were rejected because atomic labels plus
  one OR template avoid translation duplication and inconsistent semantics.

## Decision: Test State Machines Below the Full-System Layer

- Domain tests own seven subsets, invalid values, canonical order, OR union,
  one-candidacy behavior, and the 4,095 invariant.
- Mastodon adapter tests own boost pagination, reply parent/visibility
  filtering, response bounds, refresh handling, and safe failure mapping.
- PostgreSQL integration tests own migration compatibility, immutable event
  policy/Bot binding, draft v2, cursor compare-and-swap, eligible counts, and
  one snapshot/result.
- Web unit/component tests own unchecked accessible selection, recovery,
  localized display, active redaction, and model-assistance isolation.
- Typed external fakes own source pages, context, refresh, and fault phases;
  system tests cover representative configured- and other-origin journeys.
- Manual staging checks cover live Mastodon context/refresh compatibility;
  automated tests never call live services.

This avoids a seven-by-origin end-to-end matrix while proving every rule set at
the lowest behavior-owning layer.

[status-methods]: https://docs.joinmastodon.org/methods/statuses/
[status-entity]: https://docs.joinmastodon.org/entities/Status/
[context-entity]: https://docs.joinmastodon.org/entities/Context/
[context-limit]: https://docs.joinmastodon.org/methods/statuses/#get-context
[pagination]: https://docs.joinmastodon.org/api/guidelines/
[async]: https://docs.joinmastodon.org/methods/async_refreshes/
[oauth-scopes]: https://docs.joinmastodon.org/api/oauth-scopes/
