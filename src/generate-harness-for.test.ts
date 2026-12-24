/** The generated file is one answer: written when every harness with subagents agrees. */
import { describe, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { HarnessModel } from "./core/generate-harness.js";
import { mapNonEmpty, type NonEmpty } from "./core/harness-evidence.js";
import { harnessFileFor } from "./generate-harness-for.js";
import { withoutRoots } from "./harness-selection.js";
import { readerOf, thirdHarness } from "./third-harness.test-support.js";

const md = readerOf("CLAUDE.md");
const agents = readerOf("AGENTS.md");

/** A harness with `md`'s subagents and tools under another name. */
const twin: HarnessAdapter = { ...md, name: "twin" };

const model: HarnessModel = {
  agents: [{ name: "worker", tools: ["Read"], file: "/r/worker.spec.ts" }],
  edges: [],
};
const fileFor = (harnesses: NonEmpty<HarnessAdapter>) =>
  harnessFileFor(model, mapNonEmpty(harnesses, withoutRoots), {
    outDir: "/r",
  });

describe("harnessFileFor", () => {
  it("a harness with no subagents has no say", () => {
    expect(fileFor([md, agents])).toEqual(fileFor([md]));
    expect(fileFor([agents, twin, md])).toEqual(fileFor([md]));
  });

  it("two of three that read the subagents differently are refused, those two named", () => {
    const answer = fileFor([md, agents, thirdHarness]);
    expect(answer.kind).toBe("refused");
    const said = JSON.stringify(answer);
    expect(said).toContain(`--harness=${md.name}`);
    expect(said).toContain(`--harness=${thirdHarness.name}`);
    expect(said).not.toContain(`--harness=${agents.name}`);
  });
});
