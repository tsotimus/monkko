import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "test/aggregation.types.test.ts"],
    typecheck: {
      enabled: true,
      include: ["test/aggregation.types.test.ts"],
      tsconfig: "./tsconfig.test.json",
    },
  },
});
