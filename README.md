# Lucky Mastodon

Lucky Mastodon is a community-oriented giveaway Bot for Mastodon. It is designed
to help organizers create transparent giveaways from ordinary Mastodon posts
without manually collecting favorites, boosts, or eligible accounts.

> [!WARNING]
> Lucky Mastodon is in early development. The repository implements and tests
> the public/unlisted core path with favorite, boost, direct-reply, and
> inclusive-OR eligibility against local service fakes, including optional
> host-configured AI form suggestions and idempotent confirmation. Representative
> organizer lifecycles run with the organizer on the Bot's instance and another
> instance. Favorite, boost, reply, and inclusive-OR behavior completed
> controlled live staging validation across both organizer-origin
> relationships, including verified Quicknet randomness. The broader MVP
> remains incomplete, so it must not be used for real giveaways yet.

## How It Is Intended to Work

An organizer starts with a Mastodon post that directly mentions the Bot. The Bot
returns a private setup link, and the organizer reviews the event rules and
grants authorization limited to that event.

After the deadline, Lucky Mastodon collects the required interactions once and
freezes the resulting candidate list, so later favorites, boosts, or replies cannot rewrite
the draw. When random selection is needed, it uses a future value from drand, a
public randomness beacon that the organizer cannot choose after seeing the
candidates. Public events publish the frozen list, selection rules, and drand
information so other people can reproduce the result. Private events keep their
candidates and management views private and support favorite-based participation
only.

Each deployment belongs to one community and one Bot account. It is intended to
be self-hostable without depending on a particular cloud platform, while still
supporting organizers from other Mastodon instances.

## Product Principles

- **Explainable results:** eligibility rules do not add weight, and completed
  public draws are reproducible from their frozen inputs.
- **Privacy-aware behavior:** private events never expose public candidate lists,
  and organizer authorization is scoped to one active event.
- **Explicit decisions:** organizers confirm the rules; AI assistance may help
  fill a form but never decides eligibility or winners.
- **No monetary use:** the project does not support paid activities, gambling,
  prize fulfillment, dispute arbitration, weighted voting, or multiple entries.

## Progress

Checked items are implemented and verified. An item is checked only when its
complete user-visible behavior and required verification are available.

### Foundation

- [x] One versioned application with web, Worker, PostgreSQL, and Docker Compose
      scaffolding.
- [x] Separate web and Worker images with liveness checks and graceful Worker
      shutdown and restart.
- [x] A locale-aware web shell with central Simplified Chinese catalog support.

### Core Public Path

- [x] Start a public giveaway from a supported Bot mention and
      issue an expiring direct creation link.
- [x] Complete connection-bound OAuth for organizers on supported instances and
      an explicit confirmation form with a
      searchable offset-first timezone selector, explicit eligibility-rule selection, and
      optional host-configured AI suggestions that never submit the form.
- [x] Keep public/unlisted creation idempotent across concurrent confirmation,
      lost responses, and retries of a consumed creation link.
- [x] Freeze immutable candidates, draw from controlled public randomness, and
      publish the result through durable Worker tasks.
- [x] Show active-state candidate privacy and a localized completed timeline
      with candidates, winners, reproducibility data, and the result-toot link.
- [x] Report deferred mention paths through reusable localized Bot feedback.
- [x] Verify the complete path in disposable production containers with local
      Mastodon, model-service, and randomness fakes.
- [x] Validate the unified organizer lifecycle in staging across the Bot's
      instance and another instance, including renewal, result publication,
      credential cleanup, and the pinned, verified Quicknet chain.

### MVP

- [x] Start event creation from a post that directly mentions the Bot and issue
      a private, expiring creation link.
- [x] Complete live compatibility validation of the unified event-scoped
      authorization lifecycle across the Bot's instance and another instance,
      including renewal and credential cleanup.
- [x] Provide an explicit confirmation flow for title, deadline, winners,
      timezone, and interaction rules, with optional user-requested AI form help.
- [x] Support public and unlisted events using any non-empty inclusive-OR
      combination of favorite, boost, and direct-reply eligibility.
- [ ] Support private events using favorite-only participation without exposing
      public event or candidate information.
- [ ] Allow organizers to edit supported fields or cancel before freezing begins,
      with visibility-appropriate Bot notifications.
- [ ] Freeze one post-deadline candidate snapshot with fixed exclusions, limits,
      and clear failure behavior.
- [ ] Handle insufficient candidates and use a future drand round when random
      selection is required, without redrawing determined results.
- [ ] Publish public event details, change history, candidate data, randomness,
      and reproducible verification material.
- [ ] Provide private organizer management and result delivery without a public
      details page.
- [ ] Let organizers find their events and manage every event that remains
      actionable.
- [ ] Deliver visibility-appropriate winner, no-winner, and failure notifications
      without redrawing after a result is determined.
- [x] Recover missed notifications and durable work after disconnects or restarts
      without duplicate events or Bot posts.
- [ ] Enforce organizer and Bot-wide outbound publication safety limits.
- [ ] Provide responsive, accessible pending, success, failure, loading, and
      retry states without losing recoverable user input.
- [ ] Serve all frontend copy, validation, statuses, failure explanations, and
      Bot messages from the Simplified Chinese localization catalogs.

### Future Directions

- [ ] User defaults and personal participation history.
- [ ] Persistent user-level authorization with review and revocation controls.
- [ ] Additional eligibility options such as voting, weighting, follow
      requirements, or muted-account filtering.
- [ ] English and additional interface and Bot-message locales.
- [ ] Adapters for other Fediverse platforms.
- [ ] More complete private-event winner notification options.
- [ ] Administrator operations, dispute, and audit views.
- [ ] Lower-latency event ingestion after the product has been validated.

## Contributing

Technical and non-technical contributions are welcome. Useful contributions
include product feedback, confusing-flow reports, privacy concerns, copy and
translation improvements, accessibility reviews, documentation, testing, and
code.

AI-assisted work is welcome. The person submitting a contribution remains
responsible for understanding the change, verifying it, and confirming that it
does not expose private data or credentials.

Start with the [project agent and documentation guide](AGENTS.md). It directs
contributors and coding agents to the relevant product documents, component
instructions, and operational references.

## License

Lucky Mastodon is available under the [MIT License](LICENSE).
