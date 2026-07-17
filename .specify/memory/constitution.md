<!--
Sync Impact Report
Version change: template placeholder -> 1.0.0
Modified principles:
- Placeholder Principle 1 -> Community-Owned Self-Hosting
- Placeholder Principle 2 -> Transparent and Privacy-Preserving Fediverse Behavior
- Placeholder Principle 3 -> Automated Verification as a Release Contract
- Placeholder Principle 4 -> Explicit Architecture Boundaries
- Placeholder Principle 5 -> Agent- and Contributor-Friendly Maintainability
Added sections:
- Open Source and Runtime Constraints
- Development Workflow and Quality Gates
Removed sections:
- Placeholder Section 2
- Placeholder Section 3
Templates requiring updates:
- .specify/templates/plan-template.md: updated
- .specify/templates/spec-template.md: updated
- .specify/templates/tasks-template.md: updated
- .specify/templates/commands/: not present
Follow-up TODOs: none
-->
# Lucky Mastodon Constitution

## Core Principles

### I. Community-Owned Self-Hosting
Lucky Mastodon MUST remain open, forkable, and practical for independent
Fediverse communities to host. The baseline deployment MUST use documented
single-host Docker Compose with PostgreSQL and MUST NOT require a specific cloud
platform, hosted service, or proprietary control plane. Features MUST preserve
the ability for one deployment to bind one Bot account, own its data, and
upgrade from public source without private operational knowledge.

Rationale: the project exists for community use, contribution, and maintenance,
not as a centrally operated service.

### II. Transparent and Privacy-Preserving Fediverse Behavior
Public giveaway behavior MUST be explainable from frozen inputs, published
rules, and versioned selection logic. Private events MUST NOT expose candidate
lists, management links, authorization material, or verification data beyond
their organizer-scoped views and notifications. User-visible frontend text and
Bot messages MUST resolve through localization resources, and domain logic MUST
return stable codes rather than localized presentation text.

Rationale: Fediverse users need trust in public draws and strong privacy
boundaries for private posts and organizer credentials.

### III. Automated Verification as a Release Contract
Behavior-changing work MUST include automated verification at the lowest layer
that proves the behavior, unless the feature specification records an explicit
exception and reviewer acceptance. Deterministic unit, integration, coverage,
static, accessibility, and isolated Compose system checks are release gates
within their documented scope. CI and ordinary automated tests MUST NOT contact
real Mastodon, drand, LLM services, developer databases, developer `.env` files,
or persistent Compose volumes.

Rationale: the project targets low-maintenance community operation, so quality
must be enforced by repeatable tests rather than tribal knowledge.

### IV. Explicit Architecture Boundaries
Lucky Mastodon MUST remain one npm-workspaces application with one lockfile,
one application version, and one release lifecycle. Apps may import shared
packages; shared packages MUST NOT import apps, and package dependencies MUST
remain explicit and acyclic. Exactly one Worker process is supported per
deployment. PostgreSQL remains the persistence semantics used for integration
and system validation; SQLite or in-memory substitutes MUST NOT replace it where
database behavior matters.

Rationale: clear ownership boundaries keep the codebase understandable for
contributors and prevent mixed-version or multi-worker failure modes.

### V. Agent- and Contributor-Friendly Maintainability
Every meaningful change MUST keep the relevant product, technical, testing,
operations, and component guidance current in the same change. Code MUST favor
small, direct, documented ownership over broad generic utilities. Operational
procedures MUST be discoverable in repository documentation, and features MUST
include enough diagnostics, failure states, and retry boundaries for future
maintainers and coding agents to inspect problems without private context.

Rationale: future community contributors and AI agents need a workspace that is
safe to navigate, easy to verify, and hard to misunderstand.

## Open Source and Runtime Constraints

Lucky Mastodon is governed as an open-source Fediverse application. Repository
structure, licensing, documentation, and deployment contracts MUST support
forking, independent hosting, and community review. New dependencies MUST be
owned by the workspace that imports them, and runtime dependencies MUST NOT be
hidden in the root package.

The standard runtime contract is a matched web image, Worker image, and
PostgreSQL service built from the same source revision and application version.
Deployments MUST NOT mix web and Worker versions. Compose health checks remain
process-liveness checks until implemented application readiness semantics
exist.

External services are treated as boundaries. Mastodon, drand, and LLM provider
behavior MUST be isolated behind project-owned adapters before business logic
depends on them. Tests use deterministic fakes or local test services according
to the testing guide; live compatibility validation remains a documented manual
release activity.

## Development Workflow and Quality Gates

Feature specifications MUST identify privacy, authorization, federation,
localization, reliability, failure handling, testing, documentation, and
operations impact where relevant. Implementation plans MUST record the actual
repository paths touched and must pass the Constitution Check before design work
continues.

Task plans MUST include automated test tasks for behavior changes unless an
explicit exception is carried from the specification. Tasks MUST also include
localization catalog updates for user-visible copy, documentation updates for
changed behavior or procedures, and operations updates for deployment,
healthcheck, migration, recovery, or environment changes.

Before merging or release, changes MUST run the smallest validation set that
covers their risk. Static checks are required for repository contracts. Unit,
integration, coverage, and Compose system tests are required when the changed
surface falls within those suites. Failures MUST be fixed or explicitly
documented with the accepted residual risk.

## Governance

This constitution supersedes conflicting local practice, generated templates,
and informal workflow notes. Product behavior remains authoritative in
`doc/init/spec.md`; product intent and trade-offs remain authoritative in
`doc/init/prd.md`; technical boundaries remain authoritative in
`doc/init/tech.md`; testing contracts remain authoritative in `doc/testing.md`.
When those documents and this constitution diverge, the change that introduced
the divergence MUST update the relevant authority or record a governance
exception before implementation proceeds.

Amendments require a written change to this file, a Sync Impact Report, and
updates to affected spec-kit templates and repository guidance. Versioning uses
semantic versioning: MAJOR for incompatible principle removals or redefinitions,
MINOR for new principles or materially expanded governance, and PATCH for
clarifications that do not change obligations.

Plans, specs, tasks, reviews, and releases MUST check constitution compliance.
Any justified violation MUST be recorded in the relevant plan's Complexity
Tracking section with the rejected simpler alternative and the validation used
to control the risk.

**Version**: 1.0.0 | **Ratified**: 2026-07-17 | **Last Amended**: 2026-07-17
