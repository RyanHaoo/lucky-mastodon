import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { expect, type Page, test } from "@playwright/test";
import { Pool } from "pg";
import { captureE2eScreenshot } from "./support/screenshots";

const messages = getWebMessages("zh-CN").PublicGiveaway;
const databaseUrl = requiredEnvironment("PLAYWRIGHT_DATABASE_URL");
const externalFakeOrigin = requiredEnvironment("EXTERNAL_FAKE_ORIGIN");
const pool = new Pool({ connectionString: databaseUrl, max: 1 });

test.afterAll(async () => {
  await pool.end();
});

test("completes the public favorite giveaway core path", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const title = `Core path ${Date.now()}`;

  await selectMastodonScenario("candidate-requires-randomness");
  await expect
    .poll(emitMentionNotification, {
      message: "Worker should connect to the fake notification stream",
      timeout: 20_000,
    })
    .toBeGreaterThan(0);

  await expect
    .poll(
      async () =>
        (await readMastodonState()).publications.some((publication) =>
          publication.idempotencyKey?.includes(":creation_link:"),
        ),
      { timeout: 20_000 },
    )
    .toBe(true);
  const creationPublication = (await readMastodonState()).publications.find(
    (publication) => publication.idempotencyKey?.includes(":creation_link:"),
  );
  expect(creationPublication).toMatchObject({ visibility: "direct" });
  const creationUrl = creationPublication?.status.match(/https?:\/\/\S+/)?.[0];
  expect(creationUrl).toBeTruthy();

  await page.goto(creationUrl ?? "missing-creation-url");
  await expect(
    page.getByRole("heading", { name: messages.authorization.title }),
  ).toBeVisible();
  await captureE2eScreenshot(page, testInfo, "authorization-page");
  await page.getByRole("link", { name: messages.authorization.cta }).click();
  await expect(
    page.getByRole("heading", { name: messages.confirmation.title }),
  ).toBeVisible();
  await captureE2eScreenshot(page, testInfo, "confirmation-form");

  await page.getByLabel(messages.confirmation.fields.title).fill(title);
  await page
    .getByLabel(messages.confirmation.fields.deadline)
    .fill(formatLocalDateTime(new Date(Date.now() + 10 * 60_000)));
  await page
    .getByLabel(messages.confirmation.fields.displayTimezone)
    .fill("Asia/Shanghai");
  await page
    .getByRole("button", { name: messages.confirmation.submit })
    .click();
  await expect(page.getByRole("status")).toContainText(
    messages.confirmation.success,
  );
  await captureE2eScreenshot(page, testInfo, "confirmation-success");

  const event = await loadEventByTitle(title);
  const detailsPath = `/zh-CN/giveaways/${event.publicId}`;
  await page.goto(detailsPath);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(
    page.getByText(messages.details.stages.ongoing, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(messages.details.fields.candidateCount, { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("@participant_one", { exact: true })).toHaveCount(
    0,
  );
  await captureE2eScreenshot(page, testInfo, "active-public-details");

  await advanceDeadlineAndCloseTask(event.eventId);
  await expect
    .poll(
      async () => {
        const current = await loadEventByTitle(title);
        if (current.state === "failed") {
          throw new Error(
            `Giveaway pipeline failed: ${JSON.stringify(await loadFailureDiagnostics(event.eventId))}`,
          );
        }
        return current.state;
      },
      {
        message: "The real Worker should publish the completed result",
        timeout: 60_000,
      },
    )
    .toBe("result_published");

  const result = await loadPublishedResult(event.eventId);
  const candidateOrder = await loadCandidateOrder(event.eventId);
  const winners = await loadWinners(event.eventId);
  expect(candidateOrder).toEqual([
    "participant_one",
    "participant_three",
    "participant_four",
  ]);
  expect(result).toMatchObject({
    outcome: "selected_winners",
    drawRuleVersion: "0.1.0",
    randomnessRound: "1234567",
  });
  expect(result.randomnessValue).toBe(
    Number(result.randomnessRound).toString(16).padStart(16, "0").repeat(4),
  );
  expect(winners).toHaveLength(1);

  await page.reload();
  const expectedStages = [
    messages.details.stages.eventStart,
    messages.details.stages.frozen,
    messages.details.stages.result,
    messages.details.stages.published,
  ];
  const stageSummaries = await page
    .locator("details > summary")
    .allTextContents();
  expect(stageSummaries).toHaveLength(expectedStages.length);
  for (const [index, stage] of expectedStages.entries()) {
    expect(stageSummaries[index]?.startsWith(stage)).toBe(true);
  }
  await expect(page.locator("details[open]")).toHaveCount(0);

  await page.getByText(messages.details.stages.frozen, { exact: true }).click();
  await expect(
    page.locator("#candidate-list-heading + ol li span:last-child"),
  ).toHaveText(candidateOrder.map((acct) => `@${acct}`));
  await expect(
    dataValue(page, messages.details.fields.snapshotDigest),
  ).toHaveText(result.snapshotDigest);

  await page.getByText(messages.details.stages.result, { exact: true }).click();
  await expect(
    page.getByText(messages.details.fields.outcome, { exact: true }),
  ).toHaveCount(0);
  await expect(
    dataValue(page, messages.details.fields.drawRuleVersion),
  ).toHaveText(result.drawRuleVersion);
  await expect(
    dataValue(page, messages.details.fields.randomnessRound),
  ).toHaveText(result.randomnessRound);
  await expect(
    dataValue(page, messages.details.fields.randomnessValue),
  ).toHaveText(result.randomnessValue);
  await expect(
    page
      .locator("h3", { hasText: messages.details.fields.winners })
      .locator("xpath=following-sibling::ol[1]/li"),
  ).toHaveText(winners.map((winner, index) => `${index + 1}. @${winner}`));

  await page
    .getByText(messages.details.stages.published, { exact: true })
    .click();
  await expect(
    page.getByText(messages.details.complete, { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText(messages.details.fields.publishedAt, { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: messages.details.fields.resultPost }),
  ).toHaveAttribute("href", result.resultTootUrl);
  await captureE2eScreenshot(page, testInfo, "final-completed-details");

  const finalMastodonState = await readMastodonState();
  const eventPublication = finalMastodonState.publications.find((publication) =>
    publication.idempotencyKey?.includes(":event_notification:"),
  );
  const resultPublication = finalMastodonState.publications.find(
    (publication) =>
      publication.idempotencyKey?.includes(":result_notification:"),
  );
  expect(eventPublication).toMatchObject({ visibility: "public" });
  expect(resultPublication).toMatchObject({
    visibility: "public",
    status: expect.stringContaining(`@${winners[0]}`),
  });
});

function dataValue(page: Page, label: string) {
  return page
    .locator("dt", { hasText: label })
    .locator("xpath=following-sibling::dd[1]");
}

async function selectMastodonScenario(scenario: string): Promise<void> {
  const response = await fetch(
    new URL("/mastodon/__test/scenario", externalFakeOrigin),
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scenario }),
    },
  );
  expect(response.ok).toBe(true);
}

async function emitMentionNotification(): Promise<number> {
  const response = await fetch(
    new URL("/mastodon/__test/notifications", externalFakeOrigin),
    { method: "POST" },
  );
  if (!response.ok) return 0;
  const body = (await response.json()) as { recipients?: unknown };
  return typeof body.recipients === "number" ? body.recipients : 0;
}

interface MastodonState {
  publications: {
    id: string;
    status: string;
    visibility: string;
    idempotencyKey: string | null;
  }[];
}

async function readMastodonState(): Promise<MastodonState> {
  const response = await fetch(
    new URL("/mastodon/__test/state", externalFakeOrigin),
  );
  expect(response.ok).toBe(true);
  return (await response.json()) as MastodonState;
}

async function loadEventByTitle(title: string): Promise<{
  eventId: string;
  publicId: string;
  state: string;
  failureCode: string | null;
}> {
  const result = await pool.query<{
    event_id: string;
    public_id: string;
    state: string;
    failure_code: string | null;
  }>(
    `SELECT event_id, public_id, state, failure_code
       FROM public_giveaways
      WHERE title = $1`,
    [title],
  );
  const event = result.rows[0];
  if (!event) throw new Error(`Giveaway ${title} was not persisted.`);
  return {
    eventId: event.event_id,
    publicId: event.public_id,
    state: event.state,
    failureCode: event.failure_code,
  };
}

async function loadFailureDiagnostics(eventId: string): Promise<unknown> {
  const [event, snapshot, randomness, tasks, fakeRandomness] =
    await Promise.all([
      pool.query(
        `SELECT state, failure_code FROM public_giveaways WHERE event_id = $1`,
        [eventId],
      ),
      pool.query(
        `SELECT status, failure_code, collection_cursor
         FROM candidate_snapshots
        WHERE event_id = $1`,
        [eventId],
      ),
      pool.query(
        `SELECT provider, round, status FROM randomness_records WHERE event_id = $1`,
        [eventId],
      ),
      pool.query(
        `SELECT task_type, state, last_error_code
         FROM durable_tasks
        WHERE payload ->> 'eventId' = $1
        ORDER BY created_at`,
        [eventId],
      ),
      fetch(new URL("/randomness/__test/state", externalFakeOrigin)).then(
        (response) => response.json(),
      ),
    ]);
  return {
    event: event.rows[0] ?? null,
    snapshot: snapshot.rows[0] ?? null,
    randomness: randomness.rows[0] ?? null,
    tasks: tasks.rows,
    fakeRandomness,
  };
}

async function advanceDeadlineAndCloseTask(eventId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE public_giveaways
          SET deadline_at = now() - interval '1 second', updated_at = now()
        WHERE event_id = $1`,
      [eventId],
    );
    const task = await client.query(
      `UPDATE durable_tasks
          SET run_at = now(), updated_at = now()
        WHERE task_type = 'close_public_giveaway'
          AND payload ->> 'eventId' = $1
          AND state = 'pending'
      RETURNING task_id`,
      [eventId],
    );
    if (task.rowCount !== 1) {
      throw new Error("Expected one pending close task to advance.");
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function loadCandidateOrder(eventId: string): Promise<string[]> {
  const result = await pool.query<{ display_acct: string }>(
    `SELECT candidates.display_acct
       FROM candidate_snapshots
       JOIN candidates USING (snapshot_id)
      WHERE candidate_snapshots.event_id = $1
      ORDER BY candidates.canonical_position`,
    [eventId],
  );
  return result.rows.map((row) => row.display_acct);
}

async function loadWinners(eventId: string): Promise<string[]> {
  const result = await pool.query<{ acct: string }>(
    `SELECT accounts.acct
       FROM winner_results
       JOIN winners USING (result_id)
       JOIN accounts USING (account_id)
      WHERE winner_results.event_id = $1
      ORDER BY winners.winner_position`,
    [eventId],
  );
  return result.rows.map((row) => row.acct);
}

async function loadPublishedResult(eventId: string): Promise<{
  outcome: string;
  snapshotDigest: string;
  drawRuleVersion: string;
  randomnessRound: string;
  randomnessValue: string;
  resultTootUrl: string;
}> {
  const result = await pool.query<{
    outcome: string;
    snapshot_digest: string;
    draw_rule_version: string;
    round: string;
    value: string;
    mastodon_status_url: string;
  }>(
    `SELECT winner_results.outcome,
            candidate_snapshots.snapshot_digest,
            candidate_snapshots.draw_rule_version,
            randomness_records.round,
            randomness_records.value,
            bot_publications.mastodon_status_url
       FROM public_giveaways
       JOIN winner_results
         ON winner_results.event_id = public_giveaways.event_id
       JOIN candidate_snapshots
         ON candidate_snapshots.snapshot_id = winner_results.snapshot_id
       JOIN randomness_records
         ON randomness_records.event_id = public_giveaways.event_id
       JOIN bot_publications
         ON bot_publications.publication_id = public_giveaways.result_publication_id
      WHERE public_giveaways.event_id = $1`,
    [eventId],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Published giveaway result was not persisted.");
  return {
    outcome: row.outcome,
    snapshotDigest: row.snapshot_digest,
    drawRuleVersion: row.draw_rule_version,
    randomnessRound: row.round,
    randomnessValue: row.value,
    resultTootUrl: row.mastodon_status_url,
  };
}

function formatLocalDateTime(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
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
  if (!value) throw new Error(`${name} is required for the core E2E test.`);
  return value;
}
