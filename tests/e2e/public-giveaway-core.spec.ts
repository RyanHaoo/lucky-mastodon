import { createJobQueue } from "@lucky-mastodon/db";
import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { expect, type Page, test } from "@playwright/test";
import { Pool } from "pg";
import rootPackage from "../../package.json" with { type: "json" };
import {
  type CreationMastodonScenarioName,
  createLocalTestClient,
  type MastodonEngagementScenarioName,
  type MastodonOrganizerOrigin,
} from "../compose/local-test-client";
import { captureE2eScreenshot } from "./support/screenshots";

const messages = getWebMessages("zh-CN").PublicGiveaway;
const databaseUrl = requiredEnvironment("PLAYWRIGHT_DATABASE_URL");
const externalFakeOrigin = requiredEnvironment("EXTERNAL_FAKE_ORIGIN");
const mastodonControlOrigin = requiredEnvironment("MASTODON_CONTROL_ORIGIN");
const otherMastodonOrigin = requiredEnvironment(
  "PLAYWRIGHT_OTHER_MASTODON_ORIGIN",
);
const webOrigin = requiredEnvironment("PLAYWRIGHT_BASE_URL");
const configuredMastodonDomain = "configured.test";
const otherMastodonDomain = new URL(otherMastodonOrigin).hostname;
const expectedDrawRuleVersion = `${rootPackage.version}/canonical-actor-v2`;
const localTestClient = createLocalTestClient({
  externalFakeOrigin: mastodonControlOrigin,
  expectedWebOrigin: webOrigin,
  timeoutMs: 120_000,
});
const pool = new Pool({ connectionString: databaseUrl, max: 2 });
const jobQueue = createJobQueue(databaseUrl, "producer");
type EligibilityRule = "favorite" | "boost" | "reply";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  await jobQueue.start();
});

test.beforeEach(async () => {
  await resetCoreDatabase();
  await localTestClient.clearMastodonFault();
});

