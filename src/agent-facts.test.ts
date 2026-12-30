/**
 * HOLD: each agent's dialect says what the agent answered. No agent is started.
 * The steps are in `src/testing/agent-facts.test-support.ts`.
 */
import { mapValues } from "remeda";
import { expect, it } from "vitest";

import { differencesOf } from "./testing/agent-facts.test-support.js";
import { EVERY_AGENTS_FACTS } from "./testing/every-agents-facts.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

sharedSuite("facts held to the recorded answers", ({ name, dialect }) => {
  it("the dialect says what the agent answered", () => {
    expect(differencesOf(dialect, EVERY_AGENTS_FACTS[name])).toEqual([]);
  });
  // Guards: a check that agrees with any dialect.
  it("a dialect that names the tools another way differs", () => {
    const wrong = {
      ...dialect,
      mcpTool: { ...dialect.mcpTool, name: () => "mcp__other__tool" },
    };
    expect(differencesOf(wrong, EVERY_AGENTS_FACTS[name])).not.toEqual([]);
  });
  // Guards: the same, for the second probe. No agent answers both ways at once.
  it("a dialect that says nothing of a skill's gaps differs", () => {
    const wrong = {
      ...dialect,
      experimental_skillLoad: { byGap: {}, capturedFrom: "nowhere" },
    };
    expect(differencesOf(wrong, EVERY_AGENTS_FACTS[name])).not.toEqual([]);
  });
});

// The list `scripts/check-old-facts-shrink.ts` compares with the base branch.
it("the facts with no source yet are the ones listed", async () => {
  const old = mapValues(
    EVERY_AGENTS_FACTS,
    ({ dialect, layout, hookProtocol }) =>
      mapValues(
        { dialect, layout, hookProtocol },
        (port) => port.grandfathered,
      ),
  );
  await expect(`${JSON.stringify(old, null, 2)}\n`).toMatchFileSnapshot(
    "../test/agent-facts/grandfathered.json",
  );
});
