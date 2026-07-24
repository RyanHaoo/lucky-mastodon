import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    environment: "node",
    fileParallelism: false,
    globals: false,
    globalSetup: ["./test/global-setup.ts"],
    hookTimeout: 120_000,
    include: ["test/**/*.integration.test.ts"],
    name: "db-integration",
    testTimeout: 120_000,
  },
});
