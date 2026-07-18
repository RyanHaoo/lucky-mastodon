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

**Active state content**

- Target post link.
- Giveaway title.
- Deadline and display timezone.
- Winner count.
- Favorite-only eligibility rule.
- Current event status.

**Active state restrictions**

- No live candidate names.
- No live candidate count.

**Drawn/result content**

- Frozen candidate list in the exact order used for drawing.
- Candidate count.
- Candidate snapshot digest.
- Application-version draw rule label from root `package.json`.
- Randomness round and value when randomness was used.
- Explicit statement when randomness was not required.
- Winner list and final outcome.

**Failure content**

- Localized status and reason sufficient for user understanding.
- No authorization material, creation-link secrets, task internals, or private
  organizer state.
