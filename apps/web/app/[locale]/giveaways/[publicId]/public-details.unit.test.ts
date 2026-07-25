import type { PublicGiveawayTimeline } from "@lucky-mastodon/db";
import { describe, expect, it, vi } from "vitest";
import {
  loadPublicGiveawayDetails,
  type PublicGiveawayDetailsSource,
} from "./public-details";

const activeTimeline = {
  publicId: "public-1",
  title: "Public giveaway",
  targetPostUrl: "https://mastodon.example/@organizer/1",
  eligibilityRules: ["favorite", "reply"],
  entries: [
    {
      kind: "event-start",
      occurredAt: new Date("2026-07-18T00:00:00Z"),
      title: "Public giveaway",
      targetAuthorAcct: "organizer",
      targetPostUrl: "https://mastodon.example/@organizer/1",
      targetPostContentHtml: "Giveaway",
      deadlineAt: new Date("2026-07-19T00:00:00Z"),
      displayTimezone: "UTC",
      winnerCount: 1,
      eligibilityRules: ["favorite", "reply"],
      visibility: "public",
    },
    {
      kind: "ongoing",
      occurredAt: new Date("2026-07-18T00:00:00Z"),
    },
  ],
} satisfies PublicGiveawayTimeline;

describe("loadPublicGiveawayDetails", () => {
  it("loads a public timeline by its opaque public id", async () => {
    const source: PublicGiveawayDetailsSource = {
      findByPublicId: vi.fn(async () => activeTimeline),
    };

    await expect(
      loadPublicGiveawayDetails({ publicId: "public-1", source }),
    ).resolves.toEqual(activeTimeline);
    expect(source.findByPublicId).toHaveBeenCalledWith("public-1");
  });

  it("returns null for a missing public id without substituting another event", async () => {
    const source: PublicGiveawayDetailsSource = {
      findByPublicId: vi.fn(async () => null),
    };

    await expect(
      loadPublicGiveawayDetails({ publicId: "missing", source }),
    ).resolves.toBeNull();
  });
});
