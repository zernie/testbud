/**
 * `unmarked-refs` as a rule module: what an edit leaves unmarked or broken, each
 * at its line.
 */
import { describe, expect, it } from "vitest";

import type { EditedFile } from "../core/rule.js";
import { unmarkedRefs } from "./unmarked-refs.js";

type Mark = Awaited<ReturnType<EditedFile["symbols"]>>[number];
const found = (
  marks: readonly Mark[],
  unmarked: ReturnType<EditedFile["unmarked"]> = [],
) =>
  unmarkedRefs.findings({
    path: "CLAUDE.md",
    text: "",
    harnesses: ["reads-it"],
    symbols: () => Promise.resolve(marks),
    unmarked: () => unmarked,
  });

describe("unmarked-refs", () => {
  it("fires at a rule name with no mark, saying how to mark it", async () => {
    const [said] = await found([], [{ line: 2, text: "eslint/no-console" }]);
    expect(said).toMatchObject({
      kind: "finding",
      path: "CLAUDE.md",
      line: 2,
    });
    expect(said?.message).toContain(
      '`enforce("eslint/no-console")` (typed spec)',
    );
  });

  it("fires at a broken symbol mark and keeps an unchecked one apart", async () => {
    await expect(
      found([
        { kind: "dead", line: 1, names: "a.ts#b", why: "gone" },
        { kind: "not-checked", line: 3, names: "a.rs#b", why: "no grammar" },
        { kind: "resolves", line: 4, names: "a.ts#c" },
      ]),
    ).resolves.toEqual([
      expect.objectContaining({ kind: "finding", line: 1, message: "gone" }),
      {
        kind: "not-checked",
        path: "CLAUDE.md",
        line: 3,
        message: "no grammar",
      },
    ]);
  });

  it("is silent on a file with nothing to mark", async () => {
    await expect(found([])).resolves.toEqual([]);
  });
});
