import { createJobQueue } from "@lucky-mastodon/db";
import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { expect, type Page, test } from "@playwright/test";
import { Pool } from "pg";
import {
  createLocalTestClient,
  type MastodonEngagementScenarioName,
  type MastodonOrganizerOrigin,
} from "../compose/local-test-client";

const messages = getWebMessages("zh-CN").PublicGiveaway;
const databaseUrl = requiredEnvironment("PLAYWRIGHT_DATABASE_URL");
const externalFakeOrigin = requiredEnvironment("EXTERNAL_FAKE_ORIGIN");
const mastodonControlOrigin = requiredEnvironment("MASTODON_CONTROL_ORIGIN");
const otherMastodonOrigin = requiredEnvironment(
  "PLAYWRIGHT_OTHER_MASTODON_ORIGIN",
);
const webOrigin = requiredEnvironment("PLAYWRIGHT_BASE_URL");
const client = createLocalTestClient({
  externalFakeOrigin: mastodonControlOrigin,
  expectedWebOrigin: webOrigin,
  timeoutMs: 120_000,
});
const pool = new Pool({ connectionString: databaseUrl, max: 2 });
const jobQueue = createJobQueue(databaseUrl, "producer");

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  await jobQueue.start();
});

test.afterAll(async () => {
  await jobQueue.stop({ graceful: true });
  await pool.end();
});

test.beforeEach(async ({ context }) => {
  await resetDatabase();
  await context.clearCookies();
  await client.clearMastodonFault();
});

test("recovers exactly one mention received across a stream disconnect", async () => {
  test.setTimeout(120_000);
  await client.configureMastodon({
    scenario: "supported-public",
    organizerOrigin: "configured",
  });
  await expect.poll(() => notificationCheckpoint()).toBe("0");
  await client.configureMastodonFault({
    origin: "configured",
    phase: "stream_active",
    kind: "disconnect",
  });
  await client.emitMastodonNotification();
  await client.clearMastodonFault({
    origin: "configured",
    phase: "stream_active",
  });
  await expect
    .poll(async () => JSON.stringify(await ingressRecoveryState()), {
      timeout: 90_000,
    })
    .toContain('"publicationCount":1');
  const { creationUrl } = await client.waitForCreationLink();
  expect(new URL(creationUrl).origin).toBe(webOrigin);

  await expect
    .poll(
      async () => {
        const result = await pool.query<{
          state: string;
          validity_seconds_applied: number | null;
        }>(
          `SELECT bot_publications.state,
                  creation_links.validity_seconds_applied
             FROM bot_publications
             JOIN creation_links
               ON creation_links.delivery_publication_id =
                  bot_publications.publication_id
            WHERE bot_publications.kind = 'creation_link'`,
        );
        return result.rows[0] ?? null;
      },
      { timeout: 60_000 },
    )
    .toEqual({
      state: "published",
      validity_seconds_applied: 172_800,
    });
  const state = await client.readState();
  expect(state.mastodon.publicationCount).toBe(1);
  expect(state.mastodon.publications).toEqual([
    expect.objectContaining({ kind: "creation_link", visibility: "direct" }),
  ]);
});

test("reconciles an accepted creation-link response without posting twice", async () => {
  test.setTimeout(90_000);
  await client.configureMastodon({
    scenario: "supported-public",
    organizerOrigin: "configured",
  });
  await client.configureMastodonFault({
    origin: "configured",
    phase: "publication",
    kind: "accepted_then_lost",
    remaining: 1,
  });

  await client.emitMastodonNotification();
  await client.waitForCreationLink();

  const state = await client.readState();
  expect(state.mastodon.publicationCount).toBe(1);
  expect(state.mastodon.publicationAttempts).toBeGreaterThanOrEqual(1);
  expect(state.mastodon.publications).toEqual([
    expect.objectContaining({ kind: "creation_link", visibility: "direct" }),
  ]);
});

