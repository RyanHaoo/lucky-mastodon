# Mastodon Giveaway Bot Product Requirements Document

## Document Purpose

This document records the product intent, confirmed design decisions, and future directions for product, design, and engineering. See [spec.md](spec.md) for detailed user behavior and [tech.md](tech.md) for the technical architecture.

## Background and Problem

Giveaways in Mastodon communities usually require organizers to manually collect interactions, filter participants, draw winners, and publish results. This process is time-consuming, and different clients present interactions and privacy states differently, which can make organizers and participants uncertain about the candidate pool.

This project provides a giveaway Bot that uses a post as its entry point. The organizer mentions the Bot directly in the target post, then completes configuration and separate event-scoped authorization on the web. After the deadline, the system performs one interaction collection pass and freezes the resulting candidate snapshot. When a random draw is required, it uses a public randomness beacon to select winners.

## Target Audience

- Mastodon users with lightweight giveaway needs on any supported instance.
  Where the Bot is hosted does not change the organizer experience.
- Participants in public events who want clear rules and explainable results.
- Users primarily served in Simplified Chinese for the MVP, while the product structure should support additional languages at low cost.

## Product Goals

- Allow organizers to complete a giveaway without manually compiling favorite
  interaction lists.
- Make the frozen candidate list of public events publicly inspectable and allow the random selection result to be independently reproduced.
- Avoid persistent user-level authorization beyond the lifetime of an active event.
- Support transparent public and unlisted events while deferring private-event
  privacy and organizer-management design.
- Treat open source, self-hosting, and community maintainability as first-class goals; a standard deployment must not depend on a specific cloud platform.
- Keep giveaway creation fully usable as a manual form while allowing a hoster
  to offer optional, provider-neutral model assistance.

## Non-Goals

- The product does not provide prize fulfillment, prize claims, dispute arbitration, or transaction guarantees.
- It does not support paid activities, gambling, or events centered on monetary gain.
- It does not support voting, weighting, multiple entries, or eligibility determined precisely by interaction timestamps.
- The MVP does not include user defaults, participation history, persistent user-level authorization, or an administrator dashboard.
- Each deployment serves only one Bot account on a fixed Mastodon instance;
  Lucky Mastodon deployments operate independently and do not migrate an
  organizer or active event when a domain changes.
- The MVP does not ship additional locales beyond the predefined `zh-CN` locale.
- The project does not choose or certify a model provider, enforce an external
  provider's retention policy, or analyze images, audio, video, or other media
  through model assistance.

## Core Experience

### Start from a Post

The post in which a user directly mentions `@bot` is the target post. The Bot responds only to that post and does not infer its parent or surrounding context. This keeps the event target unambiguous and allows creation permissions to be bound directly to the original author.

### Public Events

`public` and `unlisted` posts from organizers on supported instances create
public events through one lifecycle. The organizer authorizes an event-scoped
credential on the target post's authoritative instance, reviews an
explicit form, selects the currently implemented favorite/star eligibility
rule, and confirms the inherited visibility. Confirmation is idempotent: a
retry after a committed response returns the same event and cannot enqueue
duplicate publication work. After confirmation, the Bot publishes a
visibility-matched notification linking to a public details page. After the
deadline, the details page publishes the complete candidate list, randomness
information, and result. Public visibility exists to establish trust, not to
provide real-time participation counts.

### Private Events

Private-event creation is deferred. A `private` or `direct` target post receives
the existing localized unsupported-path response and does not create an event.

`direct` posts cannot create events.

### Fairness and Verifiability

The system performs one interaction collection pass after the deadline and freezes the resulting candidate list. An account that already satisfies the selected interaction requirement when collection begins and retains the required interactions throughout the pass is included unless a fixed exclusion applies. Eligibility-relevant interaction or block-state changes made after collection begins have no guaranteed inclusion or exclusion behavior in the MVP. If the number of candidates exceeds the number of winners, the system locks a future drand round after freezing the list. Public events display the candidate list, relevant randomness information, and reproducible selection rules. This material makes the draw reproducible from the published frozen list; it does not independently prove that Mastodon returned a complete interaction set or that private organizer block data was applied correctly. If there are too few candidates, everyone wins or no one wins, and the product clearly states that no randomness source was required.

### MVP Localization

All user-visible frontend copy and Bot messages in the MVP use the predefined `zh-CN` locale. Copy must be resolved through localization resources or message catalogs and must never be hard-coded in application or Bot logic. Additional locales are explicitly deferred, but product flows and message definitions must remain locale-aware so they can be added without rewriting domain behavior.

## Product Principles and Confirmed Decisions

