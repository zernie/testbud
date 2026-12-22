/** What a run with no `result` event had spent (`./eval-claude-driver.ts`). */
import { expect, it } from "vitest";

import { streamUsage } from "./eval-claude-driver.js";

const reply = (id: string, usage: unknown): string =>
  JSON.stringify({ type: "assistant", message: { id, usage } });

it("adds each response once, and passes over lines that carry no usage", () => {
  const usage = { input_tokens: 5, output_tokens: 2 };
  const spent = streamUsage(
    [
      "not json",
      JSON.stringify({ type: "system" }),
      reply("m1", usage),
      // The second event of one response repeats its usage.
      reply("m1", usage),
      reply("m2", { input_tokens: "7", output_tokens: 1 }),
      reply("m3", undefined),
    ].join("\n"),
  );
  // Guards: a killed run's floor counts a response once and never adds a
  // value that is not a number.
  expect(spent).toMatchObject({ inputTokens: 5, outputTokens: 3 });
});
