import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    environment: "node",
    globals: false,
    include: ["src/**/*.unit.test.ts"],
    name: "db-unit",
  },
});
