import { mkdir } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { expect, test } from "@playwright/test";

test("renders the localized scaffold without detectable WCAG A or AA violations", async ({
  page,
}) => {
  const messages = getWebMessages("zh-CN");
  await page.goto("/zh-CN");

  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(
    page.getByRole("heading", { name: messages.Common.brandName }),
  ).toBeVisible();
  await expect(page.getByText(messages.HomePage.description)).toBeVisible();
  await expect(
    page.getByRole("link", { name: messages.HomePage.documentationCta }),
  ).toHaveAttribute("href", "https://nextjs.org/docs");

  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);

  if (process.env.TEST_SCREENSHOTS === "1") {
    const screenshotDirectory = path.resolve(
      process.env.TEST_ARTIFACTS_DIR ?? "artifacts/playwright-local",
      "screenshots",
    );
    await mkdir(screenshotDirectory, { recursive: true });
    await page.screenshot({
      fullPage: true,
      path: path.join(screenshotDirectory, "localized-home.png"),
    });
  }
});
