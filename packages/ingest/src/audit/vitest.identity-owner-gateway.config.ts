import { defineConfig } from "vitest/config";

// Paid audit replay is selected only through this one-file, serial runner.
export default defineConfig({ test: {
  include: ["src/audit/identity-reconsideration-owner-gateway-replay.test.ts"],
  fileParallelism: false,
  maxWorkers: 1,
  testTimeout: 3_600_000,
  provide: { ownerGatewayIsolatedRunner: {
    version: 1,
    file: "src/audit/identity-reconsideration-owner-gateway-replay.test.ts",
    testTimeout: 3_600_000,
  } },
} });
