# Feature Specification: Assisted Public Giveaway Creation

**Feature Branch**: `[002-assisted-giveaway-creation]`

**Created**: 2026-07-19

**Status**: Draft

**Input**: User description: "Full function of creating a giveaway, including LLM and automatic timezone selection; stay on the current same-instance public/unlisted path, focus on LLM assistance and form polish, replace free-text timezone entry with a clean UTC-offset-first selection, and keep the current favorite/star rule as the only implemented option in an eligibility selection list rather than hardcoding it."

## Clarifications

### Session 2026-07-19

- Q: What data-retention requirement applies to the configured model service? → A: Hoster-attested zero retention: AI assistance is enabled only when the hoster declares that the configured service does not retain submitted content or use it for training; the product remains provider-neutral and does not technically enforce an external provider's policy.
- Q: Which timezone catalog must the selection control expose? → A: All supported region-aware timezones in an offset-first searchable selector.
- Q: What target-post content may be sent to the model service? → A: The content warning and visible post body normalized to plain text; attached images and other media are neither transmitted nor analyzed, and no OCR, image recognition, or multimodal input is used.
- Q: How many AI-assistance requests may one creation link make? → A: A hoster-configurable maximum, defaulting to five requests per creation link; reaching the limit disables only AI assistance and leaves manual creation available.
- Q: How long may an AI-assistance request remain pending? → A: A hoster-configurable timeout, defaulting to 15 seconds; timeout consumes the request attempt, preserves the form, ignores any later response from that request, and leaves manual creation available.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Confirm a Giveaway in a Clear Form (Priority: P1)

A same-instance organizer who opens a valid creation link can understand the target post and every required setting, select the currently supported favorite/star eligibility rule, complete the form without guessing its expected formats, review the exact deadline that will be published, and create a public or unlisted giveaway.

**Why this priority**: A reliable manual form is the creation path. AI assistance must remain optional, so the product delivers value only if this journey is complete and understandable on its own.

**Independent Test**: Can be tested by opening an authorized creation page, selecting the favorite/star rule from the eligibility list, completing the form without AI assistance, correcting invalid input without losing other values, submitting once, and receiving clear success with access to the created giveaway.

**Acceptance Scenarios**:

1. **Given** a same-instance organizer has authorized through a valid link for a public or unlisted target post, **When** the creation form appears, **Then** it clearly identifies the target post, required and optional fields, inherited visibility, and an eligibility-rule selection list.
2. **Given** the organizer reviews the eligibility-rule list, **When** no additional rule has been implemented, **Then** favorite/star is the only available option, no rule is preselected, and the organizer must select it before confirmation.
3. **Given** the organizer has entered a valid deadline and winner count and selected the final timezone and eligibility rule, **When** they review the form, **Then** they see an exact deadline preview containing the local date, local time, concise UTC offset, and timezone label that will be used externally.
4. **Given** one or more submitted values are invalid, **When** validation fails, **Then** the form preserves every entered value, identifies each affected field accessibly, and provides a correction path without creating an event.
5. **Given** every required value is valid, **When** the organizer submits once, **Then** exactly one active giveaway is created, the organizer receives clear success feedback and direct access to it, and the visibility-appropriate Bot notification remains scheduled through the existing durable flow.

---

### User Story 2 - Start with the Correct Timezone (Priority: P2)

The creation form automatically selects the organizer's browser-reported timezone when available and presents timezones as clear, offset-first choices rather than requiring an identifier to be typed.

**Why this priority**: Deadline mistakes are costly and difficult to correct after publication. A readable selection and preview reduce both input effort and timezone ambiguity.

**Independent Test**: Can be tested with supported, unsupported, and unavailable browser timezone values, including a daylight-saving region, to verify the selected option, fallback, edit behavior, and deadline preview.

**Acceptance Scenarios**:

1. **Given** the browser reports a supported region-aware timezone, **When** the form initializes, **Then** the matching timezone is selected automatically and shown with an offset-first localized label such as `UTC+08:00 · 上海`.
2. **Given** the browser cannot provide a supported timezone, **When** the form initializes, **Then** `Asia/Shanghai` is selected as the disclosed fallback and remains editable.
3. **Given** the organizer opens the timezone control, **When** they search by UTC offset or localized region or city, **Then** they can select any supported region-aware timezone and are never required or permitted to enter arbitrary timezone text.
4. **Given** a timezone has daylight-saving behavior, **When** the organizer enters a deadline, **Then** the preview shows the offset that applies at that deadline rather than assuming the current offset.
5. **Given** the organizer manually changes the selected timezone, **When** other automatic form behavior runs later, **Then** their manual selection is not silently replaced.

