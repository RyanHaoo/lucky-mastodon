import { describe, expect, it, vi } from "vitest";

import {
  createBotPublicationFingerprintMaterial,
  createMastodonAccountDrawMaterial,
  createPublicGiveawayCandidateSnapshot,
  determinePublicGiveawayResult,
  MAX_PUBLIC_GIVEAWAY_CANDIDATES,
  PUBLIC_GIVEAWAY_RESULT_CODES,
  transitionBotPublicationState,
} from "./index.js";

const hash = (material: string) => `digest:${material}`;

describe("Bot publication state", () => {
  it("keeps fingerprint material stable and content-sensitive", () => {
    const input = {
      kind: "result_notification",
      replyToStatusId: "status-1",
      visibility: "public",
      normalizedContent: "  Result\r\nWinner  ",
      linkIdentity: "event-1",
    };
    expect(createBotPublicationFingerprintMaterial(input)).toBe(
      createBotPublicationFingerprintMaterial({
        ...input,
        normalizedContent: "Result\nWinner",
      }),
    );
    expect(
      createBotPublicationFingerprintMaterial({
        ...input,
        replyToStatusId: "status-2",
      }),
    ).not.toBe(createBotPublicationFingerprintMaterial(input));
  });

  it("makes accepted and permanently rejected publications terminal", () => {
    expect(transitionBotPublicationState("pending", "attempting")).toEqual({
      ok: true,
      state: "attempting",
    });
    expect(transitionBotPublicationState("attempting", "ambiguous")).toEqual({
      ok: true,
      state: "ambiguous",
    });
    expect(transitionBotPublicationState("ambiguous", "published")).toEqual({
      ok: true,
      state: "published",
    });
    expect(transitionBotPublicationState("published", "attempting")).toEqual({
      ok: false,
      code: "invalid_publication_state_transition",
    });
    expect(
      transitionBotPublicationState("permanent_failed", "attempting"),
    ).toEqual({
      ok: false,
      code: "invalid_publication_state_transition",
    });
  });
});

