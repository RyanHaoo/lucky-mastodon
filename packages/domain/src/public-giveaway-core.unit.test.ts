import { describe, expect, it, vi } from "vitest";

import {
  buildCandidateSnapshotMaterial,
  buildWinnerSelectionMaterial,
  canonicalizeCandidates,
  createCandidateSnapshotDigest,
  createDrawRuleVersion,
  isRetryableRemoteCompatibilityCode,
  PUBLIC_GIVEAWAY_RESULT_CODES,
  PUBLIC_GIVEAWAY_STATES,
  REMOTE_COMPATIBILITY_CODES,
  selectDeterministicWinners,
  transitionPublicGiveawayState,
  validatePublicGiveawayDeadline,
  validateWinnerCount,
} from "./index.js";

describe("remote compatibility outcomes", () => {
  it("keeps security and compatibility outcomes content-free and stable", () => {
    expect(new Set(Object.values(REMOTE_COMPATIBILITY_CODES))).toEqual(
      new Set([
        "remote_app_registration_failed",
        "remote_author_mismatch",
        "remote_cross_origin_redirect",
        "remote_destination_unsafe",
        "remote_denied",
        "remote_oauth_metadata_incompatible",
        "remote_network_error",
        "remote_not_found",
        "remote_oauth_exchange_failed",
        "remote_oauth_scope_insufficient",
        "remote_origin_blocked",
        "remote_origin_invalid",
        "remote_pkce_unsupported",
        "remote_rate_limited",
        "remote_response_invalid",
        "remote_response_too_large",
        "remote_revocation_unconfirmed",
        "remote_scope_unsupported",
        "remote_server_error",
        "remote_status_mismatch",
        "remote_status_unavailable",
        "remote_timeout",
      ]),
    );
  });

  it.each([
    REMOTE_COMPATIBILITY_CODES.networkError,
    REMOTE_COMPATIBILITY_CODES.rateLimited,
    REMOTE_COMPATIBILITY_CODES.serverError,
    REMOTE_COMPATIBILITY_CODES.timeout,
  ])("classifies %s as retryable", (code) => {
    expect(isRetryableRemoteCompatibilityCode(code)).toBe(true);
  });

  it.each([
    REMOTE_COMPATIBILITY_CODES.authorMismatch,
    REMOTE_COMPATIBILITY_CODES.crossOriginRedirect,
    REMOTE_COMPATIBILITY_CODES.destinationUnsafe,
    REMOTE_COMPATIBILITY_CODES.originBlocked,
  ])("classifies %s as terminal", (code) => {
    expect(isRetryableRemoteCompatibilityCode(code)).toBe(false);
  });
});

describe("public giveaway lifecycle", () => {
  it("exposes every persisted event state", () => {
    expect(PUBLIC_GIVEAWAY_STATES).toEqual([
      "active",
      "freezing",
      "awaiting_randomness",
      "drawn",
      "result_published",
      "failed",
    ]);
  });

  it.each([
    ["active", "freezing"],
    ["freezing", "awaiting_randomness"],
    ["freezing", "drawn"],
    ["awaiting_randomness", "drawn"],
    ["drawn", "result_published"],
  ] as const)("allows %s -> %s", (currentState, nextState) => {
    expect(transitionPublicGiveawayState(currentState, nextState)).toEqual({
      ok: true,
      value: { state: nextState },
    });
  });

  it.each(["active", "freezing", "awaiting_randomness", "drawn"] as const)(
    "allows %s -> failed only with a structured failure code",
    (currentState) => {
      expect(
        transitionPublicGiveawayState(
          currentState,
          "failed",
          "external_service_unavailable",
        ),
      ).toEqual({
        ok: true,
        value: {
          state: "failed",
          failureCode: "external_service_unavailable",
        },
      });

      expect(transitionPublicGiveawayState(currentState, "failed")).toEqual({
        ok: false,
        code: PUBLIC_GIVEAWAY_RESULT_CODES.failureCodeRequired,
      });
    },
  );

  it.each([
    ["active", "drawn"],
    ["awaiting_randomness", "freezing"],
    ["result_published", "failed"],
    ["failed", "active"],
  ] as const)("rejects %s -> %s", (currentState, nextState) => {
    expect(transitionPublicGiveawayState(currentState, nextState)).toEqual({
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.invalidStateTransition,
    });
  });
});

describe("public giveaway configuration validation", () => {
  it("accepts a deadline exactly five minutes after validation", () => {
    const validationTime = new Date("2026-07-18T00:00:00.000Z");

    expect(
      validatePublicGiveawayDeadline(
        new Date("2026-07-18T00:05:00.000Z"),
        validationTime,
      ),
    ).toEqual({ ok: true });
  });

  it("rejects invalid or early deadlines with structured codes", () => {
    const validationTime = new Date("2026-07-18T00:00:00.000Z");

    expect(
      validatePublicGiveawayDeadline(
        new Date("2026-07-18T00:04:59.999Z"),
        validationTime,
      ),
    ).toEqual({
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.deadlineTooSoon,
    });
    expect(
      validatePublicGiveawayDeadline(new Date(Number.NaN), validationTime),
    ).toEqual({
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.invalidDeadline,
    });
  });

  it.each([1, 20])("accepts winner count %i", (winnerCount) => {
    expect(validateWinnerCount(winnerCount)).toEqual({ ok: true });
  });

  it.each([0, 21, 1.5, Number.NaN])(
    "rejects winner count %s",
    (winnerCount) => {
      expect(validateWinnerCount(winnerCount)).toEqual({
        ok: false,
        code: PUBLIC_GIVEAWAY_RESULT_CODES.winnerCountOutOfRange,
      });
    },
  );
});