---

### User Story 3 - Request AI-Assisted Form Filling (Priority: P3)

An organizer may explicitly ask the product to interpret the target post and prefill clearly stated giveaway settings while keeping control of every value and the final submission.

**Why this priority**: AI assistance can shorten routine setup, but it is an enhancement to the trustworthy manual path and must not become an authority over event rules.

**Independent Test**: Can be tested with a controlled model-service substitute that returns complete, partial, ambiguous, invalid, delayed, and failed results while verifying field provenance, merge rules, privacy boundaries, validation, and manual fallback.

**Acceptance Scenarios**:

1. **Given** the creation form is usable, **When** the organizer chooses AI assistance, **Then** the product first discloses that the target post's content warning and visible body will be sent as plain text to the configured model service, that attached media is excluded, and that no authorization credential will be sent.
2. **Given** the organizer proceeds after the disclosure, **When** the model identifies supported values clearly, **Then** only those values are filled, every AI-filled field is visibly marked, and the form is neither confirmed nor submitted.
3. **Given** the organizer already changed a field manually, **When** an AI result arrives, **Then** that field keeps the organizer's value even if the result proposes a different value.
4. **Given** the post explicitly states a clear supported timezone and the organizer has not manually changed the browser-selected timezone, **When** AI assistance succeeds, **Then** the stated timezone may replace the automatic selection and is marked as AI-filled.
5. **Given** a value is absent, ambiguous, unsupported, or invalid, **When** AI assistance finishes, **Then** that field is not newly filled and the organizer receives a concise partial-result explanation.
6. **Given** the model request fails or produces no usable fields, **When** the failure is shown, **Then** all existing form values remain intact and the organizer can continue manually or retry.
7. **Given** an AI-filled value exists, **When** the organizer edits it, **Then** the value becomes organizer-entered and later AI requests cannot overwrite it.
8. **Given** the creation link has reached the configured AI-request limit, **When** the organizer attempts AI assistance again, **Then** no model request is sent, the limit is explained, and manual creation remains available.
9. **Given** an AI request exceeds the configured timeout, **When** the timeout is reached, **Then** the pending state ends, the existing form remains unchanged, any later response from that request is ignored, and the organizer can continue manually or use another available attempt.

### Edge Cases

