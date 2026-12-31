/**
 * ASK and RECORD: each agent's answers are the ones committed. After an agent
 * changed, `npx vitest run src/agent-facts.binary.test.ts -u` records the new
 * answer. The steps are in `src/testing/agent-facts.test-support.ts`.
 */
import { join } from "node:path";

import { keys } from "remeda";
import { afterAll, expect } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { PROBES, recordedFile } from "./testing/agent-facts.test-support.js";
import { testWithBinary } from "./testing/binaries.test-support.js";
import { EVERY_AGENTS_FACTS } from "./testing/every-agents-facts.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

const tmp = makeTmpDir("agent-facts");
afterAll(() => {
  cleanupTmpDir(tmp);
});

sharedSuite("the agent answers what is recorded", ({ name, runtime }) => {
  const it = testWithBinary(runtime.agentBinary);
  keys(PROBES).forEach((probe) => {
    it(
      probe,
      async () => {
        const { ask } = EVERY_AGENTS_FACTS[name];
        const answer = await ask[probe](join(tmp, name, probe));
        await expect(
          `${JSON.stringify(answer, null, 2)}\n`,
        ).toMatchFileSnapshot(recordedFile(name, probe));
      },
      60_000,
    );
  });
});