| Principle | Confirmed Decision |
| --- | --- |
| Explainable rules | Interaction requirements determine eligibility only and do not add weight. The current creation form exposes a real selection list with favorite/star as its sole implemented option, leaving an explicit extension point for later rules. |
| Privacy first | Accounts blocked by the organizer are always excluded. Muted status is not used as a giveaway filter, preventing disclosure of mutes. |
| Collection pass, not reconstruction | The system performs one post-deadline collection pass and freezes its result. It does not maintain interaction history or filter by favorite or boost timestamps. Eligibility-relevant interaction and block-state changes made during the pass are outside the MVP's guaranteed behavior. |
| Minimum authorization | Each event has separate authorization retained only for that event's active lifetime. It is not shared across the organizer's events and is revoked and deleted after completion or freeze failure. |
| Visibility determined by the original post | The event mode follows the target post's visibility and cannot be changed by the organizer on the page. |
| Explicit confirmation first | Deadline, winner count, and eligibility start blank. Browser timezone selection supplies presentation context only. Model parsing runs only after disclosure and an explicit user action, preserves organizer edits, marks its proposals, and cannot replace confirmation. |
| Hoster-owned model policy | The open-source project accepts a hoster-configured OpenAI-compatible endpoint, credential, and model. Assistance is enabled only when the hoster declares zero retention and no training use; the project does not claim to verify the external service. |
| Bounded automation | The system advances creation, freezing, drawing, and notifications. Manual recovery after exceptional failures relies on operational documentation and code-level entry points, not an administrator dashboard. |
| Autonomous deployment | Each community can deploy independently, bind its own Bot, and retain its own data. A hosted platform is not a runtime prerequisite. |
| Origin-neutral lifecycle | Business behavior does not classify organizers by their relationship to the Bot's host. Each Mastodon domain is an independent instance; instance provisioning and guarded transport remain adapter concerns. |
| Locale-aware presentation | MVP frontend copy and Bot messages resolve from the predefined `zh-CN` localization resources; user-visible text is not embedded in application logic. |

## Implemented Core Scope

- Event creation triggered by a direct mention and confirmed through a
  protected creation link.
- Separate event-scoped Mastodon OAuth authorization and canonical organizer/status verification through one origin-neutral workflow for public and unlisted posts.
- One opaque connection per normalized instance origin, guarded discovery for
  dynamically encountered origins, same-origin OAuth endpoints, S256 PKCE,
  configurable pre-deadline authorization health (T-24 by default), event-bound
  renewal, and mandatory credential cleanup. The configured instance uses
  hoster-owned client credentials without
  duplicating its client secret in PostgreSQL; dynamically registered client
  secrets are encrypted.
- Global account and target-post identities with connection-scoped Mastodon
  representations. Canonical actor/status URIs are preferred; exact instance
  representations provide the approved fallback, and displayed handles are
  always fully qualified.
- A polished manual confirmation form with an explicit favorite/star selection,
  strict winner and deadline validation, automatic region-aware timezone
  selection, offset-first timezone search, and exact deadline preview.
- Optional model-assisted proposals for title, deadline, winner count, and
  timezone, using only the normalized content warning and visible post body.
  Manual creation remains available when assistance is disabled, exhausted,
  timed out, invalid, or unavailable.
- Candidate snapshotting after the deadline, insufficient-candidate handling, random selection through drand, and result notifications.
- A public details page with frozen candidate and verification material.
- Frontend copy and Bot messages rendered with the predefined `zh-CN` locale through localization resources or catalogs, without hard-coded user-visible strings.
- Final outbound safety limits for both the initiating account and the Bot as a whole, enforced immediately before Mastodon status-publication requests.

## Important Trade-offs

### Frozen Transparency over Real-Time Display

The product does not display real-time participation counts while an event is active. It publishes the complete candidate list only after it is frozen, preventing users from mistaking changing interaction state for final eligibility.

### Public Scope Is Deliberately Narrow

The current release accepts public and unlisted target posts from supported
Mastodon instances through the same connection-bound lifecycle, with
favorite/star eligibility.
Private events, boost rules, editing, cancellation, and domain migration are
not partially enabled through the current form.

### The LLM Is a Convenience, Not an Arbiter

The normalized target-post content warning and visible body are sent to the
hoster-configured model service only after the organizer accepts the disclosure
and explicitly requests assistance. Media and authorization material are
excluded. The model may propose only clearly stated form values, never submits
the form, and does not participate in eligibility, candidate selection,
randomness, or the draw. Attempts are durably bounded per creation link, while
prompts, completions, drafts, and field provenance remain transient.

### Retry Safety over Client-Side Assumptions

Button disabling provides feedback but is not the creation correctness
boundary. The creation link and target post form a transactional idempotency
boundary, so concurrent confirmation or recovery after a lost response returns
the one committed event without replacing its credential or duplicating its
durable tasks.

### One Bot per Deployment, Not an Application-Layer Federated Network

Each deployment uses a single Bot hosted on a fixed Mastodon instance while accepting organizers from other Mastodon instances through normal federation. Different communities may deploy their own Lucky Mastodon instances and independently manage their Bot, data, and operations. The system still separates the platform adapter from event domain logic to preserve a path for supporting other Fediverse platforms in the future. Lucky Mastodon deployments remain independent and are not connected to one another.

## Success Criteria

- An organizer can complete a common giveaway configuration in one web confirmation flow and receive a clear event notification.
- An organizer can complete creation without model assistance, and model
  failure or exhaustion never destroys their draft or blocks manual
  confirmation.
- After a public result is published, a third party can inspect the frozen candidate list, understand whether a randomness source was used, and independently reproduce the result from the published inputs and selection rules.
- When authorization, target-post access, an external API, or post publication fails, the system does not redraw or fabricate success and presents the correct status to the organizer.
- A single-host Docker Compose deployment can run continuously and, after a process or network interruption, automatically reconnect, recover missed notifications, and resume work.
- Every user-visible frontend string and Bot message is served from the predefined `zh-CN` localization resources rather than hard-coded in implementation logic.

## Future Directions

- Private events, boost-based eligibility, editing, cancellation, and explicit
  domain/account migration.
- Persistent user-level authorization, with corresponding authorization review and revocation controls.
- English and additional locales for the interface and Bot messages, together with timezone-friendly names.
- Adapters for additional Fediverse platforms.
- An administrator operations dashboard, dispute handling, and audit views.
- After product value is validated, evaluate lower-latency event ingestion without sacrificing low operational overhead.
