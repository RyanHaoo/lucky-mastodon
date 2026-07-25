import { describe, expect, it } from "vitest";
import {
  type PublicGiveawayTimelineProjectionInput,
  projectPublicGiveawayTimeline,
} from "./public-giveaway-read-model.js";

const createdAt = new Date("2026-07-18T01:00:00.000Z");
const collectionStartedAt = new Date("2026-07-18T02:00:00.000Z");
const collectionCompletedAt = new Date("2026-07-18T02:01:00.000Z");
const determinedAt = new Date("2026-07-18T02:02:00.000Z");
const publishedAt = new Date("2026-07-18T02:03:00.000Z");

describe("public giveaway timeline projection", () => {
  it("hides candidate counts and identities while active", () => {
    const input = projectionInput({ state: "active" });
    input.candidates = [candidate("account-1", 1, "hidden@example.com")];
    input.snapshot = completeSnapshot({ candidateCount: 1 });

    const timeline = projectPublicGiveawayTimeline(input);

    expect(timeline).toMatchObject({
      publicId: "giveaway-public-id",
      title: "Architecture books",
      targetPostUrl: "https://social.example/@organizer/100",
      eligibilityRules: ["favorite"],
    });
    expect(timeline.entries.map((entry) => entry.kind)).toEqual([
      "event-start",
      "ongoing",
    ]);
    expect(JSON.stringify(timeline)).not.toContain("hidden@example.com");
    expect(timeline.entries[1]).toEqual({
      kind: "ongoing",
      occurredAt: createdAt,
    });
  });

  it.each([
    "active",
    "freezing",
    "freeze_delayed",
    "failed",
    "awaiting_randomness",
    "drawn",
    "result_published",
  ] as const)(
    "preserves the canonical public rule set in the %s state without source evidence",
    (state) => {
      const input =
        state === "awaiting_randomness" ||
        state === "drawn" ||
        state === "result_published"
          ? completedProjectionInput()
          : projectionInput({ state });
      input.event.state = state;
      input.event.eligibilityRules = ["favorite", "boost", "reply"];
      if (state === "freeze_delayed") {
        input.event.freezeBlockedAt = new Date("2026-07-18T02:05:00.000Z");
        input.event.freezeRecoveryExpiresAt = new Date(
          "2026-07-19T02:05:00.000Z",
        );
      }

      const timeline = projectPublicGiveawayTimeline(input);

      expect(timeline.eligibilityRules).toEqual(["favorite", "boost", "reply"]);
      expect(timeline.entries[0]).toMatchObject({
        kind: "event-start",
        eligibilityRules: ["favorite", "boost", "reply"],
      });
      expect(JSON.stringify(timeline)).not.toMatch(
        /replyBody|replyContent|qualifyingSource|sourceEvidence|exclusions/,
      );
    },
  );

  it("projects one drawing stage without incomplete candidate data", () => {
    const input = projectionInput({ state: "freezing" });
    input.snapshot = {
      ...completeSnapshot({ candidateCount: 1 }),
      status: "collecting",
      collectionCompletedAt: null,
      candidateCount: null,
      snapshotDigest: null,
    };
    input.candidates = [candidate("account-1", 1, "hidden@example.com")];

    const timeline = projectPublicGiveawayTimeline(input);

    expect(timeline.entries.map((entry) => entry.kind)).toEqual([
      "event-start",
      "drawing",
    ]);
    expect(timeline.entries[1]).toEqual({
      kind: "drawing",
      occurredAt: collectionStartedAt,
      collectionStartedAt,
    });
    expect(JSON.stringify(timeline)).not.toContain("hidden@example.com");
    expect(JSON.stringify(timeline)).not.toContain("candidateCount");
  });

  it("projects a delayed freeze with safe boundary times and no partial candidates", () => {
    const blockedAt = new Date("2026-07-18T02:05:00.000Z");
    const recoveryExpiresAt = new Date("2026-07-19T02:05:00.000Z");
    const input = projectionInput({
      state: "freeze_delayed",
      freezeStartedAt: collectionStartedAt,
      freezeBlockedAt: blockedAt,
      freezeRecoveryExpiresAt: recoveryExpiresAt,
    });
    input.snapshot = {
      ...completeSnapshot({ candidateCount: 1 }),
      status: "collecting",
      collectionCompletedAt: null,
      candidateCount: null,
      snapshotDigest: null,
    };
    input.candidates = [candidate("account-1", 1, "hidden@example.com")];

    const timeline = projectPublicGiveawayTimeline(input);

    expect(timeline.entries).toEqual([
      expect.objectContaining({ kind: "event-start" }),
      {
        kind: "drawing-delayed",
        occurredAt: blockedAt,
        collectionStartedAt,
        freezeBlockedAt: blockedAt,
        freezeRecoveryExpiresAt: recoveryExpiresAt,
      },
    ]);
    expect(JSON.stringify(timeline)).not.toContain("hidden@example.com");
    expect(JSON.stringify(timeline)).not.toContain("candidateCount");
  });

  it("projects freeze-boundary failure without a winner", () => {
    const input = projectionInput({
      state: "failed",
      failureCode: "freeze_instance_unavailable",
      freezeStartedAt: collectionStartedAt,
      freezeBlockedAt: new Date("2026-07-18T02:05:00.000Z"),
      freezeRecoveryExpiresAt: new Date("2026-07-19T02:05:00.000Z"),
    });
    input.snapshot = {
      ...completeSnapshot({ candidateCount: 1 }),
      status: "failed",
      collectionCompletedAt: null,
      candidateCount: null,
      snapshotDigest: null,
    };

    expect(
      projectPublicGiveawayTimeline(input).entries.map((entry) => entry.kind),
    ).toEqual(["event-start", "drawing-delayed", "failed"]);
    expect(projectPublicGiveawayTimeline(input).entries.at(-1)).toMatchObject({
      reason: "freeze_instance_unavailable",
    });
  });

  it("projects completed stages in order with immutable snapshot identities", () => {
    const input = completedProjectionInput();
    input.candidates = [
      candidate("account-2", 2, "second@snapshot.example"),
      candidate("account-1", 1, "winner@snapshot.example"),
    ];
    input.winners = [{ accountId: "account-1", winnerPosition: 1 }];

    const timeline = projectPublicGiveawayTimeline(input);

    expect(timeline.entries.map((entry) => entry.kind)).toEqual([
      "event-start",
      "frozen",
      "result",
      "published",
    ]);
    expect(timeline.entries[1]).toMatchObject({
      kind: "frozen",
      candidateCount: 2,
      candidates: [
        { position: 1, acct: "winner@snapshot.example" },
        { position: 2, acct: "second@snapshot.example" },
      ],
    });
    expect(timeline.entries[2]).toMatchObject({
      kind: "result",
      winners: [{ position: 1, acct: "winner@snapshot.example" }],
      randomness: { round: "123", value: "public-random-value" },
    });
    expect(timeline.entries[3]).toEqual({
      kind: "published",
      occurredAt: publishedAt,
      resultTootUrl: "https://social.example/@bot/200",
    });
  });

  it("does not truncate the frozen candidate list", () => {
    const input = completedProjectionInput();
    input.event.state = "awaiting_randomness";
    input.result = null;
    input.winners = [];
    input.randomness = null;
    input.resultPublication = null;
    input.snapshot = completeSnapshot({ candidateCount: 5_000 });
    input.candidates = Array.from({ length: 5_000 }, (_, index) =>
      candidate(`account-${index + 1}`, index + 1, `candidate-${index + 1}`),
    );
    input.winners = [{ accountId: "account-5000", winnerPosition: 1 }];

    const timeline = projectPublicGiveawayTimeline(input);
    const frozen = timeline.entries.find((entry) => entry.kind === "frozen");

    expect(frozen?.candidates).toHaveLength(5_000);
    expect(frozen?.candidates.at(-1)).toEqual({
      position: 5_000,
      acct: "candidate-5000",
    });
  });

  it("ends at result while result publication is pending", () => {
    const input = completedProjectionInput();
    input.event.state = "drawn";
    input.resultPublication = {
      kind: "result_notification",
      state: "pending",
      mastodonStatusUrl: null,
      updatedAt: publishedAt,
    };

    const timeline = projectPublicGiveawayTimeline(input);

    expect(timeline.entries.map((entry) => entry.kind)).toEqual([
      "event-start",
      "frozen",
      "result",
    ]);
  });

  it("retains the frozen result and exposes a redacted permanent publication failure", () => {
    const input = completedProjectionInput();
    input.event.state = "drawn";
    input.resultPublication = {
      kind: "result_notification",
      state: "permanent_failed",
      mastodonStatusUrl: null,
      updatedAt: publishedAt,
    };

    const timeline = projectPublicGiveawayTimeline(input);

    expect(timeline.entries.map((entry) => entry.kind)).toEqual([
      "event-start",
      "frozen",
      "result",
      "publication-failed",
    ]);
    expect(timeline.entries.at(-1)).toEqual({
      kind: "publication-failed",
      occurredAt: publishedAt,
    });
    expect(input.event.state).toBe("drawn");
    expect(input.result?.outcome).toBe("selected_winners");
    expect(JSON.stringify(timeline)).not.toContain("permission");
  });

  it("exposes a rejected event announcement without replacing event progress", () => {
    const input = projectionInput({ state: "active" });
    input.eventPublication = {
      kind: "event_notification",
      state: "permanent_failed",
      mastodonStatusUrl: null,
      updatedAt: publishedAt,
    };

    expect(
      projectPublicGiveawayTimeline(input).entries.map((entry) => entry.kind),
    ).toEqual(["event-start", "ongoing", "publication-failed"]);
  });

  it("appends one redacted failure after all completed records", () => {
    const input = completedProjectionInput();
    input.event.state = "failed";
    input.event.updatedAt = publishedAt;
    input.resultPublication = null;

    const timeline = projectPublicGiveawayTimeline(input);

    expect(timeline.entries.map((entry) => entry.kind)).toEqual([
      "event-start",
      "frozen",
      "result",
      "failed",
    ]);
    expect(timeline.entries.at(-1)).toEqual({
      kind: "failed",
      occurredAt: publishedAt,
      reason: "event_processing_failed",
    });
    expect(JSON.stringify(timeline)).not.toContain("failureCode");
  });

  it("reserves future entry kinds without fabricating them", () => {
    const timeline = projectPublicGiveawayTimeline(completedProjectionInput());

    expect(
      timeline.entries.some((entry) => entry.kind === "event-update"),
    ).toBe(false);
    expect(timeline.entries.some((entry) => entry.kind === "canceled")).toBe(
      false,
    );
  });

  it("uses event timing when drawing starts before a snapshot exists", () => {
    const updatedAt = new Date("2026-07-18T01:30:00.000Z");
    const timeline = projectPublicGiveawayTimeline(
      projectionInput({ state: "awaiting_randomness", updatedAt }),
    );

    expect(timeline.entries.at(-1)).toEqual({
      kind: "drawing",
      occurredAt: updatedAt,
      collectionStartedAt: updatedAt,
    });
  });

  it("keeps incomplete determined records private and appends redacted failures", () => {
    const input = projectionInput({ state: "failed", updatedAt: publishedAt });
    input.snapshot = {
      ...completeSnapshot({ candidateCount: 1 }),
      status: "failed",
      collectionCompletedAt: null,
      candidateCount: null,
      snapshotDigest: null,
    };

    const timeline = projectPublicGiveawayTimeline(input);

    expect(timeline.entries.map((entry) => entry.kind)).toEqual([
      "event-start",
      "failed",
    ]);
  });

  it("retains a published result before a later redacted failure", () => {
    const input = completedProjectionInput();
    input.event.state = "failed";

    expect(
      projectPublicGiveawayTimeline(input).entries.map((entry) => entry.kind),
    ).toEqual(["event-start", "frozen", "result", "published", "failed"]);
  });

  it("rejects results that cannot be reproduced from frozen inputs", () => {
    const missingWinner = completedProjectionInput();
    missingWinner.winners = [
      { accountId: "missing-account", winnerPosition: 1 },
    ];
    expect(() => projectPublicGiveawayTimeline(missingWinner)).toThrow(
      "Winner is not present in the frozen candidate snapshot.",
    );

    const incompleteRandomness = completedProjectionInput();
    incompleteRandomness.randomness = {
      required: true,
      round: null,
      value: "value",
    };
    expect(() => projectPublicGiveawayTimeline(incompleteRandomness)).toThrow(
      "Required public randomness is incomplete.",
    );
  });

  it("does not publish from unrelated, failed, or URL-less publications", () => {
    const variants: PublicGiveawayTimelineProjectionInput["resultPublication"][] =
      [
        {
          kind: "event_notification",
          state: "published",
          mastodonStatusUrl: "https://social.example/@bot/200",
          updatedAt: publishedAt,
        },
        {
          kind: "result_notification",
          state: "permanent_failed",
          mastodonStatusUrl: "https://social.example/@bot/200",
          updatedAt: publishedAt,
        },
        {
          kind: "result_notification",
          state: "published",
          mastodonStatusUrl: null,
          updatedAt: publishedAt,
        },
      ];

    for (const publication of variants) {
      if (!publication) throw new Error("test publication is required");
      const input = completedProjectionInput();
      input.resultPublication = publication;
      const kinds = projectPublicGiveawayTimeline(input).entries.map(
        (entry) => entry.kind,
      );
      if (publication.state === "permanent_failed") {
        expect(kinds).toEqual([
          "event-start",
          "frozen",
          "result",
          "publication-failed",
        ]);
      } else {
        expect(kinds).toEqual(["event-start", "frozen", "result"]);
      }
    }
  });
});

