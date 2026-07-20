import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      "apps/*/vitest*.config.ts",
      "packages/*/vitest*.config.ts",
      "tests/compose/vitest.config.ts",
      "tests/fakes/*/vitest.config.ts",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      reportsDirectory: "coverage",
      include: [
        "**/app/api/**/*.{ts,tsx}",
        "**/components/**/*.{ts,tsx}",
        "**/lib/**/*.{ts,tsx}",
        "**/src/**/*.{ts,tsx}",
      ],
      exclude: [
        "**/*.d.ts",
        "**/*.test.{ts,tsx}",
        "**/test/**",
        "**/tests/**",
        "**/migrations/**",
        "**/schema.ts",
        "**/apps/worker/src/index.ts",
        "**/apps/worker/src/migrate.ts",
      ],
      thresholds: {
        lines: 80,
        statements: 80,
        functions: 80,
        branches: 80,
      },
    },
  },
});
