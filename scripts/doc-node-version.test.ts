/**
 * No public page names a Node version that `package.json` `engines.node`
 * refuses. The docs named Node 20 for weeks after the floor moved to 22.12
 * (#1373), because nothing compared the two.
 *
 * A page may name a NEWER version (a feature that needs Node 24) or a bare
 * major that contains the floor ("Node 22"). Any other version is wrong or
 * useless to a reader who already meets the floor, so there is no exception
 * list: reword the sentence.
 *
 * The versions are found with a pattern because they sit in prose. It needs a
 * separator after the word, so TypeScript's `Node16` module mode is not a
 * version here, and it skips the action `setup-node@v4`. It does not see a version named without the word "Node" near it.
 */
import { describe, expect, test } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { intersects } from "semver";
import { walk } from "./doc-paths-in-code.ts";

const ROOT = resolve(__dirname, "..");

/** "Node 20.19+ or 22.12+", "**Node.js** 20", `node-version: "20"`: the whole run of versions. */
const NODE_VERSIONS =
  /(?<!setup-)\bnode(?:\.js|-version)?[\s*`"':@v≥>=^~]+(\d+(?:\.\d+)*\+?(?:(?:,| or| to|,? and)\s+v?\d+(?:\.\d+)+\+?)*)/gi;

/** Each Node version the text names, with its line. */
function nodeVersionsIn(
  text: string,
): readonly { readonly version: string; readonly line: number }[] {
  return [...text.matchAll(NODE_VERSIONS)].flatMap(
    (m) =>
      (m[1] ?? "").match(/\d+(?:\.\d+)*/g)?.map((version) => ({
        version,
        line: text.slice(0, m.index).split("\n").length,
      })) ?? [],
  );
}

/** The versions in `text` that `engines` refuses, as `<where>:<line> names Node <version>`. */
function refusedIn(text: string, where: string, engines: string): string[] {
  return nodeVersionsIn(text)
    .filter(({ version }) => !intersects(version, engines))
    .map(
      ({ version, line }) => `${where}:${String(line)} names Node ${version}`,
    );
}

function engines(): string {
  const pkg = JSON.parse(
    readFileSync(resolve(ROOT, "package.json"), "utf8"),
  ) as {
    readonly engines: { readonly node: string };
  };
  return pkg.engines.node;
}

const isMarkdown = (rel: string): boolean => rel.endsWith(".md");

function pages(): string[] {
  return [
    ...readdirSync(ROOT).filter(isMarkdown),
    ...["docs", "skills", "examples"].flatMap((d) => walk(ROOT, d, isMarkdown)),
  ];
}

describe("Node versions named in the docs", () => {
  test("every one is a version engines.node accepts", () => {
    const texts = pages().map(
      (page) => [page, readFileSync(resolve(ROOT, page), "utf8")] as const,
    );
    // Guards: a scan that reads nothing, which would pass whatever the docs say.
    expect(texts.flatMap(([, text]) => nodeVersionsIn(text))).not.toEqual([]);
    expect(
      texts.flatMap(([page, text]) => refusedIn(text, page, engines())),
    ).toEqual([]);
  });

  // Guards: the wordings the docs use, each naming a version below the floor.
  test.each([
    ["It needs Node 20.19+ or 22.12+.", ["20.19"]],
    ["- **Node.js** 20+", ["20"]],
    ["`tsx` / Node >= 22.6", ["22.6"]],
    ["Node ≥ 22.6 strips types", ["22.6"]],
    ['node-version: "20"', ["20"]],
    ["runs on Node\n18", ["18"]],
    ["On Node 22.10 to 22.14", ["22.10"]],
  ])("refuses %j", (text, versions) => {
    expect(refusedIn(text, "p.md", ">=22.12.0")).toEqual(
      versions.map((v) => `p.md:1 names Node ${v}`),
    );
  });

  // Guards: a false alarm on a correct page.
  test.each([
    "Node 22.12 or newer",
    "Measured on Node 22 (median of 20 spawns)",
    "Node 22.15 or newer",
    "Node 24+",
    "`Node16`/`NodeNext` resolution",
    "a `node20` entry",
    "uses: actions/setup-node@v4",
  ])("accepts %j", (text) => {
    expect(refusedIn(text, "p.md", ">=22.12.0")).toEqual([]);
  });
});