test("restores authorization and confirmation after organizer-instance interruptions", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { creationUrl } = await client.prepareCreationFlow({
    organizerOrigin: "other",
    mastodonScenario: "supported-public",
    model: { scenario: "complete" },
  });
  await page.goto(creationUrl);

  await client.configureMastodonFault({
    origin: "other",
    phase: "oauth_token",
    kind: "maintenance",
    remaining: 1,
  });
  await page.goto(await authorizationCallback(page, "other"));
  await expect(page).toHaveURL(
    /oauthError=authorization_temporarily_unavailable/u,
  );
  await expect(
    page.getByText(messages.failures.authorizationTemporarilyUnavailable),
  ).toBeVisible();

  await page.goto(await authorizationCallback(page, "other"));
  await expect(
    page.getByRole("heading", { name: messages.confirmation.title }),
  ).toBeVisible();
  const draft = {
    title: `Recovered settings ${Date.now()}`,
    deadline: formatLocalDateTime(
      new Date(Date.now() + 20 * 60_000),
      "Asia/Shanghai",
    ),
    winnerCount: "2",
  };
  await fillDraft(page, draft);
  await client.configureMastodonFault({
    origin: "other",
    phase: "target_read",
    kind: "connection_reset",
  });
  await page
    .getByRole("button", { name: messages.confirmation.submit })
    .click();
  await expect(
    page.getByText(
      messages.confirmation.errors.confirmationTemporarilyUnavailable,
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByLabel(messages.confirmation.fields.title)).toHaveValue(
    draft.title,
  );
  await expect(
    page.getByLabel(messages.confirmation.fields.deadline),
  ).toHaveValue(draft.deadline);
  await expect(
    page.getByLabel(messages.confirmation.fields.winnerCount),
  ).toHaveValue(draft.winnerCount);

  await client.clearMastodonFault({
    origin: "other",
    phase: "target_read",
  });
  await page
    .getByRole("button", { name: messages.confirmation.submit })
    .click();
  await expect(page.getByRole("status")).toContainText(
    messages.confirmation.success.created,
  );
  await expect.poll(async () => eventCountByTitle(draft.title)).toBe(1);
});

test("resumes partial candidate freezing and keeps the draw when result publication is permanently rejected", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const title = `Recovered freeze ${Date.now()}`;
  await openAuthorizedCreation(
    page,
    "other",
    "candidate-requires-randomness",
    "reply",
  );
  await fillDraft(page, {
    title,
    deadline: formatLocalDateTime(
      new Date(Date.now() + 20 * 60_000),
      "Asia/Shanghai",
    ),
    winnerCount: "1",
    eligibilityRule: "reply",
  });
  await page
    .getByRole("button", { name: messages.confirmation.submit })
    .click();
  await expect(page.getByRole("status")).toContainText(
    messages.confirmation.success.created,
  );
  const event = await loadEvent(title);
  await expect
    .poll(() => publicationState(event.eventId, "event_notification"))
    .toBe("published");

  await client.configureMastodonFault({
    origin: "other",
    phase: "reply_context",
    kind: "maintenance",
  });
  await client.configureMastodonFault({
    origin: "configured",
    phase: "publication",
    kind: "permanent_rejection",
  });
  await pool.query(
    `UPDATE public_giveaways
        SET deadline_at = now() - interval '1 second', updated_at = now()
      WHERE event_id = $1`,
    [event.eventId],
  );
  await advanceJob("close_public_giveaway", event.eventId);

  await expect
    .poll(() => eventState(event.eventId), { timeout: 30_000 })
    .toBe("freeze_delayed");
  await page.goto(`/zh-CN/giveaways/${event.publicId}`);
  await expect(
    page.getByText(messages.details.stages.drawingDelayed, { exact: true }),
  ).toBeVisible();

  await client.clearMastodonFault({
    origin: "other",
    phase: "reply_context",
  });
  await advanceJob(
    "recover_instance_operation",
    await activeRecoveryId("organizer_freeze"),
  );
  await expect
    .poll(() => eventState(event.eventId), { timeout: 90_000 })
    .toBe("awaiting_randomness");
  await advanceJob("wait_public_randomness", event.eventId);
  await expect
    .poll(() => eventState(event.eventId), { timeout: 30_000 })
    .toBe("drawn");
  await expect
    .poll(() => publicationState(event.eventId, "result_notification"), {
      timeout: 30_000,
    })
    .toBe("permanent_failed");
  const beforeReload = await frozenResult(event.eventId);
  expect(beforeReload.candidateCount).toBeGreaterThan(0);
  expect(beforeReload.resultCount).toBe(1);

  await page.reload();
  await expect(
    page.getByText(messages.details.stages.frozen, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(messages.details.stages.result, { exact: true }),
  ).toBeVisible();
  await page
    .getByText(messages.details.stages.publicationFailed, { exact: true })
    .click();
  await expect(
    page.getByText(messages.details.values.publicationFailed, { exact: true }),
  ).toBeVisible();
  expect(await frozenResult(event.eventId)).toEqual(beforeReload);
  await client.clearMastodonFault({
    origin: "configured",
    phase: "publication",
  });
});

