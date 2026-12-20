import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/*/index.ts"],
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  deps: {
    neverBundle: ["zod", "mongodb"],
  },
  outDir: "dist",
  outExtensions: () => ({
    js: ".mjs",
    dts: ".d.mts",
  }),
});
