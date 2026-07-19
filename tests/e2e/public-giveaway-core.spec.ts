import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { expect, type Page, test } from "@playwright/test";
import { Pool } from "pg";
import { captureE2eScreenshot } from "./support/screenshots";

const messages = getWebMessages("zh-CN").PublicGiveaway;
const databaseUrl = requiredEnvironment("PLAYWRIGHT_DATABASE_URL");
const externalFakeOrigin = requiredEnvironment("EXTERNAL_FAKE_ORIGIN");
const pool = new Pool({ connectionString: databaseUrl, max: 2 });

test.describe.configure({ mode: "serial" });

test.afterAll(async () => {
  await pool.end();
});

test("completes the public manual path with timezone and retry recovery", async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const title = `Core path ${Date.now()}`;

  await context.addInitScript(() => {
    const original = Intl.DateTimeFormat.prototype.resolvedOptions;
    Intl.DateTimeFormat.prototype.resolvedOptions = function resolvedOptions() {
      return { ...original.call(this), timeZone: "Mars/Olympus_Mons" };
    };
  });

  const creationUrl = await openAuthorizedCreationPage(
    page,
    "candidate-requires-randomness",
    testInfo,
  );
  await expect(
    page.getByText(messages.confirmation.context.public),
  ).toBeVisible();
  await expect(
    page.getByText(messages.confirmation.timezone.fallback),
  ).toBeVisible();

  const initialModelState = await readModelState();
  expect(initialModelState.requestCount).toBe(0);
  await expect(
    page.getByRole("button", { name: messages.confirmation.ai.request }),
  ).toBeDisabled();
  await expect(
    page.getByText(messages.confirmation.ai.hostDeclaration),
  ).toBeVisible();

  await page
    .getByRole("button", { name: messages.confirmation.submit })
    .click();
  const validation = page
    .getByRole("alert")
    .filter({ hasText: messages.confirmation.errors.deadlineRequired });
  await expect(validation).toContainText(
    messages.confirmation.errors.deadlineRequired,
  );
  await expect(validation).toContainText(
    messages.confirmation.errors.winnerCountRequired,
  );
  await expect(validation).toContainText(
    messages.confirmation.errors.eligibilityRequired,
  );
  expect(
    await validation.evaluate((element) => document.activeElement === element),
  ).toBe(true);

  const timezone = page.getByRole("combobox", {
    name: messages.confirmation.fields.displayTimezone,
  });
  await timezone.press("ArrowDown");
  const timezoneSearch = page.getByRole("searchbox", {
    name: messages.confirmation.timezone.searchPlaceholder,
  });
  await timezoneSearch.fill("纽约");
  await timezoneSearch.press("ArrowDown");
  await timezoneSearch.press("Enter");
  await expect(page.locator('input[name="displayTimezone"]')).toHaveValue(
    "America/New_York",
  );
  await timezone.press("ArrowDown");
  await page
    .getByRole("searchbox", {
      name: messages.confirmation.timezone.searchPlaceholder,
    })
    .fill("Not/A-Timezone");
  await expect(
    page.getByText(messages.confirmation.timezone.noResults),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator('input[name="displayTimezone"]')).toHaveValue(
    "America/New_York",
  );
  await page.keyboard.press("Escape");

  const deadline = page.getByLabel(messages.confirmation.fields.deadline);
  await deadline.fill("2027-03-14T02:30");
  await expect(
    page.getByText(messages.confirmation.preview.invalid),
  ).toBeVisible();
  const validDeadline = formatLocalDateTime(
    new Date(Date.now() + 20 * 60_000),
    "America/New_York",
  );
  await deadline.fill(validDeadline);
  await expect(timezone).toContainText(/UTC[-+]\d{2}:\d{2}.*纽约/);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await timezone.press("ArrowDown");
  const popover = page.getByRole("listbox", {
    name: messages.confirmation.fields.displayTimezone,
  });
  await expect(popover).toBeVisible();
  const popoverBox = await popover.boundingBox();
  expect(popoverBox).not.toBeNull();
  expect((popoverBox?.x ?? 0) + (popoverBox?.width ?? 0)).toBeLessThanOrEqual(
    390,
  );
  await page.keyboard.press("Escape");

  await page.getByLabel(messages.confirmation.fields.title).fill(title);
  await page.getByLabel(messages.confirmation.fields.winnerCount).fill("1");
  await page
    .getByRole("radio", { name: messages.confirmation.fields.favoriteOnly })
    .check();
  await expect(
    page.getByRole("radio", {
      name: messages.confirmation.fields.favoriteOnly,
    }),
  ).toBeChecked();

  const actionPattern = `${new URL(creationUrl).origin}/create/**`;
  await page.route(actionPattern, async (route) => {
    if (route.request().method() === "POST") {
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
    }
    await route.continue();
  });
  await page
    .getByRole("button", { name: messages.confirmation.submit })
    .click();
  await expect(page.getByRole("status")).toContainText(
    messages.confirmation.submitting,
    { timeout: 1_000 },
  );
  await expect(page.getByRole("status")).toContainText(
    messages.confirmation.success.created,
  );
  await page.unroute(actionPattern);
  const createdDestination = await page
    .getByRole("link", { name: messages.confirmation.success.view })
    .getAttribute("href");
  expect(createdDestination).toBeTruthy();
  await captureE2eScreenshot(page, testInfo, "confirmation-success");

  const retryPage = await context.newPage();
  await retryPage.goto(creationUrl);
  await expect(
    retryPage.getByRole("heading", { name: messages.confirmation.title }),
  ).toBeVisible();
  await fillManualDraft(retryPage, {
    title: "A changed retry title",
    deadline: formatLocalDateTime(
      new Date(Date.now() + 25 * 60_000),
      "Asia/Shanghai",
    ),
  });
  await retryPage
    .getByRole("button", { name: messages.confirmation.submit })
    .click();
  await expect(retryPage.getByRole("status")).toContainText(
    messages.confirmation.success.alreadyCreated,
  );
  await expect(
    retryPage.getByRole("link", { name: messages.confirmation.success.view }),
  ).toHaveAttribute("href", createdDestination ?? "");
  await retryPage.close();

  const event = await loadEventByTitle(title);
  expect(createdDestination).toBe(`/zh-CN/giveaways/${event.publicId}`);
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

test("keeps unlisted AI assistance bounded and converges concurrent recovery", async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await resetCoreDatabase();
  await context.clearCookies();
  const creationUrl = await openAuthorizedCreationPage(
    page,
    "supported-unlisted",
    testInfo,
  );
  await expect(
    page.getByText(messages.confirmation.context.unlisted),
  ).toBeVisible();
  await expect(
    page.getByText(messages.confirmation.ai.disclosureDescription),
  ).toBeVisible();
  await expect(page.getByText(messages.confirmation.ai.excluded)).toBeVisible();

  await selectModelScenario("partial", 100);
  const aiButton = page.getByRole("button", {
    name: messages.confirmation.ai.request,
  });
  await expect(aiButton).toBeDisabled();
  expect((await readModelState()).requestCount).toBe(0);
  await page
    .getByRole("checkbox", { name: messages.confirmation.ai.consent })
    .check();
  await aiButton.click();
  await expect(
    page.getByRole("button", { name: messages.confirmation.ai.requesting }),
  ).toBeVisible({ timeout: 1_000 });
  await expect(page.getByText(messages.confirmation.ai.partial)).toBeVisible();
  await expect(page.getByLabel(messages.confirmation.fields.title)).toHaveValue(
    "部分信息抽奖",
  );
  await expect(page.getByText(messages.confirmation.ai.provenance)).toHaveCount(
    2,
  );
  await expect(
    page.getByRole("radio", {
      name: messages.confirmation.fields.favoriteOnly,
    }),
  ).not.toBeChecked();
  assertContentFreeModelState(await readModelState(), 1);

  const preservedTitle = "组织者保留标题";
  await page
    .getByLabel(messages.confirmation.fields.title)
    .fill(preservedTitle);
  await selectModelScenario("server-failure");
  await page
    .getByRole("button", { name: messages.confirmation.ai.retry })
    .click();
  await expect(
    page.getByText(messages.confirmation.ai.providerUnavailable),
  ).toBeVisible();
  await expect(page.getByLabel(messages.confirmation.fields.title)).toHaveValue(
    preservedTitle,
  );
  assertContentFreeModelState(await readModelState(), 1);

  await selectModelScenario("delayed", 1_000);
  await page
    .getByRole("button", { name: messages.confirmation.ai.retry })
    .click();
  await expect(page.getByText(messages.confirmation.ai.timeout)).toBeVisible({
    timeout: 2_000,
  });
  await page.waitForTimeout(1_100);
  await expect(page.getByLabel(messages.confirmation.fields.title)).toHaveValue(
    preservedTitle,
  );
  assertContentFreeModelState(await readModelState(), 1);

  await selectModelScenario("malformed");
  await page
    .getByRole("button", { name: messages.confirmation.ai.retry })
    .click();
  await expect(
    page.getByText(messages.confirmation.ai.invalidOutput),
  ).toBeVisible();
  assertContentFreeModelState(await readModelState(), 1);

  await selectModelScenario("empty");
  await page
    .getByRole("button", { name: messages.confirmation.ai.retry })
    .click();
  await expect(
    page.getByText(messages.confirmation.ai.limitReached),
  ).toBeVisible();
  assertContentFreeModelState(await readModelState(), 1);
  expect(await loadAssistanceAttemptCount()).toBe(5);

  await selectModelScenario("complete");
  const exhaustedButton = page.getByRole("button", {
    name: messages.confirmation.ai.retry,
  });
  await expect(exhaustedButton).toBeDisabled();
  await page.waitForTimeout(300);
  assertContentFreeModelState(await readModelState(), 0);

  const finalTitle = `Unlisted recovered ${Date.now()}`;
  const finalDeadline = formatLocalDateTime(
    new Date(Date.now() + 20 * 60_000),
    "Asia/Shanghai",
  );
  await fillManualDraft(page, {
    title: finalTitle,
    deadline: finalDeadline,
    preserveWinnerCount: true,
  });

  const concurrentPage = await context.newPage();
  await concurrentPage.goto(creationUrl);
  await expect(
    concurrentPage.getByRole("heading", { name: messages.confirmation.title }),
  ).toBeVisible();
  await fillManualDraft(concurrentPage, {
    title: finalTitle,
    deadline: finalDeadline,
    winnerCount: "2",
  });

  const actionPattern = "**/create/**";
  let withheldResponse = "";
  await page.route(actionPattern, async (route) => {
    if (route.request().method() !== "POST" || withheldResponse) {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    withheldResponse = await response.text();
    await route.abort("failed");
  });

  await Promise.all([
    page.getByRole("button", { name: messages.confirmation.submit }).click(),
    concurrentPage
      .getByRole("button", { name: messages.confirmation.submit })
      .click(),
  ]);
  await expect
    .poll(() => withheldResponse, { timeout: 5_000 })
    .toContain("success");
  await expect(concurrentPage.getByRole("status")).toContainText(
    /抽奖已创建|这个抽奖已经创建/,
  );
  const concurrentDestination = await concurrentPage
    .getByRole("link", { name: messages.confirmation.success.view })
    .getAttribute("href");
  expect(concurrentDestination).toBeTruthy();
  await page.unroute(actionPattern);

  await page.reload();
  await expect(
    page.getByRole("heading", { name: messages.confirmation.title }),
  ).toBeVisible();
  await fillManualDraft(page, {
    title: "Ignored after commit",
    deadline: formatLocalDateTime(
      new Date(Date.now() + 30 * 60_000),
      "Asia/Shanghai",
    ),
  });
  await page
    .getByRole("button", { name: messages.confirmation.submit })
    .click();
  await expect(page.getByRole("status")).toContainText(
    messages.confirmation.success.alreadyCreated,
  );
  await expect(
    page.getByRole("link", { name: messages.confirmation.success.view }),
  ).toHaveAttribute("href", concurrentDestination ?? "");

  const event = await loadEventByTitle(finalTitle);
  expect(concurrentDestination).toBe(`/zh-CN/giveaways/${event.publicId}`);
  expect(await loadWinnerCount(event.eventId)).toBe(2);
  await expectGiveawaySingleton(event.eventId);
  await expect
    .poll(
      async () =>
        (await readMastodonState()).publications.find((publication) =>
          publication.idempotencyKey?.includes(":event_notification:"),
        )?.visibility,
      { timeout: 20_000 },
    )
    .toBe("unlisted");
  await captureE2eScreenshot(page, testInfo, "unlisted-idempotent-recovery");
  await concurrentPage.close();
});

function dataValue(page: Page, label: string) {
  return page
    .locator("dt", { hasText: label })
    .locator("xpath=following-sibling::dd[1]");
}

async function openAuthorizedCreationPage(
  page: Page,
  scenario: string,
  testInfo: Parameters<typeof captureE2eScreenshot>[1],
): Promise<string> {
  await selectMastodonScenario(scenario);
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
  const publication = (await readMastodonState()).publications.find(
    (candidate) => candidate.idempotencyKey?.includes(":creation_link:"),
  );
  expect(publication).toMatchObject({ visibility: "direct" });
  const creationUrl = publication?.status.match(/https?:\/\/\S+/)?.[0];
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
  return creationUrl ?? "";
}

async function fillManualDraft(
  page: Page,
  values: {
    title: string;
    deadline: string;
    winnerCount?: string;
    preserveWinnerCount?: boolean;
  },
): Promise<void> {
  await page.getByLabel(messages.confirmation.fields.title).fill(values.title);
  await page
    .getByLabel(messages.confirmation.fields.deadline)
    .fill(values.deadline);
  if (!values.preserveWinnerCount) {
    await page
      .getByLabel(messages.confirmation.fields.winnerCount)
      .fill(values.winnerCount ?? "1");
  }
  await page
    .getByRole("radio", { name: messages.confirmation.fields.favoriteOnly })
    .check();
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

async function selectModelScenario(
  scenario: string,
  delayMs = 0,
): Promise<void> {
  const response = await fetch(
    new URL("/model/__test/scenario", externalFakeOrigin),
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scenario, delayMs }),
    },
  );
  expect(response.ok).toBe(true);
}

