import { defineConfig } from "vitest/config";
import { installedAlias } from "./tools/build/gameFolder.ts";

// The tests run on the grey room of the starter: `@game/data` is `starter/` in this repo.
export default defineConfig({
  resolve: { alias: [installedAlias] },
  test: {
    passWithNoTests: false,
    include: ["packages/*/src/**/*.test.ts", "tools/**/*.test.ts"],
    // A busy computer is slow. A short limit then fails a test that has no fault.
    testTimeout: 30_000,
  },
});
