/**
 * `namedNear` and `foldersNamed` — which code spans and links the prose
 * around a line names, and which existing folders they stand for.
 */
import { describe, expect, it } from "vitest";

import { listingOfPaths } from "./instruction-imports.js";
import { foldersNamed, namedNear } from "./named-folders.js";

const DOC = [
  "Intro names `pre/`.", // 1
  "",
  "# Top `top/`", // 3
  "",
  "Top prose names `a/`.", // 5
  "",
  "## Sub", // 7
  "",
  "Sub prose names `b/` and [c](c/x.md).", // 9
  "Second line of it.", // 10
  "",
  "```sh", // 12
  "make it `not-prose/`",
  "```",
  "",
  "> quoted `q/`", // 16
  "",
  "# Sibling `sib/`", // 18
  "",
  "Last.", // 20
].join("\n");

describe("namedNear — paragraph", () => {
  const at = namedNear(DOC, "paragraph");

  it("the block the line sits in and the nearest heading above it", () => {
    // Guards: a name on another line of the same paragraph, and the heading over it.
    expect(at(10)).toEqual(["b/", "c/x.md"]);
    expect(at(5)).toEqual(["a/", "top/"]);
  });

  it("a fence line, a quote or another section names nothing of a paragraph", () => {
    // Guards: code, quoted text and a sibling section are not the line's prose.
    expect(at(13)).toEqual([]);
    expect(at(16)).toEqual([]);
    expect(at(20)).toEqual(["sib/"]);
  });
});

describe("namedNear — section", () => {
  const at = namedNear(DOC, "section");

  it("every heading above the line, with the prose under each before it", () => {
    // Guards: a command in a fence leans on its section and the sections around it.
    expect(at(13)).toEqual(["pre/", "top/", "a/", "b/", "c/x.md"]);
  });

  it("a sibling heading closes the section before it", () => {
    // Guards: the scope is the heading chain, not the whole file above.
    expect(at(20)).toEqual(["pre/", "sib/"]);
  });
});

describe("foldersNamed", () => {
  const list = listingOfPaths([
    "apps/web/package.json",
    "docs/rules/js/x.md",
    "docs/rules/ts/y.md",
    "src/core/a.ts",
  ]);

  it("a folder, and the folder of a file, from each base", () => {
    // Guards: what a span stands for — itself when a folder, else its file's folder.
    expect(foldersNamed(["apps/web", "core/a.ts"], ["", "src"], list)).toEqual([
      "apps/web",
      "src/core",
    ]);
  });

  it("a slot stands for every folder at its level, and the folder above it", () => {
    // Guards: `docs/rules/<plugin>/` expanded to the plugin folders that exist.
    expect(foldersNamed(["docs/rules/<plugin>/"], [""], list)).toEqual([
      "docs/rules",
      "docs/rules/js",
      "docs/rules/ts",
    ]);
  });

  it("the clean twin: a missing folder, a URL, a command and the root name nothing", () => {
    // Guards: only existing folders become bases; free text never does.
    expect(
      foldersNamed(
        ["gone/", "https://x.dev/apps/web", "npm run build", ".", "../.."],
        [""],
        list,
      ),
    ).toEqual([]);
  });

  it("a root-anchored name is read from the root only", () => {
    expect(foldersNamed(["/core/"], ["src"], list)).toEqual([]);
    expect(foldersNamed(["/src/core/"], ["src"], list)).toEqual(["src/core"]);
  });
});
