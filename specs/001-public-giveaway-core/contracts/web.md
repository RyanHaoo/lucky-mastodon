# Web Contracts: Public Giveaway Core Path

These contracts describe externally visible web behavior. Server Actions may
implement form mutations internally, but the user-visible contract remains the
same.

## Route: Open Creation Link

```text
GET /{locale}/create/{token}
```

**Purpose**: Let the organizer open a one-time creation link delivered by the
Bot.

**Inputs**

- `locale`: Supported locale, initially `zh-CN`.
- `token`: One-time creation token from the direct organizer-only Bot reply.

**Success behavior**

- If the token is valid and the organizer is not signed in for this flow, show
  a localized authorization entry state.
- If the token is valid and the authorized account matches the target post
  author, show the manual confirmation form.

**Failure behavior**

- Expired, used, unknown, or organizer-mismatched tokens show localized failure
  feedback.
- Failure pages must not reveal whether another organizer owns the target post.

## Route: Start Mastodon Authorization

```text
GET /api/auth/mastodon/start?creationToken={token}
```

**Purpose**: Start same-instance Mastodon authorization for a creation link.

**Inputs**

- `creationToken`: One-time creation token.

**Success behavior**

- Redirect to the supported Mastodon instance authorization screen.
- Requested access must be sufficient to verify identity, read the target post,
  collect favorites, and apply organizer block exclusions.

**Failure behavior**

- Invalid or expired tokens show localized feedback on return to the web flow.
- Remote organizer cases are not supported in this feature and must resolve to
  localized unsupported feedback.

## Route: Mastodon Authorization Callback

```text
GET /api/auth/mastodon/callback
```

**Purpose**: Complete same-instance organizer authorization.

**Inputs**

- Mastodon callback parameters.
- Server-held authorization state.

**Success behavior**

- Verify the returned account is the target post author.
- Create or update the server-side web session.
- Do not commit durable event-scoped authorization material before the event is
  created.
- Redirect back to the creation page.

**Failure behavior**

- Invalid state, denied access, author mismatch, insufficient access, or token
  exchange failure shows localized recoverable feedback where possible.
- Authorization failure does not create an event or persist event-scoped
  credentials; the organizer may restart authorization from a still-valid
  creation link.
- Callback parameters and plaintext tokens must not be logged or displayed.

## Form Contract: Confirm Public Giveaway

```text
POST confirmation from /{locale}/create/{token}
```

**Purpose**: Manually confirm the public favorite giveaway.

**Fields**

- `deadline`: Required organizer-selected date and time.
- `displayTimezone`: Required timezone used for external display.
- `winnerCount`: Required integer from 1 through 20.
- `title`: Optional text title.
- `eligibilityRule`: Fixed `favorite_only`.

**Success behavior**

- Create the active public giveaway.
- Commit and store the event-scoped Mastodon credential alongside the created
  giveaway.
- Schedule deadline processing.
- Mark the creation link as used.
- Return visible success feedback without waiting for freeze or draw.

**Validation behavior**

- Winner count outside 1 through 20 is rejected.
- Deadline less than five minutes after server validation time is rejected.
- Unsupported fields such as boost rules or LLM-derived values are ignored or
  rejected with localized feedback.
- User input is preserved after recoverable validation errors.

## Route: Public Details Page

```text
GET /{locale}/giveaways/{publicId}
```

**Purpose**: Public inspection page for a public/unlisted giveaway.

**Presentation contract**

- Mobile-first chronological timeline with independently foldable disclosure
  entries, expanded by default.
- Compact header containing only the Lucky Mastodon brand and target-toot link.
- Each folded entry still exposes its stage name and timestamp.
- No unrelated navigation, organizer controls, or separate verification footer.

**Timeline entry contract**

- `event-start`: Full creation information, target-post attribution/link and
  snapshot, start time, deadline/timezone, winner count, favorite-only rule,
  and visibility.
- `event-update`: Future-compatible edition entry containing timestamp, actor,
  and changed values. This MVP does not create update entries.
- `ongoing`: Sole final current stage before freeze; no candidate names or
  count.
- `drawing`: Sole final current stage from freeze start through result
  generation; may show public-safe progress timestamps but no incomplete
  candidate names or count.
- `frozen`: Freeze timestamps, complete ordered candidate list, candidate
  count, and snapshot digest. No winner marking.
- `result`: Result timestamp, outcome, winners, application-version rule label,
  and randomness round/value or explicit not-required status. No repeated
  candidate list.
- `published`: Publication timestamp, result-toot link, and explicit completed
  state.
- `failed`: Public-safe localized failure terminal after previously completed
  entries.
- `canceled`: Reserved future terminal entry; this MVP does not create it.

**Ordering contract**

- A normally completed event shows only `event-start`, zero or more
  `event-update`, `frozen`, `result`, and `published`.
- Before a result exists, an incomplete event ends with exactly one of
  `ongoing`, `drawing`, `failed`, or future `canceled`; no stage after that
  current/terminal entry is rendered.
- After a result is durable but its toot is still pending, the timeline ends at
  `result` without a synthetic publishing stage or completion statement.

**Privacy contract**

- Active and drawing states expose no live or incomplete candidate names or
  counts.
- Failure content exposes a localized status and public-safe reason sufficient
  for user understanding.
- No authorization material, creation-link secrets, task internals, or private
  organizer state.

**Design authority**

- The neighboring mobile timeline PNG is a non-authoritative visual reference
  only and is not a pixel-exact target.
- `spec.md` is the sole authority for content, behavior, state ordering,
  disclosure interaction, accessibility, and responsive implementation.