describe("candidate snapshot material", () => {
  const candidates = canonicalizeCandidates([
    { accountId: "account-z", canonicalMaterial: "acct:z@example.test" },
    { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
    { accountId: "account-m", canonicalMaterial: "acct:m@example.test" },
    { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
  ]);

  it("deduplicates accounts and publishes canonical material order", () => {
    expect(candidates).toEqual([
      {
        accountId: "account-a",
        canonicalPosition: 1,
        canonicalMaterial: "acct:a@example.test",
      },
      {
        accountId: "account-m",
        canonicalPosition: 2,
        canonicalMaterial: "acct:m@example.test",
      },
      {
        accountId: "account-z",
        canonicalPosition: 3,
        canonicalMaterial: "acct:z@example.test",
      },
    ]);
  });

  it("resolves conflicting duplicate material independently of collection order", () => {
    const forward = canonicalizeCandidates([
      { accountId: "same-account", canonicalMaterial: "acct:z@example.test" },
      { accountId: "same-account", canonicalMaterial: "acct:a@example.test" },
    ]);
    const reverse = canonicalizeCandidates([
      { accountId: "same-account", canonicalMaterial: "acct:a@example.test" },
      { accountId: "same-account", canonicalMaterial: "acct:z@example.test" },
    ]);

    expect(forward).toEqual(reverse);
    expect(forward[0]?.canonicalMaterial).toBe("acct:a@example.test");
  });

  it("exposes the exact canonical snapshot material passed to hashing", () => {
    const material = buildCandidateSnapshotMaterial(candidates);
    const hash = vi.fn(() => "snapshot-digest");

    expect(material).toBe(
      '{"format":"lucky-mastodon-candidate-snapshot-v1","candidates":[{"accountId":"account-a","canonicalMaterial":"acct:a@example.test"},{"accountId":"account-m","canonicalMaterial":"acct:m@example.test"},{"accountId":"account-z","canonicalMaterial":"acct:z@example.test"}]}',
    );
    expect(createCandidateSnapshotDigest(candidates, hash)).toEqual({
      material,
      digest: "snapshot-digest",
    });
    expect(hash).toHaveBeenCalledOnce();
    expect(hash).toHaveBeenCalledWith(material);
  });

  it("labels the canonical-actor draw rule independently from legacy snapshots", () => {
    expect(createDrawRuleVersion("0.1.0")).toBe("0.1.0/canonical-actor-v2");
  });
});

describe("deterministic winner selection", () => {
  const candidates = canonicalizeCandidates([
    { accountId: "account-c", canonicalMaterial: "acct:c@example.test" },
    { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
    { accountId: "account-b", canonicalMaterial: "acct:b@example.test" },
  ]);

  it("exposes versioned canonical material and selects by injected hash rank", () => {
    const firstCandidate = candidates[0];
    if (firstCandidate === undefined) {
      throw new Error("Expected a canonical candidate");
    }

    const hash = vi.fn((material: string) => {
      const parsed = JSON.parse(material) as { accountId: string };
      return {
        "account-a": "20",
        "account-b": "00",
        "account-c": "10",
      }[parsed.accountId] as string;
    });

    const result = selectDeterministicWinners({
      candidates,
      winnerCount: 2,
      snapshotDigest: "snapshot-digest",
      randomnessValue: "public-randomness",
      drawRuleVersion: createDrawRuleVersion("0.1.0"),
      hash,
    });

    expect(result).toEqual({
      ok: true,
      value: [
        { accountId: "account-b", winnerPosition: 1 },
        { accountId: "account-c", winnerPosition: 2 },
      ],
    });
    expect(hash).toHaveBeenCalledTimes(3);
    expect(hash).toHaveBeenNthCalledWith(
      1,
      buildWinnerSelectionMaterial({
        candidate: firstCandidate,
        snapshotDigest: "snapshot-digest",
        randomnessValue: "public-randomness",
        drawRuleVersion: "0.1.0/canonical-actor-v2",
      }),
    );
  });

  it("returns the same winners for the same inputs", () => {
    const input = {
      candidates,
      winnerCount: 2,
      snapshotDigest: "snapshot-digest",
      randomnessValue: "public-randomness",
      drawRuleVersion: createDrawRuleVersion("0.1.0"),
      hash: (material: string) => material,
    };

    expect(selectDeterministicWinners(input)).toEqual(
      selectDeterministicWinners(input),
    );
  });

  it("rejects redraw before invoking the hash function", () => {
    const hash = vi.fn(() => "unused");

    expect(
      selectDeterministicWinners({
        candidates,
        winnerCount: 2,
        snapshotDigest: "snapshot-digest",
        randomnessValue: "public-randomness",
        drawRuleVersion: createDrawRuleVersion("0.1.0"),
        resultAlreadyDetermined: true,
        hash,
      }),
    ).toEqual({
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.resultAlreadyDetermined,
    });
    expect(hash).not.toHaveBeenCalled();
  });
});