test.afterAll(async () => {
  await jobQueue.stop({ graceful: true });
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
    page.getByText(messages.confirmation.context.public, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(messages.confirmation.timezone.fallback),
  ).toBeVisible();

  const initialModelState = (await localTestClient.readState()).model;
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
    .getByRole("checkbox", { name: messages.confirmation.fields.favorite })
    .check();
  await expect(
    page.getByRole("checkbox", {
      name: messages.confirmation.fields.favorite,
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
    `participant_one@${configuredMastodonDomain}`,
    `participant_three@${configuredMastodonDomain}`,
    `participant_four@${configuredMastodonDomain}`,
  ]);
  expect(result).toMatchObject({
    outcome: "selected_winners",
    drawRuleVersion: expectedDrawRuleVersion,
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

  const finalMastodonState = (await localTestClient.readState()).mastodon;
  const eventPublication = finalMastodonState.publications.find(
    (publication) => publication.kind === "event_notification",
  );
  const resultPublication = finalMastodonState.publications.find(
    (publication) => publication.kind === "result_notification",
  );
  expect(eventPublication).toMatchObject({ visibility: "public" });
  expect(resultPublication).toMatchObject({ visibility: "public" });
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
    page.getByText(messages.confirmation.context.unlisted, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(messages.confirmation.ai.disclosureDescription),
  ).toBeVisible();
  await expect(page.getByText(messages.confirmation.ai.excluded)).toBeVisible();

  await localTestClient.configureModel({ scenario: "partial", delayMs: 100 });
  const aiButton = page.getByRole("button", {
    name: messages.confirmation.ai.request,
  });
  await expect(aiButton).toBeDisabled();
  expect((await localTestClient.readState()).model.requestCount).toBe(0);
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
    page.getByRole("checkbox", {
      name: messages.confirmation.fields.favorite,
    }),
  ).not.toBeChecked();
  assertContentFreeModelState((await localTestClient.readState()).model, 1);

  const preservedTitle = "组织者保留标题";
  await page
    .getByLabel(messages.confirmation.fields.title)
    .fill(preservedTitle);
  await localTestClient.configureModel({ scenario: "server-failure" });
  await page
    .getByRole("button", { name: messages.confirmation.ai.retry })
    .click();
  await expect(
    page.getByText(messages.confirmation.ai.providerUnavailable),
  ).toBeVisible();
  await expect(page.getByLabel(messages.confirmation.fields.title)).toHaveValue(
    preservedTitle,
  );
  assertContentFreeModelState((await localTestClient.readState()).model, 1);

  await localTestClient.configureModel({ scenario: "delayed", delayMs: 1_000 });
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
  assertContentFreeModelState((await localTestClient.readState()).model, 1);

  await localTestClient.configureModel({ scenario: "malformed" });
  await page
    .getByRole("button", { name: messages.confirmation.ai.retry })
    .click();
  await expect(
    page.getByText(messages.confirmation.ai.invalidOutput),
  ).toBeVisible();
  assertContentFreeModelState((await localTestClient.readState()).model, 1);

  await localTestClient.configureModel({ scenario: "empty" });
  await page
    .getByRole("button", { name: messages.confirmation.ai.retry })
    .click();
  await expect(
    page.getByText(messages.confirmation.ai.limitReached),
  ).toBeVisible();
  assertContentFreeModelState((await localTestClient.readState()).model, 1);
  expect(await loadAssistanceAttemptCount()).toBe(5);

  await localTestClient.configureModel({ scenario: "complete" });
  const exhaustedButton = page.getByRole("button", {
    name: messages.confirmation.ai.retry,
  });
  await expect(exhaustedButton).toBeDisabled();
  await page.waitForTimeout(300);
  assertContentFreeModelState((await localTestClient.readState()).model, 0);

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
        (await localTestClient.readState()).mastodon.publications.find(
          (publication) => publication.kind === "event_notification",
        )?.visibility,
      { timeout: 20_000 },
    )
    .toBe("unlisted");
  await captureE2eScreenshot(page, testInfo, "unlisted-idempotent-recovery");
  await concurrentPage.close();
});

test("authorizes only the bound actor, browser, state, and status", async ({
  browser,
  context,
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await resetCoreDatabase();
  await context.clearCookies();
  const mismatched = await localTestClient.prepareCreationFlow({
    organizerOrigin: "other",
    mastodonScenario: "oauth-author-mismatch",
    model: { scenario: "complete" },
  });
  await page.goto(mismatched.creationUrl);
  await page.goto(await startAuthorization(page, "other"));
  await expect(page).toHaveURL(/oauthError=oauth_exchange_failed/);
  await expectNoPersistedEvent();

  await resetCoreDatabase();
  await context.clearCookies();
  const denied = await localTestClient.prepareCreationFlow({
    organizerOrigin: "other",
    mastodonScenario: "oauth-denied",
    model: { scenario: "complete" },
  });
  await page.goto(denied.creationUrl);
  await page.goto(await startAuthorization(page, "other"));
  await expect(page).toHaveURL(/oauthError=oauth_denied/);
  await expectNoPersistedEvent();

  await resetCoreDatabase();
  await context.clearCookies();
  const supported = await localTestClient.prepareCreationFlow({
    organizerOrigin: "other",
    mastodonScenario: "supported-public",
    model: { scenario: "complete" },
  });
  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  await Promise.all([
    page.goto(supported.creationUrl),
    otherPage.goto(supported.creationUrl),
  ]);
  const callbacks = await Promise.all([
    startAuthorization(page, "other"),
    startAuthorization(otherPage, "other"),
  ]);

  await Promise.all([
    page.goto(callbacks[1] ?? ""),
    otherPage.goto(callbacks[0] ?? ""),
  ]);
  await expect(page).toHaveURL(/oauthError=browser_binding_mismatch/);
  await expect(otherPage).toHaveURL(/oauthError=browser_binding_mismatch/);
  await expectNoPersistedEvent();
  await captureE2eScreenshot(page, testInfo, "swapped-callback-refused");
  await otherContext.close();
});

test("stops unsafe, incompatible, and malformed instance setup with direct guidance", async () => {
  test.setTimeout(120_000);
  for (const scenario of [
    "cross-origin-redirect",
    "metadata-incompatible",
    "pkce-unsupported",
    "scope-unsupported",
    "response-malformed",
  ] as const) {
    await resetCoreDatabase();
    await localTestClient.prepareUnsupportedFlow({
      organizerOrigin: "other",
      mastodonScenario: scenario,
    });
    await expectNoPersistedEvent();
    const state = await localTestClient.readState();
    expect(state.mastodon.publications).toEqual([
      expect.objectContaining({
        kind: "unsupported_feedback",
        visibility: "direct",
      }),
    ]);
  }
});

for (const organizerOrigin of ["configured", "other"] as const) {
  test(`uses numeric identity fallback and later attaches the ${organizerOrigin}-origin actor URI`, async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await resetCoreDatabase();
    await context.clearCookies();
    await openAuthorizedCreationPage(
      page,
      "actor-uri-missing",
      testInfo,
      organizerOrigin,
    );

    const fallbackAccount = await pool.query<{
      account_id: string;
      canonical_actor_uri: string | null;
      fallback_identity_key: string;
      acct: string;
    }>(
      `SELECT account_id, canonical_actor_uri, fallback_identity_key, acct
         FROM accounts
        WHERE acct LIKE 'organizer%'
        ORDER BY created_at DESC
        LIMIT 1`,
    );
    expect(fallbackAccount.rows[0]).toMatchObject({
      canonical_actor_uri: null,
      fallback_identity_key: expect.stringMatching(/^mastodon-account:/u),
      acct: expect.stringMatching(/^organizer@[^@]+$/u),
    });

    await localTestClient.configureMastodon({
      scenario: "supported-public",
      organizerOrigin,
      preserveState: true,
    });
    const title = `${organizerOrigin}-origin URI attachment ${Date.now()}`;
    await fillManualDraft(page, {
      title,
      deadline: formatLocalDateTime(
        new Date(Date.now() + 20 * 60_000),
        "Asia/Shanghai",
      ),
    });
    await page
      .getByRole("button", { name: messages.confirmation.submit })
      .click();
    await expect(page.getByRole("status")).toContainText(
      messages.confirmation.success.created,
    );

    const attachedAccount = await pool.query<{
      account_id: string;
      canonical_actor_uri: string | null;
    }>(
      `SELECT account_id, canonical_actor_uri
         FROM accounts
        WHERE account_id = $1`,
      [fallbackAccount.rows[0]?.account_id],
    );
    expect(attachedAccount.rows[0]?.account_id).toBe(
      fallbackAccount.rows[0]?.account_id,
    );
    expect(attachedAccount.rows[0]?.canonical_actor_uri).toMatch(
      /^https?:\/\//u,
    );
  });
}

for (const lifecycleCase of [
  {
    label: "configured-origin all-source union",
    organizerOrigin: "configured",
    engagementScenario: "all-overlap",
    eligibilityRules: ["favorite", "boost", "reply"],
    expectedParticipants: [
      "participant_one",
      "participant_three",
      "participant_four",
    ],
  },
  {
    label: "other-origin boost",
    organizerOrigin: "other",
    engagementScenario: "boost",
    eligibilityRules: ["boost"],
    expectedParticipants: ["participant_one", "participant_three"],
  },
  {
    label: "other-origin reply",
    organizerOrigin: "other",
    engagementScenario: "reply",
    eligibilityRules: ["reply"],
    expectedParticipants: ["participant_one", "participant_four"],
  },
] as const) {
  test(`runs a ${lifecycleCase.label} giveaway through authoritative freeze and credential cleanup`, async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    await resetCoreDatabase();
    await context.clearCookies();
    await openAuthorizedCreationPage(
      page,
      "candidate-requires-randomness",
      testInfo,
      lifecycleCase.organizerOrigin,
      lifecycleCase.engagementScenario,
    );
    const title = `${lifecycleCase.label} lifecycle ${Date.now()}`;
    await fillManualDraft(page, {
      title,
      deadline: formatLocalDateTime(
        new Date(Date.now() + 20 * 60_000),
        "Asia/Shanghai",
      ),
      winnerCount: "1",
      eligibilityRules: lifecycleCase.eligibilityRules,
    });
    await page
      .getByRole("button", { name: messages.confirmation.submit })
      .click();
    await expect(page.getByRole("status")).toContainText(
      messages.confirmation.success.created,
    );

    const event = await loadEventByTitle(title);
    await advanceDeadlineAndCloseTask(event.eventId);
    await expect
      .poll(async () => (await loadEventByTitle(title)).state, {
        timeout: 90_000,
      })
      .toBe("awaiting_randomness");
    await advancePendingTask(event.eventId, "wait_public_randomness");
    await expect
      .poll(async () => (await loadEventByTitle(title)).state, {
        timeout: 60_000,
      })
      .toBe("result_published");
    await expect
      .poll(
        async () => {
          const result = await pool.query<{
            credential_state: string;
            encrypted_credential: string | null;
            revocation_outcome_code: string | null;
          }>(
            `SELECT credential_state, encrypted_credential, revocation_outcome_code
             FROM event_authorizations
            WHERE event_id = $1`,
            [event.eventId],
          );
          return result.rows[0];
        },
        { timeout: 60_000 },
      )
      .toEqual({
        credential_state: "deleted",
        encrypted_credential: null,
        revocation_outcome_code: "instance_revoked",
      });

    const result = await loadPublishedResult(event.eventId);
    expect(result.drawRuleVersion).toBe(expectedDrawRuleVersion);
    const accountDomain =
      lifecycleCase.organizerOrigin === "other"
        ? otherMastodonDomain
        : configuredMastodonDomain;
    expect((await loadCandidateOrder(event.eventId)).sort()).toEqual(
      lifecycleCase.expectedParticipants
        .map((participant) => `${participant}@${accountDomain}`)
        .sort(),
    );
    await page.goto(`/zh-CN/giveaways/${event.publicId}`);
    const expectedSummary =
      lifecycleCase.eligibilityRules.length === 1
        ? messages.details.eligibility[lifecycleCase.eligibilityRules[0]]
        : messages.details.eligibility.anyOf.replace(
            "{rules}",
            lifecycleCase.eligibilityRules
              .map((rule) => messages.details.eligibility[rule])
              .join(messages.details.eligibility.separator),
          );
    await expect(
      page.getByText(expectedSummary, { exact: true }),
    ).toBeVisible();
    const mastodonState = (await localTestClient.readState()).mastodon;
    expect(JSON.stringify(await localTestClient.readState())).not.toContain(
      "private-reply-fixture",
    );
    expect(mastodonState.revocations).toBe(1);
    expect(
      mastodonState.publications.some(
        (publication) => publication.kind === "result_notification",
      ),
    ).toBe(true);
  });
}