async function openAuthorizedCreation(
  page: Page,
  organizerOrigin: MastodonOrganizerOrigin,
  scenario: "supported-public" | "candidate-requires-randomness",
  engagementScenario: MastodonEngagementScenarioName = "favorite",
): Promise<string> {
  const { creationUrl } = await client.prepareCreationFlow({
    organizerOrigin,
    mastodonScenario: scenario,
    engagementScenario,
    model: { scenario: "complete" },
  });
  await page.goto(creationUrl);
  await page.goto(await authorizationCallback(page, organizerOrigin));
  await expect(
    page.getByRole("heading", { name: messages.confirmation.title }),
  ).toBeVisible();
  return creationUrl;
}

async function authorizationCallback(
  page: Page,
  organizerOrigin: MastodonOrganizerOrigin,
): Promise<string> {
  const href = await page
    .getByRole("link", { name: messages.authorization.cta })
    .getAttribute("href");
  if (!href) throw new Error("Authorization start link is missing.");
  const start = await page.request.get(new URL(href, webOrigin).toString(), {
    maxRedirects: 0,
  });
  expect(start.status()).toBe(307);
  const authorizationUrl = start.headers().location;
  if (!authorizationUrl) throw new Error("Authorization redirect is missing.");
  const source = new URL(authorizationUrl);
  const mapped = new URL(
    `${source.pathname}${source.search}`,
    externalFakeOrigin,
  );
  const authorization = await fetch(mapped, {
    redirect: "manual",
    headers:
      organizerOrigin === "other"
        ? { "x-lucky-mastodon-test-origin": otherMastodonOrigin }
        : undefined,
  });
  expect(authorization.status).toBe(302);
  const callback = authorization.headers.get("location");
  if (!callback) throw new Error("OAuth callback is missing.");
  return callback;
}

async function fillDraft(
  page: Page,
  input: {
    title: string;
    deadline: string;
    winnerCount: string;
    eligibilityRule?: "favorite" | "boost" | "reply";
  },
): Promise<void> {
  await page.getByLabel(messages.confirmation.fields.title).fill(input.title);
  await page
    .getByLabel(messages.confirmation.fields.deadline)
    .fill(input.deadline);
  await page
    .getByLabel(messages.confirmation.fields.winnerCount)
    .fill(input.winnerCount);
  await page
    .getByRole("checkbox", {
      name: messages.confirmation.fields[input.eligibilityRule ?? "favorite"],
    })
    .check();
}

async function resetDatabase(): Promise<void> {
  await pool.query(`DO $$
    DECLARE table_list text;
    BEGIN
      SELECT string_agg(format('%I.%I', schemaname, tablename), ', ')
        INTO table_list
        FROM pg_tables
       WHERE schemaname = 'public'
         AND tablename NOT IN ('mastodon_instance_connections', 'accounts');
      IF table_list IS NOT NULL THEN
        EXECUTE 'TRUNCATE TABLE ' || table_list || ' RESTART IDENTITY CASCADE';
      END IF;
    END $$;
    DELETE FROM mastodon_instance_connections
      WHERE credential_source = 'dynamic';
    DELETE FROM accounts
      WHERE canonical_actor_uri IS DISTINCT FROM
        'https://configured.test/users/lucky_bot';
    DELETE FROM pgboss.job
      WHERE name IN ('lucky_mastodon_work', 'lucky_mastodon_dead_letter');
    INSERT INTO notification_checkpoints (
      bot_instance_connection_id,
      last_committed_notification_id,
      initialized_at,
      updated_at
    )
    SELECT instance_connection_id, '0', now(), now()
      FROM mastodon_instance_connections
     WHERE credential_source = 'configured'
       AND status = 'active'
    ON CONFLICT (bot_instance_connection_id) DO UPDATE
      SET last_committed_notification_id = EXCLUDED.last_committed_notification_id,
          updated_at = EXCLUDED.updated_at;`);
}

