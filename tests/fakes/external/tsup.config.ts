import { defineConfig } from "tsup";

export default defineConfig({
  bundle: true,
  clean: true,
  dts: false,
  entry: ["src/main.ts"],
  format: ["cjs"],
  minify: false,
  noExternal: [/.*/],
  outDir: "dist",
  outExtension: () => ({ js: ".cjs" }),
  platform: "node",
  sourcemap: false,
  splitting: false,
  target: "node24",
});
