# Model Service Contract

## Protocol Boundary

The web application calls one hoster-configured OpenAI-compatible Chat
Completions service through AI SDK Core and `@ai-sdk/openai-compatible`. One
organizer action produces at most one non-streaming outbound request:

- structured output uses a project-owned JSON Schema;
- automatic SDK retries are disabled (`maxRetries: 0`);
- the configured request timeout bounds the call;
- tools, telemetry, streaming, and media inputs are disabled;
- response-token output is bounded for the small object;
- redirects are not followed.

Compatibility means the selected endpoint/model supports Chat Completions and
JSON Schema structured output. Arbitrary provider-native protocols are not
implied by provider neutrality.

## Permitted Input

The prompt contains exactly two separately delimited, plain-text source values:

```text
contentWarning: normalized target-post content warning
visibleBody: normalized visible target-post body
```

Both are explicitly untrusted source text. Normalization removes markup and
the Bot mention while preserving human-readable text. Empty values are
allowed. No other target-post or organizer data is sent.

In particular, input excludes publication time, current draft values, media,
media descriptions, URLs inferred from metadata, account details, interaction
data, creation tokens, sessions, OAuth material, and provider credentials.
Publication time and selected timezone remain local inputs to semantic deadline
resolution after the model returns.

## Structured Output

The provider must return one object with exactly these four proposal members:

| Member | Candidate | Disposition |
| --- | --- | --- |
| `title` | nullable string | `explicit`, `absent`, or `ambiguous` |
| `deadline` | nullable normalized deadline instruction | `explicit`, `absent`, or `ambiguous` |
| `winnerCount` | nullable integer | `explicit`, `absent`, or `ambiguous` |
| `timezone` | nullable IANA timezone identifier or unambiguous place expression | `explicit`, `absent`, or `ambiguous` |

Only an `explicit` candidate advances to project-owned semantic validation.
Schema validation rejects extra action fields and wrong types. Semantic
validation then enforces title length, winner range, supported timezone,
publication-relative deadline interpretation, strict civil-time resolution,
and the minimum future deadline. Numeric model confidence is not used as an
authorization or validity signal.

`deadline` is a discriminated union, not unrestricted prose:

- `absolute_local`: complete local calendar date and local time stated in the
  source;
- `elapsed_from_publication`: bounded duration components;
- `calendar_from_publication`: bounded calendar-offset components and optional
  stated local time;
- `next_weekday`: stated weekday and local time.

The union contains no provider-computed instant. Unsupported, incomplete, or
internally inconsistent forms fail semantic validation and leave the draft
deadline unchanged.

The adapter returns only validated candidate data and project-owned status. It
does not return raw generated text, usage records, provider metadata, headers,
or error bodies.

The production prompt builder and structured-output schema expose stable
version identifiers for compatibility evaluation. The opt-in evaluator imports
those exact production definitions rather than maintaining a separate prompt or
schema, and reports their versions together with the configured model and
fixture version.

## Outcome Classification

Successful transport and schema validation are classified after semantic
filtering:

| Outcome | Meaning |
| --- | --- |
| `full` | Every model-eligible field has a usable explicit proposal. |
| `partial` | At least one field is usable and at least one is absent, ambiguous, unsupported, or invalid. |
| `no_usable_value` | No field can safely update the draft. |

Failures use stable codes:

| Code | Meaning |
| --- | --- |
| `timeout` | The bounded call expired or was aborted at its timeout boundary. |
| `rate_limited` | The provider rejected the request for rate or quota reasons. |
| `provider_auth_failed` | The provider rejected the configured credential. |
| `provider_unavailable` | Network failure or provider server failure. |
| `request_rejected` | Model/schema incompatibility or another non-auth provider rejection. |
| `invalid_output` | Structured output was missing, malformed, or schema-invalid. |
| `failed` | Unclassified safe fallback. |

Raw SDK errors are mapped immediately and discarded because they may embed
request or response content. Every failure preserves the draft and consumes an
already reserved attempt.

## Deterministic External Fake

The existing external-fakes process exposes a compatible
`POST /chat/completions` route plus test-control routes that select one response
scenario:

- complete valid object;
- partial object;
- no usable candidates;
- malformed/schema-invalid response;
- authentication, rate-limit, client-rejection, or server failure;
- configurable delayed response for active and timed-out cases.

The fake validates request method, compatible envelope, absence of tools/media,
and presence of the two permitted delimited values. It may retain counters and
scenario names, but must not retain the authorization header or submitted post
text. Tests assert privacy through validation failures/counters rather than a
content-recording endpoint.