for (const boundaryCase of [
  {
    engagementScenario: "limit-4095",
    expectedStates: ["awaiting_randomness", "drawn", "result_published"],
    expectedCandidateCount: 4_095,
  },
  {
    engagementScenario: "limit-4096",
    expectedStates: ["failed"],
    expectedCandidateCount: 0,
  },
] as const) {
  test(`enforces the ${boundaryCase.engagementScenario} event candidate boundary`, async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    await resetCoreDatabase();
    await context.clearCookies();
    await openAuthorizedCreationPage(
      page,
      "supported-public",
      testInfo,
      "configured",
      boundaryCase.engagementScenario,
    );
    const title = `${boundaryCase.engagementScenario} boundary ${Date.now()}`;
    await fillManualDraft(page, {
      title,
      deadline: formatLocalDateTime(
        new Date(Date.now() + 20 * 60_000),
        "Asia/Shanghai",
      ),
      eligibilityRules: ["favorite"],
    });
    await page
      .getByRole("button", { name: messages.confirmation.submit })
      .click();
    await expect(page.getByRole("status")).toContainText(
      messages.confirmation.success.created,
    );

    const event = await loadEventByTitle(title);
    await advanceDeadlineAndCloseTask(event.eventId);
    await expect
      .poll(
        async () => {
          const state = (await loadEventByTitle(title)).state;
          return boundaryCase.expectedStates.some(
            (expectedState) => expectedState === state,
          );
        },
        {
          timeout: 180_000,
        },
      )
      .toBe(true);
    expect(await loadCandidateOrder(event.eventId)).toHaveLength(
      boundaryCase.expectedCandidateCount,
    );
    expect((await localTestClient.readState()).mastodon.favoritePageReads).toBe(
      2,
    );
  });
}

