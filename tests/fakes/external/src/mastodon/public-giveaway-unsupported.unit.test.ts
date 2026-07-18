import { describe, expect, it } from "vitest";
import { MastodonScenarioStore } from "./scenario-store.js";

describe("unsupported Mastodon mention fixtures", () => {
  it.each([
    ["private-unsupported", "private", "organizer"],
    ["direct-unsupported", "direct", "organizer"],
    ["remote-organizer-unsupported", "public", "organizer@remote.example"],
  ] as const)(
    "provides the expected %s notification shape",
    (scenario, visibility, organizerAcct) => {
      const store = new MastodonScenarioStore();
      store.reset(scenario);

      const notification = store.getNotification("https://social.example");

      expect(notification).toMatchObject({
        type: "mention",
        account: { acct: organizerAcct },
        status: {
          visibility,
          account: { acct: organizerAcct },
          mentions: [{ acct: "lucky_bot" }],
        },
      });
      expect(store.snapshot().publications).toEqual([]);
    },
  );
});
