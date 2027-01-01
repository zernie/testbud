/**
 * `symbol-refs` as a rule module: a missing symbol fires, an unloadable grammar is
 * not checked.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import {
  instructionText,
  repoFacts,
} from "../testing/repo-facts.test-support.js";
import { symbolRefs } from "./symbol-refs.js";

type Text = ReturnType<RepoFacts["instructionFiles"]>[number];
type Mark = Awaited<ReturnType<Text["symbols"]>>[number];
const found = (...marks: readonly Mark[]) =>
  symbolRefs.findings(
    repoFacts({
      instructionFiles: () => [
        instructionText({ symbols: () => Promise.resolve(marks) }),
      ],
    }),
  );

describe("symbol-refs", () => {
  it("fires at the line of a symbol its file does not define", async () => {
    const dead = { kind: "dead", line: 2, names: "a.ts#b", why: "not there" };
    await expect(found({ ...dead, kind: "dead" })).resolves.toEqual([
      expect.objectContaining({
        kind: "finding",
        path: "CLAUDE.md",
        line: 2,
        message: "not there",
      }),
    ]);
  });

  it("never reads an unchecked file as a verdict", async () => {
    await expect(
      found({
        kind: "not-checked",
        line: 4,
        names: "a.rs#b",
        why: "no grammar",
      }),
    ).resolves.toEqual([
      {
        kind: "not-checked",
        path: "CLAUDE.md",
        line: 4,
        message: "no grammar",
      },
    ]);
  });

  it("is silent on a symbol that is there", async () => {
    await expect(
      found({ kind: "resolves", line: 1, names: "a.ts#b" }),
    ).resolves.toEqual([]);
  });
});
