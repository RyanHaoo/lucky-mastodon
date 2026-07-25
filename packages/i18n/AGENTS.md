# Internationalization Package Guide

This guide applies to `packages/i18n` after the repository-level and shared-package guides.

## Catalog Layout

Catalogs are locale-first and then split by consumer:

```text
messages/<locale>/common.json
messages/<locale>/web.json
messages/<locale>/worker.json
```

- `common.json` contains messages genuinely shared across consumers.
- `web.json` contains browser and web-request copy.
- `worker.json` contains Worker-originated Bot publications and feedback.

## Package Rules

- Export framework-neutral locale configuration, catalog accessors, and message types.
- Keep message keys and namespaces stable, descriptive, and in English. Store translated user-visible values in the catalogs.
- Every supported locale must provide the same catalog shape for each consumer. Update message types and shape validation when the structure changes.
- When adding a locale, register it in the locale configuration and add all required `common`, `web`, and `worker` catalogs.
- Keep `next-intl` integration, routing, navigation wrappers, request configuration, and module augmentation in `apps/web`.
- Do not add dependencies on Next.js, React, Express, or other application frameworks.
- Domain code should return structured codes and data; applications select and render localized messages at their boundaries.
- Eligibility catalogs define favorite, boost, and reply labels plus one shared
  inclusive-OR formatter contract used by public web details and Worker Bot
  announcements. Canonical rule ordering belongs to domain data, not translated
  copy; even a single rule must remain explicit.
- Instance compatibility, identity, denial, renewal, retry-exhaustion, and
  cleanup states map stable content-free codes to catalog keys. Copy must not
  expose origins, provisioning kinds, provider errors, tokens, callbacks, block
  data, or raw API responses, and must not present local/remote product modes.
- Availability copy describes only what the user can observe and what action is
  available: delayed delivery, safe retry, reauthorization, resumed freezing,
  or terminal publication failure. Never render retry counts, queue names,
  recovery-family identifiers, HTTP diagnostics, or ambiguous-write internals.
- Keep timezone exemplar-city data pinned to a numbered Unicode CLDR release.
  When refreshing it, reproduce the extraction documented in
  `THIRD_PARTY_NOTICES.md`, update the pinned version and copyright notice, keep
  deterministic identifier ordering, and preserve the complete Unicode-3.0
  license notice.

Run the package check from the repository root:

```powershell
npm run typecheck --workspace @lucky-mastodon/i18n
```
