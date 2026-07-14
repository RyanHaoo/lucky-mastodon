# Mastodon Giveaway Bot Product Requirements Document

## Document Purpose

This document records the product intent, confirmed design decisions, and future directions for product, design, and engineering. See [spec.md](spec.md) for detailed user behavior and [tech.md](tech.md) for the technical architecture.

## Background and Problem

Giveaways in Mastodon communities usually require organizers to manually collect interactions, filter participants, draw winners, and publish results. This process is time-consuming, and different clients present interactions and privacy states differently, which can make organizers and participants uncertain about the candidate pool.

This project provides a giveaway Bot that uses a post as its entry point. The organizer mentions the Bot directly in the target post, then completes configuration and separate event-scoped authorization on the web. After the deadline, the system performs one interaction collection pass and freezes the resulting candidate snapshot. When a random draw is required, it uses a public randomness beacon to select winners.

## Target Audience

- Mastodon users with lightweight giveaway needs, including organizers whose accounts are hosted on an instance other than the Bot's instance.
- Participants in public events who want clear rules and explainable results.
- Users primarily served in Simplified Chinese for the MVP, while the product structure should support additional languages at low cost.

## Product Goals

- Allow organizers to complete a giveaway without manually compiling favorite or boost lists.
- Make the frozen candidate list of public events publicly inspectable and allow the random selection result to be independently reproduced.
- Avoid persistent user-level authorization beyond the lifetime of an active event.
- Support both public events and small-group events based on `private` posts.
- Treat open source, self-hosting, and community maintainability as first-class goals; a standard deployment must not depend on a specific cloud platform.

## Non-Goals

- The product does not provide prize fulfillment, prize claims, dispute arbitration, or transaction guarantees.
- It does not support paid activities, gambling, or events centered on monetary gain.
- It does not support voting, weighting, multiple entries, or eligibility determined precisely by interaction timestamps.
- The MVP does not include user defaults, participation history, persistent user-level authorization, or an administrator dashboard.
- Each deployment serves only one Bot account on a fixed Mastodon instance and supports organizers from remote Mastodon instances; Lucky Mastodon deployments still operate independently.
- The MVP does not ship additional locales beyond the predefined `zh-CN` locale.

## Core Experience

### Start from a Post

The post in which a user directly mentions `@bot` is the target post. The Bot responds only to that post and does not infer its parent or surrounding context. This keeps the event target unambiguous and allows creation permissions to be bound directly to the original author.

### Public Events

`public` and `unlisted` posts create public events. After an event is confirmed, the Bot publishes a creation or update notification that links to a public details page. After the deadline, the details page publishes the complete candidate list, randomness information, and result. Public visibility exists to establish trust, not to provide real-time participation counts.

### Private Events

A `private` post creates a private event and supports participation by favorite only. Creation, update, and result notifications from the Bot are sent directly to the organizer. The result mentions only the organizer and winners and contains no public link. Here, private refers to participation visibility on the Fediverse; it does not mean the system stores no event record.

`direct` posts cannot create events.

### Fairness and Verifiability

The system performs one interaction collection pass after the deadline and freezes the resulting candidate list. An account that already satisfies the selected interaction requirement when collection begins and retains the required interactions throughout the pass is included unless a fixed exclusion applies. Eligibility-relevant interaction or block-state changes made after collection begins have no guaranteed inclusion or exclusion behavior in the MVP. If the number of candidates exceeds the number of winners, the system locks a future drand round after freezing the list. Public events display the candidate list, relevant randomness information, and reproducible selection rules. This material makes the draw reproducible from the published frozen list; it does not independently prove that Mastodon returned a complete interaction set or that private organizer block data was applied correctly. If there are too few candidates, everyone wins or no one wins, and the product clearly states that no randomness source was required.

### MVP Localization

All user-visible frontend copy and Bot messages in the MVP use the predefined `zh-CN` locale. Copy must be resolved through localization resources or message catalogs and must never be hard-coded in application or Bot logic. Additional locales are explicitly deferred, but product flows and message definitions must remain locale-aware so they can be added without rewriting domain behavior.

## Product Principles and Confirmed Decisions

