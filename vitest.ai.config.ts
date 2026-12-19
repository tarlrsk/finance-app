import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The AI check: real Claude calls against an in-memory sheet. Costs a few cents per run.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests-ai/**/*.ai.ts"],
    testTimeout: 90_000,
    maxConcurrency: 4,
    sequence: { concurrent: true },
  },
});
