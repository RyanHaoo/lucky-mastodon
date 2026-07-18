import { fileURLToPath } from "node:url";
import { defineProject } from "vitest/config";

export default defineProject({
  root: fileURLToPath(new URL(".", import.meta.url)),
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
    },
  },
  test: {
    name: "web-node-unit",
    environment: "node",
    globals: false,
    include: ["**/*.unit.test.ts"],
    clearMocks: true,
    restoreMocks: true,
  },
});
