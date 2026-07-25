import { describe, expect, it, vi } from "vitest";

import {
  buildCandidateSnapshotMaterial,
  buildWinnerSelectionMaterial,
  canonicalizeCandidates,
  captureFreezeRecoveryBoundary,
  createCandidateSnapshotDigest,
  createDrawRuleVersion,
  createPublicGiveawayCandidateSnapshot,
  decideFreezeRecovery,
  ELIGIBILITY_RULES,
  isRetryableMastodonInstanceResultCode,
  MASTODON_INSTANCE_RESULT_CODES,
  MAX_PUBLIC_GIVEAWAY_CANDIDATES,
  matchesEligibilityRuleSet,
  PUBLIC_GIVEAWAY_RESULT_CODES,
  PUBLIC_GIVEAWAY_STATES,
  parseEligibilityRuleSet,
  selectDeterministicWinners,
  transitionPublicGiveawayState,
  validatePublicGiveawayDeadline,
  validateWinnerCount,
} from "./index.js";

describe("eligibility rule sets", () => {
  it.each([
    [["favorite"], ["favorite"]],
    [["boost"], ["boost"]],
    [["reply"], ["reply"]],
    [
      ["boost", "favorite"],
      ["favorite", "boost"],
    ],
    [
      ["reply", "favorite"],
      ["favorite", "reply"],
    ],
    [
      ["reply", "boost"],
      ["boost", "reply"],
    ],
    [
      ["reply", "favorite", "boost"],
      ["favorite", "boost", "reply"],
    ],
  ])("canonicalizes the supported set %j", (input, expected) => {
    expect(parseEligibilityRuleSet(input)).toEqual(expected);
  });

  it.each([
    undefined,
    null,
    "favorite",
    [],
    ["favorite", "favorite"],
    ["favorite", "unknown"],
    ["favorite", ""],
    [" favorite"],
    ["favorite", 1],
    ["favorite", "boost", "reply", "favorite"],
  ])("rejects malformed rule input %j", (input) => {
    expect(() => parseEligibilityRuleSet(input)).toThrow(
      "Eligibility rule set",
    );
  });

  it("uses one canonical atomic-rule order", () => {
    expect(ELIGIBILITY_RULES).toEqual(["favorite", "boost", "reply"]);
  });

  it("applies inclusive OR without weighting or source dependence", () => {
    const selected = parseEligibilityRuleSet(["favorite", "reply"]);

    expect(matchesEligibilityRuleSet(selected, ["favorite"])).toBe(true);
    expect(matchesEligibilityRuleSet(selected, ["reply", "reply"])).toBe(true);
    expect(matchesEligibilityRuleSet(selected, ["boost"])).toBe(false);
    expect(matchesEligibilityRuleSet(selected, [])).toBe(false);
    expect(
      matchesEligibilityRuleSet(
        parseEligibilityRuleSet(["favorite", "boost", "reply"]),
        ["boost", "reply"],
      ),
    ).toBe(true);
  });

  it("accepts exactly 4,095 final candidates and rejects 4,096", () => {
    const candidates = Array.from(
      { length: MAX_PUBLIC_GIVEAWAY_CANDIDATES + 1 },
      (_, index) => ({
        accountId: `account-${index}`,
        canonicalMaterial: `acct:${index.toString().padStart(4, "0")}@test`,
      }),
    );
    const common = {
      blockedAccountIds: [],
      applicationVersion: "0.2.0",
      hash: () => "digest",
    };

    expect(MAX_PUBLIC_GIVEAWAY_CANDIDATES).toBe(4_095);
    expect(
      createPublicGiveawayCandidateSnapshot({
        ...common,
        candidateInputs: candidates.slice(0, MAX_PUBLIC_GIVEAWAY_CANDIDATES),
      }),
    ).toMatchObject({ ok: true });
    expect(
      createPublicGiveawayCandidateSnapshot({
        ...common,
        candidateInputs: candidates,
      }),
    ).toEqual({
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.candidateLimitExceeded,
    });
  });
});

