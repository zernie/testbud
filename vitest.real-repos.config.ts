import { defineConfig } from "vitest/config";

/** GitHub's runner for a public repository has four cores. */
const PARTS = 4;

/** `npm run test:real-repos`: the whole repositories of `test/real-repos/`. */
export default defineConfig({
  test: {
    globalSetup: [
      "./test/throwaway-env.ts",
      "./src/testing/real-repos-setup.test-support.ts",
    ],
    maxWorkers: PARTS,
    projects: Array.from({ length: PARTS }, (_, part) => ({
      resolve: { extensionAlias: { ".js": [".ts", ".js"] } },
      test: {
        name: `part ${String(part + 1)}`,
        include: ["src/real-repos.whole.test.ts"],
        testTimeout: 120_000,
        provide: { realReposPart: { part, parts: PARTS } },
      },
    })),
  },
});