interface ModelState {
  scenario: string;
  delayMs: number;
  requestCount: number;
  invalidEnvelopeCount: number;
}

async function readModelState(): Promise<ModelState> {
  const response = await fetch(
    new URL("/model/__test/state", externalFakeOrigin),
  );
  expect(response.ok).toBe(true);
  return (await response.json()) as ModelState;
}

function assertContentFreeModelState(
  state: ModelState,
  expectedRequestCount: number,
): void {
  expect(Object.keys(state).sort()).toEqual([
    "delayMs",
    "invalidEnvelopeCount",
    "requestCount",
    "scenario",
  ]);
  expect(state.requestCount).toBe(expectedRequestCount);
  expect(state.invalidEnvelopeCount).toBe(0);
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

async function resetCoreDatabase(): Promise<void> {
  await pool.query(`DO $$
    DECLARE table_list text;
    BEGIN
      SELECT string_agg(format('%I.%I', schemaname, tablename), ', ')
        INTO table_list
        FROM pg_tables
       WHERE schemaname = 'public';
      IF table_list IS NOT NULL THEN
        EXECUTE 'TRUNCATE TABLE ' || table_list || ' RESTART IDENTITY CASCADE';
      END IF;
    END $$;`);
}

async function loadAssistanceAttemptCount(): Promise<number> {
  const result = await pool.query<{ ai_assistance_attempt_count: number }>(
    `SELECT ai_assistance_attempt_count FROM creation_links`,
  );
  const row = result.rows[0];
  if (!row) throw new Error("Creation link was not persisted.");
  return row.ai_assistance_attempt_count;
}

async function loadWinnerCount(eventId: string): Promise<number> {
  const result = await pool.query<{ winner_count: number }>(
    `SELECT winner_count FROM public_giveaways WHERE event_id = $1`,
    [eventId],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Giveaway was not persisted.");
  return row.winner_count;
}

async function expectGiveawaySingleton(eventId: string): Promise<void> {
  const [events, authorizations, tasks] = await Promise.all([
    pool.query<{ count: string }>(`SELECT count(*) FROM public_giveaways`),
    pool.query<{ count: string }>(`SELECT count(*) FROM event_authorizations`),
    pool.query<{ task_type: string; count: string }>(
      `SELECT task_type, count(*)
         FROM durable_tasks
        WHERE payload ->> 'eventId' = $1
        GROUP BY task_type`,
      [eventId],
    ),
  ]);
  expect(Number(events.rows[0]?.count)).toBe(1);
  expect(Number(authorizations.rows[0]?.count)).toBe(1);
  expect(
    Object.fromEntries(
      tasks.rows.map((row) => [row.task_type, Number(row.count)]),
    ),
  ).toEqual({ close_public_giveaway: 1, publish_event_notification: 1 });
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
  if (!value) throw new Error(`${name} is required for the core E2E test.`);
  return value;
}
