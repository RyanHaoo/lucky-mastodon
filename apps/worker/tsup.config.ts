import { defineConfig } from "tsup";

const shared = {
  bundle: true,
  dts: false,
  minify: false,
  noExternal: [/.*/],
  outDir: "dist",
  platform: "node" as const,
  sourcemap: true,
  splitting: false,
  target: "node24",
};

export default defineConfig([
  {
    ...shared,
    clean: true,
    entry: ["src/index.ts"],
    format: ["cjs"],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/migrate.ts"],
    format: ["cjs"],
  },
]);
