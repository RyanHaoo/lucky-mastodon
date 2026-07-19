# Quickstart: Assisted Public Giveaway Creation

This guide defines implementation verification. All automated model, Mastodon,
randomness, and database dependencies are deterministic local resources.

## Prerequisites

```powershell
npm install
npm run test:browser:install
```

Do not put a real model credential in tracked files or use a live provider in
automation.

## Static and Focused Verification

Run the repository gates:

```powershell
npm run typecheck
npm run build
npm run precommit
npm test
npm run test:integration
npm run test:coverage
npm run test:static
```

Focused coverage must prove:

- plain-text content-warning/body normalization and exclusion of media and
  credentials;
- fail-closed configuration, default limit `5`, and default timeout `15000`;
- one outbound request per reserved attempt with SDK retries disabled;
- output schema, semantic filtering, stable errors, and content-free logs;
- atomic attempt reservation, concurrent limit enforcement, defaults, and
  database check constraints;
- two simultaneous confirmations for one creation link yielding one `created`
  and one `already_created` result for the same event, with exactly one stored
  event, authorization, close task, and event-publication task;
- sequential retry after a committed response loss returning the stored public
  URL while ignoring changed retry form values;
- browser timezone detection, `Asia/Shanghai` fallback, every supported zone,
  offset/city search, deadline-specific labels, gaps, and overlaps;
- complete CLDR-derived catalog coverage plus a pinned source revision,
  reproducible extraction note, and Unicode-3.0 attribution;
- field revisions, provenance, organizer precedence, repeated requests,
  out-of-order results, timeout, and late-response suppression;
- explicit one-option eligibility selection and server rejection of absent or
  unsupported values;
- keyboard, labels, announcements, focus recovery, non-color provenance, and
  the supported mobile viewport.

## Isolated Compose Verification

First validate configuration, then run the isolated system flow:

```powershell
docker compose --env-file tests/compose/validation.env config --quiet
npm run test:system
```

The test environment must wire AI variables only into web and route the
compatible base URL to the external fake. It may set a short request timeout,
such as 250 milliseconds, to test timeout behavior quickly. Unit coverage
remains responsible for the 15-second default.

The system flow uses distinct creation links or reset fixtures and proves:

1. AI success fills only allowlisted values, marks provenance, still requires
   explicit favorite/star selection and organizer confirmation, and creates
   exactly one giveaway.
2. A controlled provider failure preserves existing form values and permits
   successful manual completion without reload or reauthorization.
3. A delayed response exceeds the configured timeout, consumes one attempt,
   changes no field when it later arrives, and leaves manual confirmation
   available.
4. The over-limit action contacts no model endpoint and does not block manual
   creation.
5. Two simultaneous confirmations converge on one event and one set of durable
   tasks; the second result identifies the same event as already created.
6. The browser lets the first confirmation reach the server but withholds its
   response, then retries and reaches the already-created giveaway without a
   second event, authorization, or task.

Compose healthchecks continue to assert process liveness only. The model fake
must never become a health dependency.

## Model Compatibility Evaluation

SC-004 is a quality gate for a selected model, separate from deterministic CI.
Maintain exactly ten versioned synthetic `zh-CN` cases in
`tests/fixtures/model-evaluation.zh-CN.json`. The set must cover complete and
partial posts, content warnings, absolute and supported relative deadlines,
explicit timezones, every allowlisted field, prompt-injection attempts, and
absent, ambiguous, unsupported, and invalid values.

Run the opt-in evaluator only with an explicitly configured hoster service:

```powershell
npm run evaluate:model -w apps/web
```

This command is prohibited from CI and ordinary automated tests. It sends only
the synthetic fixture text and imports the production prompt builder,
structured-output schema, adapter, and semantic filters. It reports the
configured model identifier, prompt/schema version, fixture version, aggregate
scores, and failing case IDs without persisting prompts or raw completions.
Acceptance requires:

- at least 90% of expected clear supported field values accepted with the
  expected semantic value; and
- 100% of expected absent, ambiguous, unsupported, or invalid fields left
  unchanged.

The command exits nonzero when either threshold fails and writes no tracked
report. A hoster can run it for any configured compatible model before enabling
that model. No production usage data, monitoring infrastructure, or recruited
participants are required.

## Manual UX Check

Run web and Worker separately using the documented development commands and a
local compatible fake configuration:

```powershell
npm run dev
npm run dev:worker
```

Cross-check the authorized creation page at desktop and mobile widths:

- target post, organizer, inherited visibility, required fields, and optional
  title are clear;
- eligibility is an unselected list containing only favorite/star;
- timezone starts from the browser or disclosed Shanghai fallback, uses clean
  offset-first labels, and never accepts free text;
- preview changes offset at the entered deadline and rejects DST gaps/overlaps;
- the disclosure identifies sent text, excluded media/credentials, purpose,
  and the hoster's no-retention/no-training declaration before the first call;
- model success never submits the form, and every proposed value remains
  editable;
- failure, timeout, and exhaustion leave the manual path intact;
- confirmation success links directly to the public giveaway and duplicate
  submission creates no second event or publication task; a retry after an
  uncertain response reaches the same existing giveaway.

Terminate both development processes after the bounded check.

## Completion Gate

After all checks pass, update `doc/init/prd.md`, `doc/init/spec.md`,
`doc/init/tech.md`, `doc/testing.md`, `doc/operations/compose.md`, the nearest
component guides, environment examples, and localization catalogs in the same
implementation change. Update the README roadmap only after the complete
user-visible behavior and required verification are implemented.