for (const organizerOrigin of ["configured", "other"] as const) {
  test(`fails ${organizerOrigin}-origin freeze safely and deletes an invalid event credential`, async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await resetCoreDatabase();
    await context.clearCookies();
    await openAuthorizedCreationPage(
      page,
      "supported-public",
      testInfo,
      organizerOrigin,
    );
    const title = `${organizerOrigin}-origin freeze failure ${Date.now()}`;
    await fillManualDraft(page, {
      title,
      deadline: formatLocalDateTime(
        new Date(Date.now() + 20 * 60_000),
        "Asia/Shanghai",
      ),
    });
    await page
      .getByRole("button", { name: messages.confirmation.submit })
      .click();
    await expect(page.getByRole("status")).toContainText(
      messages.confirmation.success.created,
    );
    const event = await loadEventByTitle(title);
    await localTestClient.configureMastodon({
      scenario: "authorization-invalid",
      organizerOrigin,
      preserveState: true,
    });
    await advanceDeadlineAndCloseTask(event.eventId);

    await expect
      .poll(async () => (await loadEventByTitle(title)).state, {
        timeout: 60_000,
      })
      .toBe("failed");
    await expect
      .poll(
        async () => {
          const result = await pool.query<{
            credential_state: string;
            encrypted_credential: string | null;
          }>(
            `SELECT credential_state, encrypted_credential
             FROM event_authorizations
            WHERE event_id = $1`,
            [event.eventId],
          );
          return result.rows[0];
        },
        { timeout: 60_000 },
      )
      .toEqual({ credential_state: "deleted", encrypted_credential: null });
    expect((await localTestClient.readState()).mastodon.revocations).toBe(0);
  });
}

