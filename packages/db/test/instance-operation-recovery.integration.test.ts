import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createJobQueue } from "../src/job-queue.js";
import { migrateDatabase } from "../src/migrate.js";
import {
  createPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "../src/public-giveaway-repositories.js";

const connectionString = inject("databaseUrl");
const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
const pool = new Pool({ connectionString });
const database = createPublicGiveawayDatabase(pool);
const queue = createJobQueue(connectionString, "producer");
const repository = new PublicGiveawayRepository(database, queue);

beforeAll(async () => {
  await migrateDatabase({ connectionString, migrationsFolder });
  await queue.start();
});

afterAll(async () => {
  await queue.stop({ graceful: true });
  await pool.end();
});

async function connection(label: string) {
  const suffix = randomUUID();
  return repository.createOrGetMastodonInstanceConnection({
    instanceOrigin: `https://${label}-${suffix}.recovery.test`,
    credentialSource: "configured",
    registrationKey: `configured-${label}-${suffix}`,
    redirectUri: "https://giveaway.test/api/auth/mastodon/callback",
    scopeSet: ["read:accounts"],
    registrationVersion: "v1",
  });
}

describe("instance operation recovery isolation", () => {
  it("keeps Bot stream, Bot REST, and organizer recovery episodes separate", async () => {
    const [bot, organizer] = await Promise.all([
      connection("bot"),
      connection("organizer"),
    ]);
    const now = new Date("2030-01-01T00:00:00.000Z");

    const botStream = await repository.recordInstanceRecoveryFailure({
      instanceConnectionId: bot.instanceConnectionId,
      operationFamily: "bot_notifications",
      failureCode: "instance_connection_failed",
      now,
      random: () => 0,
    });
    const botRest = await repository.recordInstanceRecoveryFailure({
      instanceConnectionId: bot.instanceConnectionId,
      operationFamily: "bot_publication",
      failureCode: "instance_timeout",
      now,
      random: () => 0,
    });
    const organizerFreeze = await repository.recordInstanceRecoveryFailure({
      instanceConnectionId: organizer.instanceConnectionId,
      operationFamily: "organizer_freeze",
      failureCode: "instance_server_unavailable",
      now,
      random: () => 0,
    });

    expect(
      new Set([
        botStream.recoveryId,
        botRest.recoveryId,
        organizerFreeze.recoveryId,
      ]).size,
    ).toBe(3);

    await repository.markInstanceRecoveryRecovered({
      instanceConnectionId: bot.instanceConnectionId,
      operationFamily: "bot_publication",
      now: new Date("2030-01-01T00:01:00.000Z"),
    });

    await expect(
      repository.findInstanceOperationRecovery(botRest.recoveryId),
    ).resolves.toMatchObject({ state: "recovered" });
    await expect(
      repository.findInstanceOperationRecovery(botStream.recoveryId),
    ).resolves.toMatchObject({ state: "waiting" });
    await expect(
      repository.findInstanceOperationRecovery(organizerFreeze.recoveryId),
    ).resolves.toMatchObject({ state: "waiting" });
  });

  it("reuses only the active episode for the same connection and family", async () => {
    const instance = await connection("same-family");
    const first = await repository.recordInstanceRecoveryFailure({
      instanceConnectionId: instance.instanceConnectionId,
      operationFamily: "organizer_setup",
      failureCode: "instance_timeout",
      now: new Date("2030-01-01T00:00:00.000Z"),
      random: () => 0,
    });
    const second = await repository.recordInstanceRecoveryFailure({
      instanceConnectionId: instance.instanceConnectionId,
      operationFamily: "organizer_setup",
      failureCode: "instance_connection_failed",
      now: new Date("2030-01-01T00:01:00.000Z"),
      random: () => 0,
    });

    expect(second.recoveryId).toBe(first.recoveryId);
    expect(second).toMatchObject({
      state: "waiting",
      consecutiveProbeFailures: 2,
      lastFailureCode: "instance_connection_failed",
    });

    await repository.markInstanceRecoveryRecovered({
      instanceConnectionId: instance.instanceConnectionId,
      operationFamily: "organizer_setup",
    });
    const fresh = await repository.recordInstanceRecoveryFailure({
      instanceConnectionId: instance.instanceConnectionId,
      operationFamily: "organizer_setup",
      failureCode: "instance_timeout",
      random: () => 0,
    });

    expect(fresh.recoveryId).not.toBe(first.recoveryId);
    expect(fresh.consecutiveProbeFailures).toBe(1);
  });
});
