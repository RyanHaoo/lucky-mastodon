import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Page, TestInfo } from "@playwright/test";

export async function captureE2eScreenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  if (process.env.TEST_SCREENSHOTS?.trim() === "0") return;

  const tempDirectory = await mkdtemp(path.join(os.tmpdir(), "lucky-e2e-"));
  try {
    const attachmentName = `e2e screenshot: ${slugScreenshotName(name)}`;
    const tempPath = path.join(tempDirectory, "screenshot.png");
    await page.screenshot({ path: tempPath, fullPage: true });
    await testInfo.attach(attachmentName, {
      path: tempPath,
      contentType: "image/png",
    });
  } finally {
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

function slugScreenshotName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "screenshot";
}
