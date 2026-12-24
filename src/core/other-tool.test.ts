/** Which paths are an unsupported tool's agent files, over a made-up tool. */
import { describe, expect, it } from "vitest";

import { otherToolFiles, otherToolOf, toolsOf } from "./other-tool.js";

const TOOL = {
  name: "Quill",
  files: ["QUILL.md"],
  dirs: [{ dir: ".quill/skills", suffix: "/SKILL.md" }],
};

describe("otherToolOf", () => {
  it("knows a named file, and an agent file under a named folder", () => {
    expect(otherToolOf([TOOL], "QUILL.md")).toBe(TOOL);
    expect(otherToolOf([TOOL], ".quill/skills/cut/SKILL.md")).toBe(TOOL);
  });

  it.each([
    "docs/QUILL.md",
    ".quill/skills/cut/notes.md",
    ".quill/skills-old/cut/SKILL.md",
  ])("leaves %s alone", (path) => {
    // Guards: a look-alike path taken for the tool's and dropped from a finding.
    expect(otherToolOf([TOOL], path)).toBeUndefined();
  });
});

describe("otherToolFiles", () => {
  const disk = [".quill/skills/cut/SKILL.md", ".quill/skills/cut/run.sh"];

  it("lists what is there, and only the agent files", () => {
    const found = otherToolFiles([TOOL], {
      exists: (p) => p === "QUILL.md",
      listFiles: (dir) => disk.filter((p) => p.startsWith(`${dir}/`)),
    });
    // Guards: a skill's script counted as one more skipped agent file.
    expect(found).toEqual([
      { path: "QUILL.md", tool: "Quill" },
      { path: ".quill/skills/cut/SKILL.md", tool: "Quill" },
    ]);
    expect(toolsOf(found)).toEqual(["Quill"]);
  });

  it("finds only named files with a reader that lists no folder", () => {
    expect(otherToolFiles([TOOL], { exists: () => false })).toEqual([]);
  });
});
