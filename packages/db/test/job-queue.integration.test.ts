import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { PgBoss } from "pg-boss";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from "vitest";
import {
  createJobQueue,
  createJobQueueRuntimeOptions,
  enqueueJob,
  LUCKY_MASTODON_DEAD_LETTER_QUEUE,
  LUCKY_MASTODON_PRIMARY_QUEUE,
} from "../src/job-queue.js";
import { migrateDatabase } from "../src/migrate.js";

const connectionString = inject("databaseUrl");
const migrationsFolder = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../drizzle",
);
const pool = new Pool({ connectionString });
const db = drizzle(pool);
const queue = createJobQueue(connectionString, "producer");

beforeAll(async () => {
  await migrateDatabase({ connectionString, migrationsFolder });
  await queue.start();
});

beforeEach(async () => {
  await queue.deleteAllJobs(LUCKY_MASTODON_PRIMARY_QUEUE);
  await queue.deleteAllJobs(LUCKY_MASTODON_DEAD_LETTER_QUEUE);
});

afterAll(async () => {
  await queue.stop({ graceful: true });
  await pool.end();
});

describe("pg-boss transaction adapter", () => {
  it("commits an enqueue with its Drizzle transaction", async () => {
    const payload = {
      taskType: "process_mention_notification" as const,
      entityId: "10000000-0000-4000-8000-000000000011",
    };
    const jobId = await db.transaction((tx) => enqueueJob(queue, tx, payload));

    expect(jobId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    await expect(
      queue.findJobs(LUCKY_MASTODON_PRIMARY_QUEUE, { id: jobId }),
    ).resolves.toHaveLength(1);
  });

  it("rolls back the enqueue when its Drizzle transaction fails", async () => {
    const payload = {
      taskType: "process_mention_notification" as const,
      entityId: "10000000-0000-4000-8000-000000000012",
    };
    await expect(
      db.transaction(async (tx) => {
        await enqueueJob(queue, tx, payload);
        throw new Error("ROLLBACK_TEST");
      }),
    ).rejects.toThrow("ROLLBACK_TEST");

    await expect(
      queue.findJobs(LUCKY_MASTODON_PRIMARY_QUEUE, {
        key: "process_mention_notification:10000000-0000-4000-8000-000000000012",
      }),
    ).resolves.toHaveLength(0);
  });

  it("keeps one runnable job for a duplicate singleton key", async () => {
    const payload = {
      taskType: "publish_result_notification" as const,
      entityId: "10000000-0000-4000-8000-000000000013",
    };
    const first = await enqueueJob(queue, db, payload);
    const second = await enqueueJob(queue, db, payload);

    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  it("persists future scheduling on the primary queue", async () => {
    const startAfter = new Date(Date.now() + 60_000);
    const jobId = await enqueueJob(
      queue,
      db,
      {
        taskType: "close_public_giveaway",
        entityId: "10000000-0000-4000-8000-000000000014",
      },
      { startAfter },
    );

    const [job] = await queue.findJobs(LUCKY_MASTODON_PRIMARY_QUEUE, {
      id: jobId,
    });
    expect(job?.startAfter.getTime()).toBeGreaterThanOrEqual(
      startAfter.getTime(),
    );
  });

  it("continues processing through polling when LISTEN/NOTIFY is unavailable", async () => {
    const fallbackWorker = new PgBoss({
      ...createJobQueueRuntimeOptions(connectionString, "worker"),
      useListenNotify: false,
    });
    await fallbackWorker.start();
    try {
      let resolveHandled: (marker: string) => void = () => undefined;
      const handled = new Promise<string>((resolve) => {
        resolveHandled = resolve;
      });
      await fallbackWorker.work<{ marker: string }>(
        LUCKY_MASTODON_PRIMARY_QUEUE,
        { pollingIntervalSeconds: 0.5 },
        async ([job]) => {
          resolveHandled(job.data.marker);
        },
      );
      await queue.send(
        LUCKY_MASTODON_PRIMARY_QUEUE,
        { marker: "polling-fallback" },
        { singletonKey: "polling-fallback" },
      );

      await expect(handled).resolves.toBe("polling-fallback");
    } finally {
      await fallbackWorker.stop({ graceful: true });
    }
  });

  it("recovers an expired active job for another attempt", async () => {
    const id = await queue.send(
      LUCKY_MASTODON_PRIMARY_QUEUE,
      { marker: "expired-job" },
      {
        deadLetter: LUCKY_MASTODON_DEAD_LETTER_QUEUE,
        expireInSeconds: 1,
        retryDelay: 1,
        retryLimit: 1,
        singletonKey: "expired-job",
      },
    );
    if (!id) {
      throw new Error("TEST_JOB_NOT_CREATED");
    }
    await expect(
      queue.fetch(LUCKY_MASTODON_PRIMARY_QUEUE),
    ).resolves.toHaveLength(1);

    await new Promise((resolve) => setTimeout(resolve, 1_100));
    await queue.supervise(LUCKY_MASTODON_PRIMARY_QUEUE);

    const [recovered] = await queue.findJobs(LUCKY_MASTODON_PRIMARY_QUEUE, {
      id,
    });
    expect(recovered).toMatchObject({
      id,
      retryCount: 0,
      state: "retry",
    });
    expect(recovered?.startAfter.getTime()).toBeGreaterThan(
      recovered?.startedOn.getTime() ?? 0,
    );
  });

  it("routes a terminally failed job to the dead-letter queue", async () => {
    const id = await queue.send(
      LUCKY_MASTODON_PRIMARY_QUEUE,
      { marker: "dead-letter" },
      {
        deadLetter: LUCKY_MASTODON_DEAD_LETTER_QUEUE,
        retryLimit: 0,
        singletonKey: "dead-letter",
      },
    );
    if (!id) {
      throw new Error("TEST_JOB_NOT_CREATED");
    }
    await expect(
      queue.fetch(LUCKY_MASTODON_PRIMARY_QUEUE),
    ).resolves.toHaveLength(1);
    await queue.fail(LUCKY_MASTODON_PRIMARY_QUEUE, id);

    await expect(
      queue.findJobs(LUCKY_MASTODON_DEAD_LETTER_QUEUE),
    ).resolves.toEqual([
      expect.objectContaining({
        sourceName: LUCKY_MASTODON_PRIMARY_QUEUE,
      }),
    ]);
  });
});
