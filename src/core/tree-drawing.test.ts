/**
 * `fenceBlocks` and `treeCandidates` — the paths a fenced tree drawing names,
 * joined to its root line, and the drawings that are not read: another
 * language's fence, no tree at all, and one the prose before it calls an
 * example or a layout to create.
 */
import { describe, it, expect } from "vitest";

import { fenceBlocks, treeCandidates } from "./tree-drawing.js";

const paths = (src: string): readonly (readonly [string, number])[] =>
  fenceBlocks(src)
    .flatMap(treeCandidates)
    .map((c) => [c.path, c.line] as const);

const DRAWING = [
  "The button lives here:",
  "",
  "```",
  "packages/mui-material/src/Button/",
  "├── Button.js        # the component",
  "├── styles/",
  "│   └── theme.ts",
  "└── index.ts",
  "```",
].join("\n");

describe("treeCandidates — fires", () => {
  it("joins the root line with every entry, each at its own line, the root itself left out", () => {
    // Guards: the column decides the parent, and the line is the source's.
    expect(paths(DRAWING)).toEqual([
      ["packages/mui-material/src/Button/Button.js", 5],
      ["packages/mui-material/src/Button/styles/", 6],
      ["packages/mui-material/src/Button/styles/theme.ts", 7],
      ["packages/mui-material/src/Button/index.ts", 8],
    ]);
  });

  it("reads ASCII branches", () => {
    const ascii = "```\ndocs/\n|-- guide.md\n`-- api.md\n```";
    // Guards: the ASCII drawing style besides the Unicode glyphs.
    expect(paths(ascii).map(([p]) => p)).toEqual([
      "docs/guide.md",
      "docs/api.md",
    ]);
  });

  it("every candidate is a tree path gated on its whole directory", () => {
    const [c] = fenceBlocks(DRAWING).flatMap(treeCandidates);
    // Guards: the gate and the kind the finding carries.
    expect(c?.via).toBe("tree");
    expect(c?.gate).toBe("directory");
  });
});

const FLOW_WITH_GLYPHS = [
  "```",
  "1. Start → main.py",
  "   ├── Read the input",
  "   └── Hand off → worker.py",
  "",
  "2. Store → db.py",
  "   └── Write the row",
  "```",
].join("\n");

describe("treeCandidates — a numbered flow", () => {
  it("fires on a real drawing whose entries are names, glyphs and all", () => {
    const drawing = "```\nsteps/\n├── one.py\n└── two.py\n```";
    // Guards: a numbered flow drawn with glyphs — a glyph drawing of names still reads.
    expect(paths(drawing).map(([p]) => p)).toEqual([
      "steps/one.py",
      "steps/two.py",
    ]);
  });

  it("stays silent on numbered steps, with glyphs under them or none", () => {
    const plain = "```\n1. Upload → api.py\n2. Process → worker.py\n```";
    // Guards: a numbered flow drawn with glyphs — a list marker names no path, nor anything under it.
    expect(paths(FLOW_WITH_GLYPHS)).toEqual([]);
    // Guards: a numbered flow without glyphs is no drawing.
    expect(paths(plain)).toEqual([]);
  });
});

describe("treeCandidates — stays silent", () => {
  it("an indented listing with no glyphs", () => {
    const listing = "```text\nsrc/\n  core/\n    a.ts\n```";
    // Guards: an indented listing without glyphs — an outline is the same shape, so only glyphs make a drawing.
    expect(paths(listing)).toEqual([]);
  });

  it("a fence in a language, or a plain-text fence that draws no tree", () => {
    // Guards: only a drawing is read, never code or commands.
    expect(paths("```bash\nsrc/\n├── a.ts\n```")).toEqual([]);
    expect(paths("```\nnpm install\nnpm test\n```")).toEqual([]);
  });

  it("a drawing the prose before it calls an example or a layout to create", () => {
    const create = DRAWING.replace(
      "The button lives here:",
      "Create the following structure:",
    );
    const example = DRAWING.replace("The button lives here:", "For example:");
    // Guards: introducesIllustration reads the paragraph right before the fence.
    expect(paths(create)).toEqual([]);
    expect(paths(example)).toEqual([]);
  });

  it("a drawing of a container's file system, and a file that opts out", () => {
    // Guards: an absolute name is not this repository's tree; the file marker silences drawings too.
    expect(paths("```\n/app\n├── main.py\n```")).toEqual([]);
    expect(paths(`<!-- testbud:ignore-file -->\n\n${DRAWING}`)).toEqual([]);
  });
});