| Principle | Confirmed Decision |
| --- | --- |
| Explainable rules | Interaction requirements determine eligibility only and do not add weight. Public events support favorite, boost, and their AND/OR combinations. |
| Privacy first | Accounts blocked by the organizer are always excluded. Muted status is not used as a giveaway filter, preventing disclosure of mutes. |
| Collection pass, not reconstruction | The system performs one post-deadline collection pass and freezes its result. It does not maintain interaction history or filter by favorite or boost timestamps. Eligibility-relevant interaction and block-state changes made during the pass are outside the MVP's guaranteed behavior. |
| Minimum authorization | In the MVP, each event has separate authorization retained only for that event's active lifetime. It is not shared across the organizer's events and is revoked and deleted after completion, cancellation, or freeze failure. |
| Visibility determined by the original post | The event mode follows the target post's visibility and cannot be changed by the organizer on the page. |
| Explicit confirmation first | The form has no business defaults. LLM parsing only assists with field completion after an explicit user action and cannot replace confirmation. |
| Bounded automation | The system advances creation, editing, freezing, drawing, and notifications. Manual recovery after exceptional failures relies on operational documentation and code-level entry points, not an administrator dashboard. |
| Autonomous deployment | Each community can deploy independently, bind its own Bot, and retain its own data. A hosted platform is not a runtime prerequisite. |
| Locale-aware presentation | MVP frontend copy and Bot messages resolve from the predefined `zh-CN` localization resources; user-visible text is not embedded in application logic. |

## MVP Scope

- Event creation triggered by a direct mention and confirmed through a private creation link.
- Separate event-scoped Mastodon OAuth authorization and organizer identity verification for both local and remote-instance organizers.
- Favorite, boost, AND, and OR eligibility conditions for public and unlisted events; favorite eligibility for private events.
- Limited editing and cancellation before the deadline.
- Candidate snapshotting after the deadline, insufficient-candidate handling, random selection through drand, and result notifications.
- A details page, change history, and verification material for public events; an organizer management view for private events.
- Frontend copy and Bot messages rendered with the predefined `zh-CN` locale through localization resources or catalogs, without hard-coded user-visible strings.
- Final outbound safety limits for both the initiating account and the Bot as a whole, enforced immediately before Mastodon status-publication requests.

## Important Trade-offs

### Frozen Transparency over Real-Time Display

The product does not display real-time participation counts while an event is active. It publishes the complete candidate list only after it is frozen, preventing users from mistaking changing interaction state for final eligibility.

### Private Mode Is Not a Degraded Public Mode

Private mode intentionally has fewer capabilities: no public details page, no boost-based participation, and no public candidate list or verification material. This respects the visibility boundary of the original post and is not a technical limitation.

### The LLM Is a Convenience, Not an Arbiter

The target post body is sent to the model service only after the user explicitly requests parsing. The model fills only form content it can identify clearly, never receives authorization tokens, and does not participate in candidate selection, randomness, or the draw.

### One Bot per Deployment, Not an Application-Layer Federated Network

Each deployment uses a single Bot hosted on a fixed Mastodon instance while accepting organizers from other Mastodon instances through normal federation. Different communities may deploy their own Lucky Mastodon instances and independently manage their Bot, data, and operations. The system still separates the platform adapter from event domain logic to preserve a path for supporting other Fediverse platforms in the future. Lucky Mastodon deployments remain independent and are not connected to one another.

## Success Criteria

- An organizer can complete a common giveaway configuration in one web confirmation flow and receive a clear event notification.
- After a public result is published, a third party can inspect the frozen candidate list, understand whether a randomness source was used, and independently reproduce the result from the published inputs and selection rules.
- A private event does not accidentally expose participants, candidate lists, or management links.
- When authorization, target-post access, an external API, or post publication fails, the system does not redraw or fabricate success and presents the correct status to the organizer.
- A single-host Docker Compose deployment can run continuously and, after a process or network interruption, automatically reconnect, recover missed notifications, and resume work.
- Every user-visible frontend string and Bot message is served from the predefined `zh-CN` localization resources rather than hard-coded in implementation logic.

## Future Directions

- Persistent user-level authorization, with corresponding authorization review and revocation controls.
- English and additional locales for the interface and Bot messages, together with timezone-friendly names.
- Adapters for additional Fediverse platforms.
- More complete winner notification strategies for private events.
- An administrator operations dashboard, dispute handling, and audit views.
- After product value is validated, evaluate lower-latency event ingestion without sacrificing low operational overhead.
