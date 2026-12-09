import { defineConfig } from "vitest/config";

// This application's Node tests and real workerd test run in delivery.yml.
// They must not be reinterpreted as Vitest suites by the legacy root glob.
export default defineConfig({
  test: { name: "delivery-native-tests", include: [], passWithNoTests: true },
});
