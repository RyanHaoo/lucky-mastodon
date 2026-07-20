import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "compose-harness-unit",
    environment: "node",
    include: ["**/*.unit.test.ts"],
  },
});