for (const organizerOrigin of ["configured", "other"] as const) {
  test(`renews an invalid ${organizerOrigin}-origin event authorization once before freeze`, async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await resetCoreDatabase();
    await context.clearCookies();
    await openAuthorizedCreationPage(
      page,
      "supported-public",
      testInfo,
      organizerOrigin,
    );
    const title = `${organizerOrigin}-origin renewal ${Date.now()}`;
    await fillManualDraft(page, {
      title,
      deadline: formatLocalDateTime(
        new Date(Date.now() + 25 * 60 * 60_000),
        "Asia/Shanghai",
      ),
      winnerCount: "1",
    });
    await page
      .getByRole("button", { name: messages.confirmation.submit })
      .click();
    await expect(page.getByRole("status")).toContainText(
      messages.confirmation.success.created,
    );
    const event = await loadEventByTitle(title);
    await expect
      .poll(async () => {
        const result = await pool.query<{
          latest_event_publication_id: string | null;
        }>(
          `SELECT latest_event_publication_id FROM public_giveaways WHERE event_id = $1`,
          [event.eventId],
        );
        return result.rows[0]?.latest_event_publication_id ?? null;
      })
      .not.toBeNull();

    await localTestClient.configureMastodon({
      scenario: "authorization-invalid",
      organizerOrigin,
      preserveState: true,
    });
    await advancePendingTask(event.eventId, "check_event_authorization");
    const { renewalUrl } = await localTestClient.waitForRenewalLink();

    await page.goto(renewalUrl);
    await expect(
      page.getByRole("heading", { name: messages.renewal.title }),
    ).toBeVisible();
    await localTestClient.configureMastodon({
      scenario: "supported-public",
      organizerOrigin,
      preserveState: true,
    });
    const renewalHref = await page
      .getByRole("link", { name: messages.renewal.cta })
      .getAttribute("href");
    if (!renewalHref) throw new Error("Renewal OAuth link is missing.");
    const startResponse = await page.request.get(
      new URL(renewalHref, webOrigin).toString(),
      { maxRedirects: 0 },
    );
    const authorizationUrl = startResponse.headers().location;
    if (!authorizationUrl) throw new Error("Renewal authorization is missing.");
    const authorizationResponse = await fetchMappedAuthorizationRequest(
      authorizationUrl,
      organizerOrigin,
    );
    const callback = authorizationResponse.headers.get("location");
    if (!callback) throw new Error("Renewal callback is missing.");
    await page.goto(callback);
    await expect(
      page.getByRole("heading", { name: messages.renewal.successTitle }),
    ).toBeVisible();
    const replaced = await pool.query<{
      used_at: Date | null;
      replaced_at: Date | null;
    }>(
      `SELECT authorization_renewal_links.used_at, event_authorizations.replaced_at
       FROM authorization_renewal_links
       JOIN event_authorizations USING (event_id)
      WHERE authorization_renewal_links.event_id = $1`,
      [event.eventId],
    );
    expect(replaced.rows[0]?.used_at).toBeInstanceOf(Date);
    expect(replaced.rows[0]?.replaced_at).toBeInstanceOf(Date);

    await page.goto(callback);
    await expect(page).toHaveURL(/oauthError=invalid_state/);
    await advanceDeadlineAndCloseTask(event.eventId);
    await expect
      .poll(async () => (await loadEventByTitle(title)).state, {
        timeout: 60_000,
      })
      .toBe("result_published");
  });
}

