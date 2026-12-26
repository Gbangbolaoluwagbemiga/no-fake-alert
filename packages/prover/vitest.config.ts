import { defineConfig } from "vitest/config";

/** Running a circuit takes seconds on a busy or slow machine, past Vitest's 5 s default. */
export default defineConfig({ test: { testTimeout: 60_000 } });
