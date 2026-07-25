import { describe, expect, it } from "vitest";
import {
  createJobQueueRuntimeOptions,
  jobSendOptions,
  LUCKY_MASTODON_DEAD_LETTER_QUEUE,
  LUCKY_MASTODON_PRIMARY_QUEUE,
  parseJobPayload,
  singletonKeyForJob,
} from "./job-queue.js";

describe("job queue contracts", () => {
  it("accepts only allowlisted internal-ID payloads", () => {
    expect(
      parseJobPayload({
        taskType: "process_mention_notification",
        entityId: "10000000-0000-4000-8000-000000000001",
      }),
    ).toEqual({
      taskType: "process_mention_notification",
      entityId: "10000000-0000-4000-8000-000000000001",
    });
    expect(() =>
      parseJobPayload({
        taskType: "send_raw_post",
        entityId: "10000000-0000-4000-8000-000000000001",
      }),
    ).toThrow("JOB_PAYLOAD_INVALID");
  });

  it.each([
    "origin",
    "uri",
    "handle",
    "content",
    "token",
    "credential",
    "error",
  ])("rejects payload field %s", (field) => {
    expect(() =>
      parseJobPayload({
        taskType: "process_mention_notification",
        entityId: "10000000-0000-4000-8000-000000000001",
        [field]: "sensitive",
      }),
    ).toThrow("JOB_PAYLOAD_INVALID");
  });

  it("derives a deterministic content-free singleton key", () => {
    expect(
      singletonKeyForJob({
        taskType: "publish_result_notification",
        entityId: "10000000-0000-4000-8000-000000000001",
        secondaryId: "10000000-0000-4000-8000-000000000002",
      }),
    ).toBe(
      "publish_result_notification:10000000-0000-4000-8000-000000000001:10000000-0000-4000-8000-000000000002",
    );
  });

  it("keeps the legacy freeze payload discriminator and singleton identity", () => {
    const payload = parseJobPayload({
      taskType: "freeze_favorite_candidates",
      entityId: "10000000-0000-4000-8000-000000000001",
      secondaryId: "10000000-0000-4000-8000-000000000002",
    });

    expect(payload).toEqual({
      taskType: "freeze_favorite_candidates",
      entityId: "10000000-0000-4000-8000-000000000001",
      secondaryId: "10000000-0000-4000-8000-000000000002",
    });
    expect(singletonKeyForJob(payload)).toBe(
      "freeze_favorite_candidates:10000000-0000-4000-8000-000000000001:10000000-0000-4000-8000-000000000002",
    );
  });

  it("keeps scheduled-job retention beyond startAfter plus seven days", () => {
    const now = new Date("2026-07-24T10:00:00.000Z");
    const startAfter = new Date("2026-07-31T10:00:00.000Z");
    expect(jobSendOptions({ now, startAfter }).retentionSeconds).toBe(
      14 * 24 * 60 * 60,
    );
  });

  it("uses content-safe queue names and bounded unexpected retries", () => {
    const options = jobSendOptions({
      now: new Date("2026-07-24T10:00:00.000Z"),
    });
    expect(LUCKY_MASTODON_PRIMARY_QUEUE).toBe("lucky_mastodon_work");
    expect(LUCKY_MASTODON_DEAD_LETTER_QUEUE).toBe("lucky_mastodon_dead_letter");
    expect(options).toMatchObject({
      retryLimit: 5,
      retryBackoff: true,
      retryDelay: 1,
      retryDelayMax: 120,
      deadLetter: LUCKY_MASTODON_DEAD_LETTER_QUEUE,
      deleteAfterSeconds: 7 * 24 * 60 * 60,
    });
  });

  it("disables schema mutation in every runtime role", () => {
    expect(
      createJobQueueRuntimeOptions("postgres://example", "producer"),
    ).toMatchObject({
      connectionString: "postgres://example",
      createSchema: false,
      migrate: false,
      schedule: false,
      supervise: false,
      useListenNotify: true,
    });
    expect(
      createJobQueueRuntimeOptions("postgres://example", "worker"),
    ).toMatchObject({
      createSchema: false,
      migrate: false,
      schedule: false,
      supervise: true,
      useListenNotify: true,
    });
  });
});