function dataValue(page: Page, label: string) {
  return page
    .locator("dt", { hasText: label })
    .locator("xpath=following-sibling::dd[1]");
}

async function openAuthorizedCreationPage(
  page: Page,
  scenario: CreationMastodonScenarioName,
  testInfo: Parameters<typeof captureE2eScreenshot>[1],
  organizerOrigin: MastodonOrganizerOrigin = "configured",
  engagementScenario: MastodonEngagementScenarioName = "favorite",
): Promise<string> {
  const { creationUrl } = await localTestClient.prepareCreationFlow({
    organizerOrigin,
    mastodonScenario: scenario,
    engagementScenario,
    model: { scenario: "complete" },
  });

  await page.goto(creationUrl);
  await expect(
    page.getByRole("heading", { name: messages.authorization.title }),
  ).toBeVisible();
  await captureE2eScreenshot(page, testInfo, "authorization-page");
  await page.goto(await startAuthorization(page, organizerOrigin));
  await expect(
    page.getByRole("heading", { name: messages.confirmation.title }),
  ).toBeVisible();
  await captureE2eScreenshot(page, testInfo, "confirmation-form");
  return creationUrl;
}

async function startAuthorization(
  page: Page,
  organizerOrigin: MastodonOrganizerOrigin,
): Promise<string> {
  const href = await page
    .getByRole("link", { name: messages.authorization.cta })
    .getAttribute("href");
  if (!href) throw new Error("Authorization start link is missing.");
  const startResponse = await page.request.get(
    new URL(href, webOrigin).toString(),
    {
      maxRedirects: 0,
    },
  );
  expect(startResponse.status()).toBe(307);
  const authorizationUrl = startResponse.headers().location;
  if (!authorizationUrl) throw new Error("Authorization redirect is missing.");
  const expectedOrigin =
    organizerOrigin === "other" ? otherMastodonOrigin : externalFakeOrigin;
  expect(new URL(authorizationUrl).origin).toBe(expectedOrigin);
  const authorizationResponse = await fetchMappedAuthorizationRequest(
    authorizationUrl,
    organizerOrigin,
  );
  expect(authorizationResponse.status).toBe(302);
  const callback = authorizationResponse.headers.get("location");
  if (!callback) throw new Error("OAuth callback is missing.");
  return callback;
}