function projectionInput(
  eventOverrides: Partial<PublicGiveawayTimelineProjectionInput["event"]> = {},
): PublicGiveawayTimelineProjectionInput {
  return {
    event: {
      publicId: "giveaway-public-id",
      title: "Architecture books",
      targetAuthorAcct: "organizer@example.com",
      targetPostUrl: "https://social.example/@organizer/100",
      targetPostContentHtml: "<p>Giveaway</p>",
      deadlineAt: new Date("2026-07-18T02:00:00.000Z"),
      displayTimezone: "Asia/Shanghai",
      winnerCount: 1,
      eligibilityRules: ["favorite"],
      visibility: "public",
      state: "active",
      createdAt,
      updatedAt: createdAt,
      ...eventOverrides,
    },
    snapshot: null,
    candidates: [],
    result: null,
    winners: [],
    randomness: null,
    eventPublication: null,
    resultPublication: null,
  };
}

function completedProjectionInput(): PublicGiveawayTimelineProjectionInput {
  const input = projectionInput({ state: "result_published" });
  input.snapshot = completeSnapshot({ candidateCount: 2 });
  input.candidates = [
    candidate("account-1", 1, "first@snapshot.example"),
    candidate("account-2", 2, "second@snapshot.example"),
  ];
  input.result = {
    resultId: "result-id",
    snapshotId: "snapshot-id",
    outcome: "selected_winners",
    determinedAt,
  };
  input.winners = [{ accountId: "account-1", winnerPosition: 1 }];
  input.randomness = {
    required: true,
    round: "123",
    value: "public-random-value",
  };
  input.resultPublication = {
    kind: "result_notification",
    state: "published",
    mastodonStatusUrl: "https://social.example/@bot/200",
    updatedAt: publishedAt,
  };
  return input;
}

function completeSnapshot({ candidateCount }: { candidateCount: number }) {
  return {
    snapshotId: "snapshot-id",
    status: "complete" as const,
    collectionStartedAt,
    collectionCompletedAt,
    candidateCount,
    snapshotDigest: "snapshot-digest",
    drawRuleVersion: "0.1.0",
  };
}

function candidate(
  accountId: string,
  canonicalPosition: number,
  displayAcct: string,
) {
  return { accountId, canonicalPosition, displayAcct };
}
