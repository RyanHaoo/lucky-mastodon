# Web Contract

## Creation-Link Availability

A protected creation page distinguishes:

- `pending_delivery`: token exists internally but Bot publication has not been
  accepted; this state is not normally reachable by the organizer;
- `valid`: `deliveredAt <= now < expiresAt`;
- `expired`: `now >= expiresAt`;
- `used`: a matching event already exists.

The page remains served by Lucky Mastodon while the organizer instance is down.
It does not imply that organizer authorization is available. Expired links
always direct the organizer to publish a new mention and are never extended
because of organizer downtime.

## Authorization Start and Callback

Recoverable direct-browser or Lucky-to-instance failure before OAuth completion:

- creates no event or event credential;
- consumes/clears only the failed short-lived OAuth attempt as security
  requires;
- leaves the creation link and confirmation draft intact;
- maps to localized temporary guidance; and
- permits another authorization start from the same valid link.

Permanent denial, invalid scope, wrong account, identity mismatch, blocked or
unsafe origin, and compatibility failure retain their explicit existing
outcomes.

OAuth callback query parameters never contain draft values. Reauthorization
uses the same link/organizer/target/connection binding and restores the stored
draft only after identity and target verification succeed.

## Confirmation Submit

On each submit, web first captures the allowlisted raw values in the returned
action state. It then revalidates the grant, organizer, target, and connection.

| Outcome | Event write | Grant | Draft | User result |
| --- | --- | --- | --- | --- |
| success | one atomic event | consumed | deleted | existing event URL |
| committed but response lost | existing event returned on retry | consumed | deleted | existing event URL |
| recoverable instance failure | none | retained if still valid | saved | temporary retry |
| authorization expired/definitively invalid | none | discarded safely | saved | reauthorize |
| permanent target/identity/validation failure | none | handled by existing policy | values returned/saved only as needed | explicit stopping/field errors |
| creation link expired | none | discarded safely | deleted | new mention required |

Saving a draft never changes submitted values. After reauthorization, values
that no longer validate remain visible and receive standard field errors.

Event creation idempotency remains anchored by the unique creation link/target
binding. A used link with the same organizer session returns the existing
event; it does not revalidate the organizer instance or enqueue another event
publication.

## Temporary User-Facing Results

Stable result codes:

```text
instance_temporarily_unavailable
instance_rate_limited
authorization_temporarily_unavailable
confirmation_temporarily_unavailable
reauthorization_required
```

Each resolves through `zh-CN` localization and supplies only:

- what could not complete;
- that no duplicate/partial event was created;
- whether retry or reauthorization is required; and
- whether the current creation link remains valid.

No result exposes instance origin, raw timeout/reset, provider status/body,
recovery gate, queue state, retry count, OAuth data, or credential status.

## Public Event Timeline

For `freeze_delayed`, the read model exposes:

```text
deadlineAt
freezeStartedAt?
freezeBlockedAt
freezeRecoveryExpiresAt
freezeCompletedAt?
displayTimezone
localizedState = drawing_delayed
```

The UI formats all times in `displayTimezone`, clearly distinguishes deadline
from recovery expiry, and exposes no partial candidates, winner, organizer
instance, or raw failure. Once freeze completes, actual start/completion remain
visible. Once the boundary fails, the page shows localized freeze failure and
no winner.

For a permanent Bot publication rejection on an existing event, the page shows
that the event/result exists but its Bot notice was not published. It must not
rewrite a valid frozen result as a different outcome.

## Accessibility and Privacy

- Temporary and permanent outcomes use headings/status or alert semantics and
  do not rely on color.
- Retry and reauthorize controls are semantic links/buttons with visible focus.
- Restored fields retain labels, descriptions, values, and field-level errors.
- Drafts are unavailable to public event routes and other organizer sessions.
- Browser URLs, history, analytics, and logs contain no draft values or
  protected credentials.