describe("Mastodon instance outcomes", () => {
  it("keeps security and compatibility outcomes content-free and stable", () => {
    expect(new Set(Object.values(MASTODON_INSTANCE_RESULT_CODES))).toEqual(
      new Set([
        "instance_app_registration_failed",
        "instance_identity_mismatch",
        "instance_cross_origin_redirect",
        "instance_destination_unsafe",
        "instance_denied",
        "instance_oauth_metadata_incompatible",
        "instance_network_error",
        "instance_not_found",
        "instance_oauth_exchange_failed",
        "instance_oauth_scope_insufficient",
        "instance_origin_blocked",
        "instance_origin_invalid",
        "instance_pkce_unsupported",
        "instance_rate_limited",
        "instance_response_invalid",
        "instance_response_too_large",
        "instance_revocation_unconfirmed",
        "instance_scope_unsupported",
        "instance_server_error",
        "instance_target_mismatch",
        "instance_target_unavailable",
        "instance_target_unsupported",
        "instance_timeout",
      ]),
    );
  });

  it.each([
    MASTODON_INSTANCE_RESULT_CODES.networkError,
    MASTODON_INSTANCE_RESULT_CODES.rateLimited,
    MASTODON_INSTANCE_RESULT_CODES.serverError,
    MASTODON_INSTANCE_RESULT_CODES.timeout,
  ])("classifies %s as retryable", (code) => {
    expect(isRetryableMastodonInstanceResultCode(code)).toBe(true);
  });

  it.each([
    MASTODON_INSTANCE_RESULT_CODES.identityMismatch,
    MASTODON_INSTANCE_RESULT_CODES.crossOriginRedirect,
    MASTODON_INSTANCE_RESULT_CODES.destinationUnsafe,
    MASTODON_INSTANCE_RESULT_CODES.originBlocked,
  ])("classifies %s as terminal", (code) => {
    expect(isRetryableMastodonInstanceResultCode(code)).toBe(false);
  });
});

describe("public giveaway lifecycle", () => {
  it("exposes every persisted event state", () => {
    expect(PUBLIC_GIVEAWAY_STATES).toEqual([
      "active",
      "freezing",
      "freeze_delayed",
      "awaiting_randomness",
      "drawn",
      "result_published",
      "failed",
    ]);
  });

  it.each([
    ["active", "freezing"],
    ["freezing", "freeze_delayed"],
    ["freeze_delayed", "freezing"],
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

  it.each([
    "active",
    "freezing",
    "freeze_delayed",
    "awaiting_randomness",
    "drawn",
  ] as const)(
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

describe("freeze recovery boundary", () => {
  it("captures the configured window once from the first blocked time", () => {
    const blockedAt = new Date("2026-07-18T04:00:00.000Z");
    expect(
      captureFreezeRecoveryBoundary({
        blockedAt,
        recoveryWindowSeconds: 86_400,
      }),
    ).toEqual({
      freezeBlockedAt: blockedAt,
      freezeRecoverySecondsApplied: 86_400,
      freezeRecoveryExpiresAt: new Date("2026-07-19T04:00:00.000Z"),
    });
    expect(
      captureFreezeRecoveryBoundary({
        blockedAt,
        recoveryWindowSeconds: 3_600,
      }).freezeRecoveryExpiresAt,
    ).toEqual(new Date("2026-07-18T05:00:00.000Z"));
  });

  it("resumes only before the boundary and never reopens terminal state", () => {
    const expiry = new Date("2026-07-19T04:00:00.000Z");
    expect(
      decideFreezeRecovery({
        now: new Date(expiry.getTime() - 1),
        freezeRecoveryExpiresAt: expiry,
        eventState: "freeze_delayed",
        snapshotState: "collecting",
      }),
    ).toBe("resume");
    for (const now of [expiry, new Date(expiry.getTime() + 1)]) {
      expect(
        decideFreezeRecovery({
          now,
          freezeRecoveryExpiresAt: expiry,
          eventState: "freeze_delayed",
          snapshotState: "collecting",
        }),
      ).toBe("expire");
    }
    expect(
      decideFreezeRecovery({
        now: new Date(expiry.getTime() - 1),
        freezeRecoveryExpiresAt: expiry,
        eventState: "failed",
        snapshotState: "failed",
      }),
    ).toBe("no_op");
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

  it("keeps union-source duplicates out of canonical snapshot material", () => {
    const hash = (material: string) => `digest:${material}`;
    const once = createPublicGiveawayCandidateSnapshot({
      candidateInputs: [
        { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
        { accountId: "account-m", canonicalMaterial: "acct:m@example.test" },
        { accountId: "account-z", canonicalMaterial: "acct:z@example.test" },
      ],
      blockedAccountIds: [],
      applicationVersion: "0.1.0",
      hash,
    });
    const repeatedAcrossSources = createPublicGiveawayCandidateSnapshot({
      candidateInputs: [
        { accountId: "account-z", canonicalMaterial: "acct:z@example.test" },
        { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
        { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
        { accountId: "account-m", canonicalMaterial: "acct:m@example.test" },
        { accountId: "account-z", canonicalMaterial: "acct:z@example.test" },
      ],
      blockedAccountIds: [],
      applicationVersion: "0.1.0",
      hash,
    });

    expect(repeatedAcrossSources).toEqual(once);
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
