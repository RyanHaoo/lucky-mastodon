import path from "node:path";
import { defineConfig } from "@playwright/test";

const artifactsDirectory = path.resolve(
  process.env.TEST_ARTIFACTS_DIR ?? "artifacts/playwright-local",
);
const captureScreenshots = process.env.TEST_SCREENSHOTS?.trim() !== "0";

export default defineConfig({
  forbidOnly: true,
  fullyParallel: false,
  outputDir: path.join(artifactsDirectory, "test-results"),
  reporter: [["line"]],
  retries: 0,
  testDir: "tests/e2e",
  timeout: 30_000,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000",
    screenshot: captureScreenshots ? "only-on-failure" : "off",
    trace: "retain-on-failure",
  },
  workers: 1,
});
