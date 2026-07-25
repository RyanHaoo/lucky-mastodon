import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as database from "./index.js";

describe("@lucky-mastodon/db", () => {
  it("exports the public giveaway schema and repository boundary", () => {
    expect(database.accounts).toBeDefined();
    expect(database.publicGiveaways).toBeDefined();
    expect(database.PublicGiveawayRepository).toBeTypeOf("function");
  });

  it("ships the baseline through engagement rule migrations", () => {
    const journal = JSON.parse(
      readFileSync(
        new URL("../drizzle/meta/_journal.json", import.meta.url),
        "utf8",
      ),
    ) as { entries: { tag: string }[] };
    const sql = readFileSync(
      new URL("../drizzle/0000_public_giveaway_baseline.sql", import.meta.url),
      "utf8",
    );

    expect(journal.entries).toEqual([
      expect.objectContaining({ tag: "0000_public_giveaway_baseline" }),
      expect.objectContaining({ tag: "0001_pg_boss_cutover" }),
      expect.objectContaining({ tag: "0002_notification_recovery" }),
      expect.objectContaining({ tag: "0003_bot_publication_recovery" }),
      expect.objectContaining({ tag: "0004_confirmation_drafts" }),
      expect.objectContaining({ tag: "0005_freeze_recovery" }),
      expect.objectContaining({ tag: "0006_engagement_rule_combinations" }),
    ]);
    expect(sql).toContain('CREATE TABLE "mastodon_instance_connections"');
    expect(sql).toContain('CREATE TABLE "account_representations"');
    expect(sql).not.toContain("remote_oauth_registrations");
    expect(sql).not.toContain("home_mastodon");
    expect(sql).not.toContain("oauth_registration_id");
  });
});
