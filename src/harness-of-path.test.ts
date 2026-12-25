/** Which of several harnesses load a path, by their layouts alone. */
import { describe, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import { projectHome } from "./core/layout-lists.js";
import { harnessesLoading, instructionReadersOf } from "./harness-of-path.js";
import { readerOf, THREE, thirdHarness } from "./third-harness.test-support.js";

const md = readerOf("CLAUDE.md");
const agents = readerOf("AGENTS.md");
const skillOf = (a: HarnessAdapter) =>
  `${projectHome(a.layout, "skill") ?? ""}/s/SKILL.md`;

describe("harnessesLoading", () => {
  it.each([
    { path: "CLAUDE.md", by: [md] },
    { path: "packages/a/AGENTS.md", by: [agents, thirdHarness] },
    { path: skillOf(md), by: [md] },
    { path: skillOf(agents), by: [agents, thirdHarness] },
    { path: `plugins/x/${skillOf(agents)}`, by: [agents, thirdHarness] },
    { path: ".third/agents/worker.md", by: [thirdHarness] },
    { path: "docs/guide.md", by: [] },
    // An instruction file in a folder another harness loads skills from.
    {
      path: `${projectHome(agents.layout, "skill") ?? ""}/CLAUDE.md`,
      by: [md],
    },
  ])("$path", ({ path, by }) => {
    expect(harnessesLoading(path, THREE)).toEqual(by);
  });

  it("answers in the order the harnesses were given", () => {
    const reversed = [...THREE].reverse();
    expect(harnessesLoading(skillOf(agents), reversed)).toEqual([
      thirdHarness,
      agents,
    ]);
  });
});

describe("instructionReadersOf", () => {
  it("is every harness that reads a file of that name, and none for any other", () => {
    expect(instructionReadersOf("a/AGENTS.md", THREE)).toEqual([
      agents,
      thirdHarness,
    ]);
    expect(instructionReadersOf("README.md", THREE)).toEqual([]);
  });
});
