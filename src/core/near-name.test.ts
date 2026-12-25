/**
 * `nameMatch` and `withinOneEdit` — when a bare file name that exists nowhere
 * is a near miss of one that does, and when it is only a kind of file.
 */
import { describe, it, expect } from "vitest";

import { nameMatch, withinOneEdit } from "./near-name.js";

describe("nameMatch — the extension family", () => {
  it("the same stem under an extension of another family is no near miss", () => {
    const tree = {
      every: ["ruff.md", "setup.sh"],
      visible: ["ruff.md", "setup.sh"],
    };
    // Guards: `ruff.toml` is not a rewritten `ruff.md` (the dogfood false positives).
    expect([
      nameMatch("ruff.toml", tree),
      nameMatch("setup.cfg", tree),
    ]).toEqual([{ kind: "unrelated" }, { kind: "unrelated" }]);
  });
});

describe("withinOneEdit", () => {
  it("a swap of neighbours, a substitution, an insertion and a deletion are one edit", () => {
    // Guards: the swap counts as one (`REAMDE` is a typo of `README`).
    expect(
      [
        ["REAMDE.md", "README.md"],
        ["READNE.md", "README.md"],
        ["READMEE.md", "README.md"],
        ["READE.md", "README.md"],
      ].map(([a = "", b = ""]) => withinOneEdit(a, b)),
    ).toEqual([true, true, true, true]);
  });

  it("the clean twins: the same name, two edits, a far swap", () => {
    // Guards: identity is no edit, and two changes are out of reach.
    expect(
      [
        ["README.md", "README.md"],
        ["RAEMDE.md", "README.md"],
        ["EEADMR.md", "README.md"],
      ].map(([a = "", b = ""]) => withinOneEdit(a, b)),
    ).toEqual([false, false, false]);
  });
});

describe("nameMatch", () => {
  const visible = [
    "README.md",
    "scripts/validate-migration.ts",
    "src/index.ts",
  ];
  const all = { every: [...visible, "excluded/gate.js"], visible };

  it("a near miss names the file it plausibly meant", () => {
    // Guards: both branches, the stem under another extension and the typo.
    expect(nameMatch("validate-migration.js", all)).toEqual({
      kind: "near",
      similar: "scripts/validate-migration.ts",
    });
    expect(nameMatch("REAMDE.md", all)).toEqual({
      kind: "near",
      similar: "README.md",
    });
  });

  it("present anywhere, or unrelated, is no near miss", () => {
    // Guards: an exact name deep in the tree, or in an excluded part of it, is
    // present; a short stem takes no typo branch.
    expect(nameMatch("index.ts", all)).toEqual({ kind: "present" });
    expect(nameMatch("gate.js", all)).toEqual({ kind: "present" });
    expect(nameMatch("output.json", all)).toEqual({ kind: "unrelated" });
    expect(nameMatch("indx.ts", all)).toEqual({ kind: "unrelated" });
  });
});