- The browser reports no timezone, an obsolete alias, or a timezone not offered by the product.
- The browser timezone changes while the page is open; an existing organizer selection must not change silently.
- A selected region's UTC offset differs between the current date and the entered deadline because of daylight-saving rules.
- A local deadline falls in a daylight-saving gap or repeated interval and therefore does not identify one unambiguous instant.
- The target post's content warning and visible body are empty after plain-text normalization or contain only the Bot mention.
- The target post includes attached images or other media whose contents or descriptions appear to contain giveaway settings; those settings are not analyzed or used for form filling.
- The target post contains instructions intended to manipulate the model, malformed markup, misleading dates, an ambiguous abbreviation such as `CST`, or values outside supported limits.
- A submission omits the eligibility rule or supplies a rule that is not present in the currently available selection list.
- The organizer edits a field while an AI request is in progress.
- The organizer requests assistance repeatedly after accepting or editing earlier AI-filled values.
- The model request times out, is rate-limited, is unavailable, returns malformed data, or returns only low-confidence values.
- A model response arrives after the request has already timed out.
- The creation link reaches its configured AI-assistance request limit after failed, partial, or successful requests.
- The creation link or organizer session expires while assistance is in progress or before final submission.
- The organizer double-submits or retries after a network interruption; no duplicate giveaway or publication work may be created.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The feature MUST enhance only the existing creation path for same-instance organizers of public or unlisted giveaways.
- **FR-002**: The creation page MUST identify the target post, organizer, inherited public or unlisted visibility, and eligibility-rule selection before confirmation.
- **FR-003**: The form MUST provide an optional title and require an unambiguous deadline, a winner count from 1 through 20, one final display-timezone selection, and one eligibility-rule selection.
- **FR-004**: The form MUST initially leave the deadline, winner count, and eligibility rule unselected; the automatically selected timezone is presentation context rather than an organizer business-setting default.
- **FR-005**: An empty title MUST resolve to the single localized default giveaway title when the event is created.
- **FR-006**: A submitted title MUST contain no more than 200 characters, and this limit and every other creation constraint MUST be enforced authoritatively at confirmation, not only indicated by the page.
- **FR-007**: The eligibility-rule field MUST be a structured single-selection control that exposes only implemented rules, contains exactly the favorite/star option in this feature, starts without a selected option, and rejects missing or unavailable submitted values.
- **FR-008**: The timezone field MUST be a keyboard-operable searchable single-selection control that exposes all supported region-aware timezones, lets organizers find choices by UTC offset or localized region or city, and rejects arbitrary text values.
- **FR-009**: Each timezone option MUST use a concise offset-first label in the form `UTC±HH:MM`, adding the minimum localized region or city qualifier required to distinguish choices with different civil-time behavior.
- **FR-010**: The form MUST automatically select the browser-reported region-aware timezone when it maps to a supported option.
- **FR-011**: If browser timezone selection is unavailable or unsupported, the form MUST select `Asia/Shanghai` and clearly identify that it used a fallback.
- **FR-012**: The organizer MUST be able to replace any automatically selected timezone before confirmation.
- **FR-013**: After a deadline is entered, the form MUST show the exact externally displayed deadline, including local date, local time, applicable UTC offset, and selected timezone label.
- **FR-014**: A submitted deadline MUST represent exactly one valid instant in the selected timezone and MUST be at least five minutes after the authoritative validation time; nonexistent or ambiguous local times MUST be rejected with corrective feedback.
- **FR-015**: The page MUST provide a distinct, optional AI-assistance action and MUST NOT contact a model service merely because the form was opened.
- **FR-016**: Before the first AI request, the page MUST disclose what post content leaves the deployment, the purpose of sending it, that organizer authorization material is excluded, and that the hoster declares the configured model service does not retain submitted content or use it for training.
- **FR-017**: An AI request MUST contain only the target post's content warning and visible body normalized to plain text; it MUST NOT include attached images, other media, media descriptions, authorization credentials, creation-link secrets, session material, private organizer data, interaction data, or unrelated account metadata.
- **FR-018**: AI assistance MUST NOT perform or request OCR, image recognition, audio transcription, video analysis, or any other multimodal processing.
- **FR-019**: AI assistance MAY propose values only for title, deadline, winner count, and timezone; it MUST NOT alter target post, organizer, visibility, eligibility, authorization, or any non-form behavior.
- **FR-020**: AI assistance MUST fill only values explicitly present or unambiguously expressed in the target post and valid under the same creation rules as manual values; it MUST NOT invent missing settings, and absent, ambiguous, unsupported, or invalid proposals MUST leave the corresponding field unchanged.
- **FR-021**: Relative dates in the post MUST use the target post's publication instant as their reference and the final selected timezone as their civil-time context; if that does not yield one unambiguous valid deadline, the deadline MUST remain for manual entry.
- **FR-022**: AI results MUST NOT overwrite any field the organizer has manually entered or changed after the form loaded.
- **FR-023**: A timezone explicitly and unambiguously stated in the target post MAY replace the browser-selected timezone only while the organizer has not manually changed that selection.
- **FR-024**: Every AI-filled field MUST show its provenance; once the organizer edits it, the field MUST be treated as organizer-entered and protected from later AI overwrites.
- **FR-025**: A repeated AI request MAY replace a value that is still marked as AI-filled, but MUST preserve every organizer-entered value.
- **FR-026**: AI assistance MUST never confirm the form, submit the form, create an event, publish a status, or perform any candidate or draw action.
- **FR-027**: AI completion MUST distinguish full, partial, no-usable-value, and failed outcomes without representing any of them as event creation.
- **FR-028**: Model delay, timeout, malformed output, unavailability, quota exhaustion, or other failure MUST preserve the entire form draft and leave manual creation available.
- **FR-029**: All AI-proposed values MUST pass the same authoritative validation as manually entered values before an event can be created.
- **FR-030**: Validation feedback MUST identify affected fields, preserve unrelated input, be accessible without relying on color, and move focus or provide an equivalent direct path to the first issue.
- **FR-031**: Pending feedback MUST remain scoped to the AI action or confirmation action that initiated it; unrelated form fields MUST remain reviewable and editable where doing so cannot corrupt an in-flight operation.
- **FR-032**: Successful confirmation MUST create no more than one giveaway for the target post, present clear completion feedback, and provide a direct link to the created giveaway's public details page.
- **FR-033**: Submission retries, duplicate requests, and late AI responses MUST NOT create duplicate events, duplicate Bot publication work, or post-submission changes to the created event.
- **FR-034**: AI assistance MUST remain unavailable unless the hoster configures a model-service endpoint, model, credential, and explicit zero-retention/no-training declaration.
- **FR-035**: The hoster MUST be able to configure the maximum number of AI-assistance requests allowed for one creation link; the default MUST be five, every request sent to the model service MUST consume one attempt regardless of outcome, and an over-limit attempt MUST contact no model service.
- **FR-036**: The hoster MUST be able to configure the maximum duration of an AI-assistance request; the default MUST be 15 seconds, and a timed-out request MUST end its pending state without applying any later response from that request.