async function eventCountByTitle(title: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT count(*) FROM public_giveaways WHERE title = $1`,
    [title],
  );
  return Number(result.rows[0]?.count ?? 0);
}

async function notificationCheckpoint(): Promise<string | null> {
  const result = await pool.query<{
    last_committed_notification_id: string | null;
  }>(`SELECT last_committed_notification_id FROM notification_checkpoints`);
  return result.rows[0]?.last_committed_notification_id ?? null;
}

async function loadEvent(title: string): Promise<{
  eventId: string;
  publicId: string;
}> {
  const result = await pool.query<{ event_id: string; public_id: string }>(
    `SELECT event_id, public_id FROM public_giveaways WHERE title = $1`,
    [title],
  );
  const event = result.rows[0];
  if (!event) throw new Error("Giveaway was not persisted.");
  return { eventId: event.event_id, publicId: event.public_id };
}

async function eventState(eventId: string): Promise<string | null> {
  const result = await pool.query<{ state: string }>(
    `SELECT state FROM public_giveaways WHERE event_id = $1`,
    [eventId],
  );
  return result.rows[0]?.state ?? null;
}

async function publicationState(
  eventId: string,
  kind: "event_notification" | "result_notification",
): Promise<string | null> {
  const result = await pool.query<{ state: string }>(
    `SELECT state
       FROM bot_publications
      WHERE event_id = $1 AND kind = $2
      ORDER BY created_at DESC
      LIMIT 1`,
    [eventId, kind],
  );
  return result.rows[0]?.state ?? null;
}

async function advanceJob(taskType: string, entityId: string): Promise<void> {
  const result = await pool.query<{ id: string }>(
    `SELECT id
       FROM pgboss.job
      WHERE name = 'lucky_mastodon_work'
        AND data ->> 'taskType' = $1
        AND data ->> 'entityId' = $2
        AND state IN ('created', 'retry')
      LIMIT 1`,
    [taskType, entityId],
  );
  const jobId = result.rows[0]?.id;
  if (!jobId) {
    throw new Error(`Expected one queued ${taskType} job.`);
  }
  const updated = await jobQueue.update("lucky_mastodon_work", undefined, {
    id: jobId,
    startAfter: new Date(),
  });
  if (updated.updated !== 1) {
    throw new Error(`Expected to advance one queued ${taskType} job.`);
  }
}

async function activeRecoveryId(operationFamily: string): Promise<string> {
  const result = await pool.query<{ recovery_id: string }>(
    `SELECT recovery_id
       FROM instance_operation_recoveries
      WHERE operation_family = $1
        AND state IN ('waiting', 'probing')
      ORDER BY first_failure_at DESC
      LIMIT 1`,
    [operationFamily],
  );
  const recoveryId = result.rows[0]?.recovery_id;
  if (!recoveryId) {
    throw new Error(`Expected an active ${operationFamily} recovery.`);
  }
  return recoveryId;
}

async function frozenResult(eventId: string): Promise<{
  candidateCount: number;
  resultCount: number;
  resultMaterial: string;
}> {
  const result = await pool.query<{
    candidate_count: number;
    result_count: string;
    result_material: string;
  }>(
    `SELECT candidate_snapshots.candidate_count,
            count(winner_results.result_id)::text AS result_count,
            coalesce(
              string_agg(
                winner_results.result_id::text || ':' ||
                winner_results.outcome,
                ','
              ),
              ''
            ) AS result_material
       FROM candidate_snapshots
       LEFT JOIN winner_results
         ON winner_results.snapshot_id = candidate_snapshots.snapshot_id
      WHERE candidate_snapshots.event_id = $1
      GROUP BY candidate_snapshots.candidate_count`,
    [eventId],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Frozen result was not persisted.");
  return {
    candidateCount: row.candidate_count,
    resultCount: Number(row.result_count),
    resultMaterial: row.result_material,
  };
}

async function ingressRecoveryState() {
  const [state, receipts, checkpoint, jobs, recoveries] = await Promise.all([
    client.readState(),
    pool.query<{ processing_state: string }>(
      `SELECT processing_state
         FROM inbound_notifications
        ORDER BY raw_received_at`,
    ),
    pool.query<{ last_committed_notification_id: string | null }>(
      `SELECT last_committed_notification_id
         FROM notification_checkpoints`,
    ),
    pool.query<{ state: string; task_type: string | null }>(
      `SELECT state, data ->> 'taskType' AS task_type
         FROM pgboss.job
        WHERE name = 'lucky_mastodon_work'
        ORDER BY created_on`,
    ),
    pool.query<{ operation_family: string; state: string }>(
      `SELECT operation_family, state
         FROM instance_operation_recoveries
        ORDER BY first_failure_at`,
    ),
  ]);
  return {
    publicationCount: state.mastodon.publicationCount,
    receipts: receipts.rows,
    checkpoints: checkpoint.rows,
    jobs: jobs.rows,
    recoveries: recoveries.rows,
  };
}

function formatLocalDateTime(value: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required for recovery E2E.`);
  return value;
}