describe("public giveaway candidate freezing", () => {
  it("uses canonical actor identity when available and a stable instance fallback otherwise", () => {
    expect(
      createMastodonAccountDrawMaterial({
        canonicalActorUri: "https://social.test/users/alice",
        instanceOrigin: "https://social.test",
        mastodonAccountId: "42",
      }),
    ).toBe("https://social.test/users/alice");
    expect(
      createMastodonAccountDrawMaterial({
        canonicalActorUri: null,
        instanceOrigin: "https://social.test",
        mastodonAccountId: "42",
      }),
    ).toBe("mastodon-account:https://social.test:42");
    expect(
      createMastodonAccountDrawMaterial({
        canonicalActorUri: null,
        instanceOrigin: "https://social.test",
        mastodonAccountId: "42",
      }),
    ).toBe("mastodon-account:https://social.test:42");
  });

  it("deduplicates source-neutral observations, excludes blocked accounts, and freezes canonical output", () => {
    const result = createPublicGiveawayCandidateSnapshot({
      candidateInputs: [
        { accountId: "account-c", canonicalMaterial: "acct:c@example.test" },
        { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
        { accountId: "account-b", canonicalMaterial: "acct:b@example.test" },
        { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
      ],
      blockedAccountIds: ["account-b", "account-b"],
      applicationVersion: "0.1.0",
      hash,
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        candidateCount: 2,
        drawRuleVersion: "0.1.0/canonical-actor-v2",
        candidates: [
          {
            accountId: "account-a",
            canonicalMaterial: "acct:a@example.test",
            canonicalPosition: 1,
          },
          {
            accountId: "account-c",
            canonicalMaterial: "acct:c@example.test",
            canonicalPosition: 2,
          },
        ],
      },
    });

    if (!result.ok) {
      throw new Error("Expected a completed snapshot");
    }

    expect(result.value.snapshotMaterial).toContain('"account-a"');
    expect(result.value.snapshotMaterial).not.toContain('"account-b"');
    expect(result.value.snapshotDigest).toBe(
      `digest:${result.value.snapshotMaterial}`,
    );
    expect(Object.isFrozen(result.value)).toBe(true);
    expect(Object.isFrozen(result.value.candidates)).toBe(true);
    expect(Object.isFrozen(result.value.candidates[0])).toBe(true);
  });

  it("does not let later collection input changes alter the frozen snapshot", () => {
    const favoriteCandidates = [
      { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
    ];
    const blockedAccountIds: string[] = [];
    const result = createPublicGiveawayCandidateSnapshot({
      candidateInputs: favoriteCandidates,
      blockedAccountIds,
      applicationVersion: "0.1.0",
      hash,
    });

    favoriteCandidates[0] = {
      accountId: "account-replaced",
      canonicalMaterial: "acct:replaced@example.test",
    };
    blockedAccountIds.push("account-a");

    expect(result).toMatchObject({
      ok: true,
      value: {
        candidateCount: 1,
        candidates: [{ accountId: "account-a" }],
      },
    });
  });

  it("fails without constructing a draw when the eligible limit is exceeded", () => {
    const favoriteCandidates = Array.from(
      { length: MAX_PUBLIC_GIVEAWAY_CANDIDATES + 1 },
      (_, index) => ({
        accountId: `account-${index}`,
        canonicalMaterial: `acct:${index}@example.test`,
      }),
    );

    expect(
      createPublicGiveawayCandidateSnapshot({
        candidateInputs: favoriteCandidates,
        blockedAccountIds: [],
        applicationVersion: "0.1.0",
        hash,
      }),
    ).toEqual({
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.candidateLimitExceeded,
    });
  });

  it("gives one candidacy and identical draw inputs across overlapping rule sources", () => {
    const singleSource = createPublicGiveawayCandidateSnapshot({
      candidateInputs: [
        { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
        { accountId: "account-b", canonicalMaterial: "acct:b@example.test" },
        { accountId: "account-c", canonicalMaterial: "acct:c@example.test" },
      ],
      blockedAccountIds: [],
      applicationVersion: "0.1.0",
      hash,
    });
    const overlappingSources = createPublicGiveawayCandidateSnapshot({
      candidateInputs: [
        { accountId: "account-c", canonicalMaterial: "acct:c@example.test" },
        { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
        { accountId: "account-a", canonicalMaterial: "acct:a@example.test" },
        { accountId: "account-b", canonicalMaterial: "acct:b@example.test" },
        { accountId: "account-c", canonicalMaterial: "acct:c@example.test" },
      ],
      blockedAccountIds: [],
      applicationVersion: "0.1.0",
      hash,
    });
    if (!singleSource.ok || !overlappingSources.ok) {
      throw new Error("Expected both candidate unions to freeze");
    }
    const selectionHash = (material: string) =>
      ({ "account-a": "30", "account-b": "10", "account-c": "20" })[
        (JSON.parse(material) as { accountId: string }).accountId
      ] ?? "99";

    expect(overlappingSources.value).toEqual(singleSource.value);
    expect(
      determinePublicGiveawayResult({
        snapshot: overlappingSources.value,
        winnerCount: 1,
        randomnessValue: "same-randomness",
        hash: selectionHash,
      }),
    ).toEqual(
      determinePublicGiveawayResult({
        snapshot: singleSource.value,
        winnerCount: 1,
        randomnessValue: "same-randomness",
        hash: selectionHash,
      }),
    );
  });
});

describe("public giveaway result determination", () => {
  function createSnapshot(candidateCount: number) {
    const result = createPublicGiveawayCandidateSnapshot({
      candidateInputs: Array.from({ length: candidateCount }, (_, index) => ({
        accountId: `account-${index}`,
        canonicalMaterial: `acct:${index}@example.test`,
      })),
      blockedAccountIds: [],
      applicationVersion: "0.1.0",
      hash,
    });

    if (!result.ok) {
      throw new Error(`Snapshot failed: ${result.code}`);
    }

    return result.value;
  }

  it("determines a zero-candidate result without randomness", () => {
    const selectionHash = vi.fn(() => "unused");

    expect(
      determinePublicGiveawayResult({
        snapshot: createSnapshot(0),
        winnerCount: 2,
        hash: selectionHash,
      }),
    ).toEqual({
      ok: true,
      value: {
        status: "determined",
        outcome: "no_winner",
        randomnessRequired: false,
        winners: [],
      },
    });
    expect(selectionHash).not.toHaveBeenCalled();
  });

  it("determines everyone wins in canonical candidate order without randomness", () => {
    const selectionHash = vi.fn(() => "unused");

    expect(
      determinePublicGiveawayResult({
        snapshot: createSnapshot(2),
        winnerCount: 2,
        hash: selectionHash,
      }),
    ).toEqual({
      ok: true,
      value: {
        status: "determined",
        outcome: "everyone_wins",
        randomnessRequired: false,
        winners: [
          { accountId: "account-0", winnerPosition: 1 },
          { accountId: "account-1", winnerPosition: 2 },
        ],
      },
    });
    expect(selectionHash).not.toHaveBeenCalled();
  });

  it("requires randomness when candidates exceed the winner count", () => {
    const selectionHash = vi.fn(() => "unused");

    expect(
      determinePublicGiveawayResult({
        snapshot: createSnapshot(3),
        winnerCount: 2,
        hash: selectionHash,
      }),
    ).toEqual({
      ok: true,
      value: {
        status: "randomness_required",
        candidateCount: 3,
        winnerCount: 2,
        snapshotDigest: expect.any(String),
        drawRuleVersion: "0.1.0/canonical-actor-v2",
      },
    });
    expect(selectionHash).not.toHaveBeenCalled();
  });

  it("selects winners from the same frozen snapshot once randomness is available", () => {
    const snapshot = createSnapshot(3);
    const selectionHash = vi.fn((material: string) => {
      const parsed = JSON.parse(material) as { accountId: string };
      return {
        "account-0": "30",
        "account-1": "10",
        "account-2": "20",
      }[parsed.accountId] as string;
    });

    expect(
      determinePublicGiveawayResult({
        snapshot,
        winnerCount: 2,
        randomnessValue: "public-randomness",
        hash: selectionHash,
      }),
    ).toEqual({
      ok: true,
      value: {
        status: "determined",
        outcome: "selected_winners",
        randomnessRequired: true,
        winners: [
          { accountId: "account-1", winnerPosition: 1 },
          { accountId: "account-2", winnerPosition: 2 },
        ],
      },
    });
  });

  it("rejects any redraw before using new randomness", () => {
    const selectionHash = vi.fn(() => "unused");

    expect(
      determinePublicGiveawayResult({
        snapshot: createSnapshot(3),
        winnerCount: 2,
        randomnessValue: "different-randomness",
        resultAlreadyDetermined: true,
        hash: selectionHash,
      }),
    ).toEqual({
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.resultAlreadyDetermined,
    });
    expect(selectionHash).not.toHaveBeenCalled();
  });
});