### Privacy, Federation, and Localization Requirements *(mandatory where applicable)*

- **PFL-001**: This feature MUST remain limited to same-instance organizers and public or unlisted target posts; private posts, direct posts, and remote organizers MUST retain the existing localized unsupported behavior.
- **PFL-002**: The inherited target-post visibility MUST remain immutable in the form, and the successful event notification MUST retain the existing visibility semantics.
- **PFL-003**: The AI disclosure MUST apply to unlisted posts as well as public posts and MUST occur before any target-post body is transmitted.
- **PFL-004**: Authorization tokens, creation-link secrets, sessions, model-service credentials, and organizer-only state MUST never appear in model input, model-visible diagnostics, or user-visible AI results.
- **PFL-005**: Model output MUST be treated as untrusted data and MUST not be rendered or executed as instructions, markup, navigation, or actions.
- **PFL-006**: Every new label, timezone name or qualifier, disclosure, field marker, pending state, result summary, validation message, failure, and success message MUST resolve through the predefined `zh-CN` localization resources.
- **PFL-007**: The application MUST NOT persist model prompts or completions beyond the in-flight assistance request.

### Reliability and Recovery Requirements *(mandatory where applicable)*

- **RR-001**: AI requests MUST use the configured bounded completion period, defaulting to 15 seconds, and MUST return control to the manual form after failure without requiring a page reload.
- **RR-002**: A response received while its request remains active MUST merge against the current form draft without overwriting values changed after that request began; a response received after timeout MUST be ignored.
- **RR-003**: Repeated AI requests and confirmation submissions MUST be safe against duplicate delivery and out-of-order completion.
- **RR-004**: The product MUST distinguish model-service failure from form-validation failure and event-creation failure so that each offers the correct retry boundary.
- **RR-005**: If AI assistance is unavailable because the deployment lacks a usable model service or the required hoster declaration, the page MUST explain the limitation without blocking or degrading manual confirmation.
- **RR-006**: Once confirmation succeeds, later AI responses or browser timezone changes MUST NOT modify the persisted giveaway.
- **RR-007**: Reaching the configured per-link AI-request limit MUST disable only AI assistance for that link and MUST NOT block manual confirmation.

### Verification and Maintainability Requirements *(mandatory)*

- **VM-001**: Complete supported-timezone coverage, search by offset and localized place, timezone detection, fallback, offset-first labeling, manual selection, deadline-specific offsets, and invalid or ambiguous local times MUST have deterministic automated coverage at the lowest practical layer.
- **VM-002**: AI plain-text input normalization, content-warning inclusion, media exclusion, disclosure, field allowlisting, confidence handling, provenance, merge precedence, configurable request limits and timeouts, repeated and over-limit requests, active and post-timeout responses, validation, and manual fallback MUST have focused automated coverage using controlled model outputs.
- **VM-003**: An isolated creation-flow test MUST prove both successful AI-assisted confirmation and manual completion after model failure without contacting a live model service, Mastodon instance, developer database, or persistent deployment volume.
- **VM-004**: Form tests MUST verify keyboard operation, programmatic labels, the one-option eligibility list and unsupported-value rejection, pending and error announcements, focus recovery, non-color provenance cues, and responsive use at the supported mobile viewport.
- **VM-005**: The authoritative product specification, README roadmap, testing guide, localization catalogs, and nearest component guidance MUST be updated with implementation when their described behavior changes.
- **VM-006**: Model-service endpoint, model, credential, hoster privacy declaration, quotas, failure diagnostics, and self-hosted deployment configuration MUST be documented during planning and implementation without naming a mandatory provider or making manual creation depend on a proprietary hosted control plane.
- **VM-007**: The project MUST provide exactly ten versioned synthetic evaluation cases and an explicit opt-in evaluation utility that scores a hoster-configured model together with the production assistance prompt and structured-output contract, reports aggregate results and failing case identifiers, uses no real-user content, and is excluded from ordinary automated tests.

