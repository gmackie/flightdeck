import { defineConfig } from "vitest/config";

// Uses Node's native test runner and SQLite; delivery.yml runs this suite.
export default defineConfig({
  test: { name: "delivery-core-native-tests", include: [], passWithNoTests: true },
});
