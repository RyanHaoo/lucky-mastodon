import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  cookies: vi.fn(),
  runtime: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("@/lib/public-giveaway-runtime", () => ({
  getPublicGiveawayWebRuntime: mocks.runtime,
}));
vi.mock("./create-flow", () => ({
  WEB_SESSION_COOKIE: "lucky_session",
  confirmPublicGiveawayWithDependencies: mocks.confirm,
  requestGiveawayAssistanceWithDependencies: vi.fn(),
}));

import { confirmPublicGiveaway } from "./actions";
import type { ConfirmationValues } from "./create-flow";

describe("confirmation Server Action", () => {
  beforeEach(() => {
    mocks.cookies.mockResolvedValue({
      get: vi.fn().mockReturnValue({ value: "session-reference" }),
    });
    mocks.runtime.mockReturnValue({
      repository: {},
      pendingGrants: {},
      authorizationCheckLeadTimeMs: 60_000,
      credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      revalidatePendingGrant: vi.fn(),
      discardPendingGrant: vi.fn(),
    });
  });

  it("returns stable temporary guidance and keeps all raw field values", async () => {
    const values: ConfirmationValues = {
      title: " 周末抽奖 ",
      deadline: "2026-07-30T20:00",
      displayTimezone: "Asia/Shanghai",
      winnerCount: "02",
      eligibilityRules: ["favorite", "reply"],
    };
    mocks.confirm.mockResolvedValue({
      status: "error",
      code: "confirmation_temporarily_unavailable",
      values,
    });
    const formData = new FormData();
    formData.set("title", values.title);
    formData.set("deadline", values.deadline);
    formData.set("displayTimezone", values.displayTimezone);
    formData.set("winnerCount", values.winnerCount);
    for (const rule of values.eligibilityRules) {
      formData.append("eligibilityRules", rule);
    }

    await expect(
      confirmPublicGiveaway(
        "creation-token",
        "zh-CN",
        { status: "idle", values },
        formData,
      ),
    ).resolves.toEqual({
      status: "error",
      code: "confirmation_temporarily_unavailable",
      values,
    });
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        token: "creation-token",
        sessionReference: "session-reference",
        formData,
      }),
      expect.objectContaining({ repository: {} }),
    );
  });
});