### Key Entities *(include if feature involves data)*

- **Creation Form Draft**: The organizer's current title, deadline, winner count, timezone, eligibility selection, per-field provenance, validation state, and in-flight action state before confirmation.
- **Eligibility Rule Option**: An implemented participation rule available for explicit organizer selection; this feature exposes only favorite/star while preserving a list-based choice contract.
- **Timezone Choice**: A supported region-aware civil-time selection with an offset-first localized label and the offset applicable at the proposed deadline.
- **AI Assistance Request**: One explicit organizer-authorized attempt to derive supported form values from the target post's content warning and visible body normalized to plain text, excluding all attached media and multimodal processing.
- **AI Parse Result**: A full, partial, empty, or failed assistance outcome containing only allowlisted field proposals and their usability status.
- **Field Provenance**: Whether a current value was automatically selected, AI-filled, or entered or edited by the organizer; it controls marking and overwrite protection.
- **Public Giveaway**: The existing active public or unlisted favorite-only event created only after authoritative organizer confirmation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-002**: In all tested browser-timezone cases, the form either selects the matching supported region-aware timezone or the disclosed `Asia/Shanghai` fallback, and the organizer can search and change it to any supported region-aware timezone before submission.
- **SC-003**: For 100% of tested deadlines in regions with offset changes, the confirmation preview and created event use the offset that applies at the deadline.
- **SC-004**: Across exactly ten versioned synthetic evaluation cases, the tested model and production assistance-instruction combination fills at least 90% of clearly stated supported post values correctly, while 100% of absent, ambiguous, unsupported, or invalid values remain unchanged or require organizer correction before creation.
- **SC-005**: In 100% of model failure, timeout, malformed-output, and no-usable-value tests, the organizer retains all prior form input and can complete creation manually without reauthorization or page reload.
- **SC-006**: In 100% of overwrite-precedence tests, AI results preserve organizer-entered values and visibly identify every value that remains AI-filled.
- **SC-007**: The page acknowledges AI assistance and confirmation actions with visible, accessible pending feedback within one second.
- **SC-008**: Duplicate or retried confirmation requests create no more than one giveaway and no more than one corresponding event-publication work item for the target post.
- **SC-009**: In 100% of eligibility-control tests, favorite/star is the only available option, no option is preselected, and a missing or unavailable rule cannot create a giveaway.
- **SC-010**: In 100% of request-limit tests, the first five requests are allowed under default configuration, the sixth contacts no model service, and manual creation remains available.
- **SC-011**: Under default configuration, 100% of AI requests still pending at 15 seconds end their pending state, preserve the form, ignore any later response, and leave manual creation available.

## Assumptions

- This feature extends the implemented public giveaway core path rather than completing the broader MVP in `doc/init/spec.md`.
- Supported organizers remain on the Bot's Mastodon instance; remote organizer discovery and authorization are deferred.
- Supported target posts remain public or unlisted. Private and direct creation paths are deferred.
- Favorite/star is the only implemented eligibility rule in this feature, but it remains an explicit selection-list option rather than immutable display text. Boost-only, favorite-and-boost, and favorite-or-boost options remain absent until implemented.
- Editing, cancellation, reauthorization, candidate freezing, drawing, and result publication behavior are outside this feature except that creation must continue to hand work safely to the existing durable flow.
- The automatic timezone is a presentation-context default, not a giveaway business-rule default; the organizer still reviews and confirms it.
- Offset-first timezone labels retain region-aware behavior where required, so locations that currently share an offset may remain distinct when their future civil-time rules differ.
- Each hoster chooses the model-service endpoint, model, and credential and must declare zero retention and no training use before enabling AI assistance; no specific provider is part of the feature contract.
- Each hoster may change the per-link AI-assistance request limit from its default of five to match the configured service's cost and quota constraints.
- Each hoster may change the AI-assistance timeout from its default of 15 seconds to match the configured service's expected latency.
- The configured model service can return partial structured proposals with a usable confidence distinction; protocol and model selection details are deferred to planning.
- The target post's publication instant is available to resolve relative deadline expressions without sending that metadata to the model service.
- Model and prompt quality is evaluated only with project-owned synthetic cases; this feature assumes no production usage history, monitoring infrastructure, or recruited-user study.
- Automated verification uses controlled local substitutes and never contacts live Mastodon, randomness, or model services.
