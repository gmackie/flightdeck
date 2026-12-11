import { defineConfig } from "vitest/config";

// This isolated package uses Node's native test runner in runway-alchemy.yml.
// Do not reinterpret those suites through the root Vitest apps/* glob.
export default defineConfig({
  test: { name: "runway-alchemy-native-tests", include: [], passWithNoTests: true },
});
