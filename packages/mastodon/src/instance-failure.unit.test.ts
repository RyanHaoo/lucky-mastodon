import { describe, expect, it } from "vitest";
import {
  classifyInstanceOutcome,
  INSTANCE_FAILURE_CODES,
} from "./instance-failure.js";

describe("classifyInstanceOutcome", () => {
  it("classifies an explicit success", () => {
    expect(classifyInstanceOutcome({ outcome: "success" })).toEqual({
      classification: "success",
      code: INSTANCE_FAILURE_CODES.success,
    });
  });

  it.each([
    [{ name: "AbortError" }, INSTANCE_FAILURE_CODES.timeout],
    [new TypeError("transport detail"), INSTANCE_FAILURE_CODES.connection],
    [{ code: "ECONNRESET" }, INSTANCE_FAILURE_CODES.connection],
    [{ code: "ECONNREFUSED" }, INSTANCE_FAILURE_CODES.connection],
    [{ code: "ENOTFOUND" }, INSTANCE_FAILURE_CODES.connection],
    [{ code: "EAI_AGAIN" }, INSTANCE_FAILURE_CODES.connection],
    [{ code: "ETIMEDOUT" }, INSTANCE_FAILURE_CODES.timeout],
    [{ response: { status: 408 } }, INSTANCE_FAILURE_CODES.timeout],
    [{ response: { status: 425 } }, INSTANCE_FAILURE_CODES.serverUnavailable],
    [{ response: { status: 429 } }, INSTANCE_FAILURE_CODES.rateLimited],
    [{ response: { status: 500 } }, INSTANCE_FAILURE_CODES.serverUnavailable],
    [{ response: { status: 503 } }, INSTANCE_FAILURE_CODES.serverUnavailable],
  ])("classifies recoverable read failure %#", (error, code) => {
    expect(
      classifyInstanceOutcome({
        outcome: "failure",
        operation: "read",
        error,
      }),
    ).toMatchObject({ classification: "recoverable_definite", code });
  });

  it.each([
    [401, INSTANCE_FAILURE_CODES.authorizationInvalid],
    [403, INSTANCE_FAILURE_CODES.permissionDenied],
    [400, INSTANCE_FAILURE_CODES.requestInvalid],
    [404, INSTANCE_FAILURE_CODES.resourceMissing],
    [406, INSTANCE_FAILURE_CODES.incompatible],
    [409, INSTANCE_FAILURE_CODES.requestInvalid],
    [422, INSTANCE_FAILURE_CODES.requestInvalid],
  ])("classifies HTTP %i as permanent", (status, code) => {
    expect(
      classifyInstanceOutcome({
        outcome: "failure",
        operation: "read",
        error: { response: { status } },
      }),
    ).toEqual({ classification: "permanent", code });
  });

  it.each([
    ["remote_cross_origin_redirect", INSTANCE_FAILURE_CODES.unsafe],
    ["remote_destination_unsafe", INSTANCE_FAILURE_CODES.unsafe],
    ["remote_oauth_metadata_incompatible", INSTANCE_FAILURE_CODES.incompatible],
    ["remote_pkce_unsupported", INSTANCE_FAILURE_CODES.incompatible],
    ["remote_scope_unsupported", INSTANCE_FAILURE_CODES.incompatible],
    ["remote_author_mismatch", INSTANCE_FAILURE_CODES.identityMismatch],
    ["remote_status_mismatch", INSTANCE_FAILURE_CODES.identityMismatch],
    ["remote_response_too_large", INSTANCE_FAILURE_CODES.responseTooLarge],
    [
      "remote_oauth_scope_insufficient",
      INSTANCE_FAILURE_CODES.permissionDenied,
    ],
  ])("classifies guarded remote error %s as permanent", (remoteCode, code) => {
    expect(
      classifyInstanceOutcome({
        outcome: "failure",
        operation: "read",
        error: { code: remoteCode },
      }),
    ).toEqual({ classification: "permanent", code });
  });

  it("classifies malformed responses as permanent", () => {
    expect(
      classifyInstanceOutcome({
        outcome: "failure",
        operation: "read",
        error: new SyntaxError("provider body"),
      }),
    ).toEqual({
      classification: "permanent",
      code: INSTANCE_FAILURE_CODES.responseInvalid,
    });
  });

  it.each([
    { name: "AbortError" },
    new TypeError("connection reset"),
    { code: "ECONNRESET" },
    { response: { status: 503 } },
  ])(
    "classifies a recoverable write with an uncertain outcome as ambiguous %#",
    (error) => {
      expect(
        classifyInstanceOutcome({
          outcome: "failure",
          operation: "write",
          requestMayHaveSucceeded: true,
          error,
        }),
      ).toMatchObject({ classification: "recoverable_ambiguous" });
    },
  );

  it.each([408, 425, 429])(
    "keeps explicit HTTP %i write rejection definite",
    (status) => {
      expect(
        classifyInstanceOutcome({
          outcome: "failure",
          operation: "write",
          requestMayHaveSucceeded: true,
          error: { response: { status } },
        }),
      ).toMatchObject({ classification: "recoverable_definite" });
    },
  );

  it("keeps a write definite when it was not sent", () => {
    expect(
      classifyInstanceOutcome({
        outcome: "failure",
        operation: "write",
        requestMayHaveSucceeded: false,
        error: new TypeError("DNS failure"),
      }),
    ).toMatchObject({ classification: "recoverable_definite" });
  });

  it("parses delta-seconds Retry-After without exposing headers", () => {
    const now = new Date("2026-07-24T10:00:00.000Z");
    expect(
      classifyInstanceOutcome({
        outcome: "failure",
        operation: "read",
        now,
        error: {
          response: {
            status: 429,
            headers: { get: () => "120" },
          },
        },
      }),
    ).toEqual({
      classification: "recoverable_definite",
      code: INSTANCE_FAILURE_CODES.rateLimited,
      retryAfterAt: new Date("2026-07-24T10:02:00.000Z"),
    });
  });

  it("parses an HTTP-date Retry-After", () => {
    const now = new Date("2026-07-24T10:00:00.000Z");
    expect(
      classifyInstanceOutcome({
        outcome: "failure",
        operation: "read",
        now,
        retryAfter: "Fri, 24 Jul 2026 10:03:00 GMT",
        error: { response: { status: 503 } },
      }),
    ).toMatchObject({
      retryAfterAt: new Date("2026-07-24T10:03:00.000Z"),
    });
  });

  it.each([
    [{ status: 503 }, INSTANCE_FAILURE_CODES.serverUnavailable],
    [{ statusCode: 503 }, INSTANCE_FAILURE_CODES.serverUnavailable],
    [{ code: "ENETDOWN" }, INSTANCE_FAILURE_CODES.connection],
    [{ code: "EPIPE" }, INSTANCE_FAILURE_CODES.connection],
    [{ code: "unrecognized_transport_code" }, INSTANCE_FAILURE_CODES.unknown],
    [null, INSTANCE_FAILURE_CODES.unknown],
  ])("reads alternate transport failure shapes %#", (error, code) => {
    expect(
      classifyInstanceOutcome({
        outcome: "failure",
        operation: "read",
        error,
      }),
    ).toMatchObject({ code });
  });

  it.each([
    { response: { status: 429, headers: { "retry-after": "5" } } },
    { response: { status: 429, headers: { "Retry-After": "5" } } },
  ])("reads Retry-After from a plain header map %#", (error) => {
    const now = new Date("2026-07-24T10:00:00.000Z");
    expect(
      classifyInstanceOutcome({
        outcome: "failure",
        operation: "read",
        now,
        error,
      }),
    ).toMatchObject({
      retryAfterAt: new Date("2026-07-24T10:00:05.000Z"),
    });
  });

  it.each([
    { response: { status: 429 } },
    { response: { status: 429, headers: { get: () => null } } },
    { response: { status: 429, headers: { "retry-after": 5 } } },
  ])("ignores absent or non-string Retry-After headers %#", (error) => {
    expect(
      classifyInstanceOutcome({
        outcome: "failure",
        operation: "read",
        error,
      }),
    ).not.toHaveProperty("retryAfterAt");
  });

  it("ignores a numeric Retry-After outside the safe integer range", () => {
    expect(
      classifyInstanceOutcome({
        outcome: "failure",
        operation: "read",
        retryAfter: "999999999999999999999999999999999999",
        error: { status: 429 },
      }),
    ).not.toHaveProperty("retryAfterAt");
  });

  it.each(["", "-1", "1.5", "1e3", "not-a-date"])(
    "ignores invalid Retry-After value %#",
    (retryAfter) => {
      expect(
        classifyInstanceOutcome({
          outcome: "failure",
          operation: "read",
          retryAfter,
          error: { response: { status: 429 } },
        }),
      ).not.toHaveProperty("retryAfterAt");
    },
  );

  it("does not include raw provider details in its stable result", () => {
    const classification = classifyInstanceOutcome({
      outcome: "failure",
      operation: "read",
      error: new TypeError("secret host and token"),
    });

    expect(JSON.stringify(classification)).not.toContain("secret");
  });
});
