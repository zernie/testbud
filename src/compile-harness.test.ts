/**
 * Which harnesses one spec compiles for, and what happens when they disagree:
 * with every pair of harnesses and with three, whatever order they came in.
 */
import { describe, expect, it } from "vitest";

import {
  compileForEach,
  harnessesOfSpec,
  undeclaredRefusal,
} from "./compile-harness.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { CompileError } from "./core/compile.js";
import { mapNonEmpty, type NonEmpty } from "./core/harness-evidence.js";
import type { SpecKind } from "./core/spec.js";
import type {
  ChosenHarnesses,
  HarnessBasis,
  HarnessSelection,
} from "./harness-selection.js";
import { readerOf, THREE, thirdHarness } from "./third-harness.test-support.js";
import { projectHome } from "./core/layout-lists.js";

const md = readerOf("CLAUDE.md");
const agents = readerOf("AGENTS.md");

const chosen = (
  adapters: NonEmpty<HarnessAdapter>,
  basis: HarnessBasis = { kind: "config" },
): ChosenHarnesses => ({
  kind: "chosen",
  harnesses: mapNonEmpty(adapters, (adapter) => ({
    adapter,
    roots: [],
    basis,
  })),
});
const NOTHING_CHOSEN: HarnessSelection = {
  kind: "needs-choice",
  reason: "none",
  candidates: THREE,
  paths: [],
  unsupported: [],
  loadable: [],
};

/** The harnesses the spec for `target` compiles under, among all three. */
const under = (
  target: string,
  kind: SpecKind,
  sel: HarnessSelection = chosen(THREE),
): readonly string[] =>
  harnessesOfSpec({ target, kind }, sel, THREE).map((a) => a.name);

const names = (...as: readonly HarnessAdapter[]) => as.map((a) => a.name);
const skillOf = (a: HarnessAdapter) =>
  `${projectHome(a.layout, "skill") ?? ""}/s/SKILL.md`;

describe("the spec's own path names its harnesses", () => {
  it("an instruction file is its reader's, and one two of three read is both of theirs", () => {
    expect(under("CLAUDE.md", "claude")).toEqual(names(md));
    expect(under("AGENTS.md", "claude")).toEqual(names(agents, thirdHarness));
  });

  it("an instruction file two of three read is the selected reader's alone", () => {
    // Guards: a harness nobody selected refusing the file.
    expect(under("AGENTS.md", "claude", chosen([thirdHarness]))).toEqual(
      names(thirdHarness),
    );
  });

  it("an instruction file stays its reader's whatever harness was typed", () => {
    const typed = chosen([agents], { kind: "flag" });
    // Guards: CLAUDE.md.spec.ts compiled as another harness's file (#1438).
    expect(under("CLAUDE.md", "claude", typed)).toEqual(names(md));
  });

  it("a skill belongs to exactly the harnesses that load its folder", () => {
    expect(under(skillOf(md), "skill")).toEqual(names(md));
    expect(under(skillOf(agents), "skill")).toEqual(
      names(agents, thirdHarness),
    );
    expect(under(`packages/a/${skillOf(agents)}`, "skill")).toEqual(
      names(agents, thirdHarness),
    );
  });

  it("of the harnesses that load a path, only the selected ones count", () => {
    expect(under(skillOf(agents), "skill", chosen([md, thirdHarness]))).toEqual(
      names(thirdHarness),
    );
  });

  it.each<{ basis: HarnessBasis }>([
    { basis: { kind: "flag" } },
    { basis: { kind: "config" } },
  ])("the harness named by $basis.kind decides for a skill", ({ basis }) => {
    // Guards: a folder only another harness loads picking a harness the
    // repository did not name.
    const named = chosen([md], basis);
    expect(under(skillOf(agents), "skill", named)).toEqual(names(md));
  });

  it("with none named, a folder only another harness loads is that one's", () => {
    const found = chosen([md], { kind: "evidence", path: "CLAUDE.md" });
    expect(under(skillOf(agents), "skill", found)).toEqual(
      names(agents, thirdHarness),
    );
  });
});

describe("a path no harness claims", () => {
  it("compiles under every selected harness", () => {
    expect(under("docs/x/SKILL.md", "skill")).toEqual(names(...THREE));
  });

  it.each([
    { from: "a selection", sel: chosen(THREE) },
    { from: "no choice", sel: NOTHING_CHOSEN },
  ])(
    "a subagent never compiles under a harness without subagents ($from)",
    ({ sel }) => {
      // Guards: a tool one harness has, refused as unknown by one with no subagents.
      expect(under("docs/worker.md", "agent", sel)).toEqual(
        names(md, thirdHarness),
      );
    },
  );

  it("a subagent for a harness that has none still compiles, to be told so", () => {
    expect(under("docs/worker.md", "agent", chosen([agents]))).toEqual(
      names(agents),
    );
  });
});

describe("undeclaredRefusal", () => {
  const found: HarnessBasis = { kind: "evidence", path: "some/file" };

  it.each<{ harnesses: NonEmpty<HarnessAdapter> }>([
    { harnesses: [md, agents] },
    { harnesses: THREE },
  ])(
    "$harnesses.length found and none declared: each is named with its flag",
    ({ harnesses }) => {
      const message = undeclaredRefusal(chosen(harnesses, found));
      for (const h of harnesses)
        expect(message).toContain(`--harness=${h.name}`);
    },
  );

  it("declared, typed, alone or unknown: compile runs", () => {
    expect(undeclaredRefusal(chosen(THREE))).toBeUndefined();
    expect(undeclaredRefusal(chosen([md], found))).toBeUndefined();
    expect(undeclaredRefusal(NOTHING_CHOSEN)).toBeUndefined();
  });
});

describe("compileForEach", () => {
  interface Compiled {
    readonly text: string;
    readonly errors: readonly CompileError[];
    readonly warnings: readonly CompileError[];
  }
  const error: CompileError = { type: "invalid-rule", message: "bad" };
  const compileAs = (
    by: (a: HarnessAdapter) => Partial<Compiled>,
  ): Promise<{ readonly errors: readonly CompileError[] }> =>
    compileForEach<Compiled>(THREE, {
      compile: (a) =>
        Promise.resolve({ text: "same", errors: [], warnings: [], ...by(a) }),
      same: (a, b) => a.text === b.text,
    });

  it("harnesses that agree write one file, and share one finding", async () => {
    expect((await compileAs(() => ({}))).errors).toEqual([]);
    expect((await compileAs(() => ({ errors: [error] }))).errors).toEqual([
      error,
    ]);
  });

  it.each(THREE.map((a) => ({ name: a.name })))(
    "$name alone wanting other bytes is an error naming all three",
    async ({ name }) => {
      const { errors } = await compileAs((a) =>
        a.name === name ? { text: "other" } : {},
      );
      expect(errors.map((e) => e.type)).toEqual(["harness-conflict"]);
      for (const a of THREE) expect(errors[0].message).toContain(a.name);
    },
  );

  it.each(THREE.map((a) => ({ name: a.name })))(
    "what only $name refuses is an error of the compile",
    async ({ name }) => {
      const { errors } = await compileAs((a) =>
        a.name === name ? { errors: [error] } : {},
      );
      expect(errors).toEqual([error]);
    },
  );
});