async function fetchMappedAuthorizationRequest(
  authorizationUrl: string,
  organizerOrigin: MastodonOrganizerOrigin,
): Promise<Response> {
  const source = new URL(authorizationUrl);
  const mapped = new URL(
    `${source.pathname}${source.search}`,
    externalFakeOrigin,
  );
  return fetch(mapped, {
    redirect: "manual",
    headers:
      organizerOrigin === "other"
        ? { "x-lucky-mastodon-test-origin": otherMastodonOrigin }
        : undefined,
  });
}

async function expectNoPersistedEvent(): Promise<void> {
  const result = await pool.query<{ count: string }>(
    `SELECT count(*) FROM public_giveaways`,
  );
  expect(Number(result.rows[0]?.count)).toBe(0);
}

async function fillManualDraft(
  page: Page,
  values: {
    title: string;
    deadline: string;
    winnerCount?: string;
    preserveWinnerCount?: boolean;
    eligibilityRules?: readonly EligibilityRule[];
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
  for (const rule of values.eligibilityRules ?? ["favorite"]) {
    await page
      .getByRole("checkbox", { name: messages.confirmation.fields[rule] })
      .check();
  }
}

function assertContentFreeModelState(
  state: Awaited<ReturnType<typeof localTestClient.readState>>["model"],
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

async function resetCoreDatabase(): Promise<void> {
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
      `SELECT data ->> 'taskType' AS task_type, count(*)
         FROM pgboss.job
        WHERE name = 'lucky_mastodon_work'
          AND data ->> 'entityId' = $1
        GROUP BY data ->> 'taskType'`,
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
        `SELECT data ->> 'taskType' AS task_type, state
           FROM pgboss.job
          WHERE name = 'lucky_mastodon_work'
            AND data ->> 'entityId' = $1
          ORDER BY created_on`,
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
  await pool.query(
    `UPDATE public_giveaways
        SET deadline_at = now() - interval '1 second', updated_at = now()
      WHERE event_id = $1`,
    [eventId],
  );
  await advancePendingTask(eventId, "close_public_giveaway");
}

async function advancePendingTask(
  eventId: string,
  taskType: string,
): Promise<void> {
  const result = await pool.query<{ id: string }>(
    `SELECT id
       FROM pgboss.job
      WHERE name = 'lucky_mastodon_work'
        AND data ->> 'taskType' = $2
        AND data ->> 'entityId' = $1
        AND state IN ('created', 'retry')
      LIMIT 1`,
    [eventId, taskType],
  );
  const jobId = result.rows[0]?.id;
  if (!jobId) {
    throw new Error(`Expected one pending ${taskType} task to advance.`);
  }
  const updated = await jobQueue.update("lucky_mastodon_work", undefined, {
    id: jobId,
    startAfter: new Date(),
  });
  if (updated.updated !== 1) {
    throw new Error(`Expected to advance one pending ${taskType} task.`);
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
