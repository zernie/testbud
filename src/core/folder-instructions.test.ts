/**
 * `folderInstructionsInMap` — the browser twin of the disk walk picks the same
 * folder instruction files out of a file map: each declared name below the
 * root, each folder rule file, never the root's own, never through a
 * dot-directory a pattern does not name or through `node_modules`.
 */
import { describe, it, expect } from "vitest";

import {
  folderInstructionPatterns,
  folderInstructionsInMap,
} from "./folder-instructions.js";
import type { PluginLayout } from "./layout.js";
import { thirdHarness } from "../third-harness.test-support.js";

const LAYOUT: PluginLayout = {
  ...thirdHarness.layout,
  folderInstructionFiles: ["CLAUDE.md", ".tool/CLAUDE.md"],
  rules: [{ dir: ".tool/rules", scope: "project" }],
};

describe("folderInstructionsInMap", () => {
  it("keeps folder files and folder rules; drops the root's and hidden ones", () => {
    const files = {
      "CLAUDE.md": "root",
      ".tool/rules/root.md": "root rule",
      "web/CLAUDE.md": "web",
      "web/.tool/CLAUDE.md": "web local",
      "web/.tool/rules/a.md": "rule",
      ".worktrees/copy/CLAUDE.md": "copy",
      "node_modules/pkg/CLAUDE.md": "dep",
      "web/README.md": "not one",
    };
    // Guards: the twin keeps exactly what the disk walk's globs keep.
    expect(Object.keys(folderInstructionsInMap(files, LAYOUT))).toEqual([
      "web/.tool/CLAUDE.md",
      "web/.tool/rules/a.md",
      "web/CLAUDE.md",
    ]);
  });

  it("a layout that declares no folder files walks nothing", () => {
    const none: PluginLayout = {
      ...LAYOUT,
      folderInstructionFiles: undefined,
      rules: undefined,
    };
    expect(folderInstructionPatterns(none)).toEqual([]);
    expect(folderInstructionsInMap({ "a/CLAUDE.md": "x" }, none)).toEqual({});
  });

  it("a folder rule is a file the harness reads there, whatever its suffix", () => {
    const layout: PluginLayout = {
      ...LAYOUT,
      rules: [{ dir: ".tool/rules", scope: "project", suffixes: [".mdc"] }],
    };
    const files = {
      "web/.tool/rules/a.mdc": "read",
      "web/.tool/rules/b.md": "",
    };
    // Guards: a `.md` note weighed as a rule in a harness that reads `.mdc`.
    expect(folderInstructionsInMap(files, layout)).toEqual({
      "web/.tool/rules/a.mdc": "read",
    });
  });

  it("a layout without a rules layer reads only the declared names", () => {
    expect(
      folderInstructionPatterns({
        ...LAYOUT,
        folderInstructionFiles: ["AGENTS.md"],
        rules: undefined,
      }),
    ).toEqual(["**/AGENTS.md"]);
  });
});
