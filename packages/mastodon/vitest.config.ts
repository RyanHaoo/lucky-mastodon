import { fileURLToPath } from "node:url";
import { defineProject } from "vitest/config";

export default defineProject({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: {
    name: "mastodon-unit",
    environment: "node",
    globals: false,
    include: ["src/**/*.unit.test.ts"],
  },
});
