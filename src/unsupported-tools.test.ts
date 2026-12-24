/**
 * The list of tools testbud does not support yet: no row outlives the adapter
 * that replaces it, no row claims a file several tools read, and the docs table
 * and the list say the same.
 */
import { readFileSync } from "node:fs";
import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import { ownsPath } from "./core/harness-evidence.js";
import type { OtherTool } from "./core/other-tool.js";
import { layoutLocations } from "./core/surface-discovery.js";
import { UNSUPPORTED_TOOLS } from "./unsupported-tools.js";

const DOC = readFileSync(
  new URL("../docs/harnesses.md", import.meta.url),
  "utf8",
);

const owned = (path: string): boolean =>
  ADAPTERS.some(({ layout }) => ownsPath(layout, path));
const top = (path: string): string => path.split("/")[0] ?? "";
const sorted = (paths: readonly string[]): readonly string[] =>
  [...paths].sort((a, b) => a.localeCompare(b));
const pathsOf = ({ files, dirs }: OtherTool): readonly string[] => [
  ...new Set([...files, ...dirs.map((d) => d.dir)]),
];

/** Files and folders a supported harness reads and no harness owns. */
const SHARED: readonly string[] = [
  ...new Set(
    ADAPTERS.flatMap(({ layout }) => {
      const { files, dirs } = layoutLocations(layout);
      return [layout.instructionFile, ...files, ...dirs];
    })
      .filter((path) => !owned(path))
      .map(top),
  ),
];

/** The body rows of the first table under `heading`, each its cells' tokens. */
function tableUnder(heading: string): readonly (readonly string[])[] {
  const all = new MarkdownIt().parse(DOC, {});
  const at = all.findIndex((t) => t.type === "inline" && t.content === heading);
  const from = all.findIndex((t, i) => i > at && t.type === "tbody_open");
  const to = all.findIndex((t, i) => i > from && t.type === "tbody_close");
  const cells = all
    .slice(from, to)
    .filter((t) => t.type === "inline")
    .map((t) => t.content);
  return cells.flatMap((c, i) =>
    i % 2 === 0 ? [[c, cells[i + 1] ?? ""]] : [],
  );
}
const codeIn = (cell: string): readonly string[] =>
  (new MarkdownIt().parseInline(cell, {})[0]?.children ?? [])
    .filter((t) => t.type === "code_inline")
    .map((t) => t.content.replace(/\/$/, ""));

it("the docs table and the list say the same", () => {
  const told = tableUnder("Agents testbud does not support yet").map(
    ([name = "", paths = ""]) => [
      name.replaceAll("**", ""),
      sorted(codeIn(paths)),
    ],
  );
  const listed = UNSUPPORTED_TOOLS.map((t) => [t.name, sorted(pathsOf(t))]);
  // Guards: an agent or a path in one of the two only, in either direction.
  expect(Object.fromEntries(told)).toEqual(Object.fromEntries(listed));
  expect(told).toHaveLength(listed.length);
});

it("knows which paths are shared", () => {
  // Guards: an empty list, against which every row below would pass.
  expect(SHARED).toEqual(expect.arrayContaining(["AGENTS.md", ".agents"]));
});

describe.each(UNSUPPORTED_TOOLS.map((t) => [t.name, t] as const))(
  "%s",
  (name, tool) => {
    const paths = pathsOf(tool);

    it("claims no file of a supported harness", () => {
      // Guards: a tool that got its adapter still called unsupported.
      expect(paths.filter(owned)).toEqual([]);
    });

    it("claims no path several tools read", () => {
      // Guards: a repository with a shared folder told it uses this one tool.
      expect(paths.filter((p) => SHARED.includes(top(p)))).toEqual([]);
    });

    it("claims no path of another row", () => {
      const others = UNSUPPORTED_TOOLS.filter((t) => t.name !== name);
      const taken = others.flatMap(pathsOf);
      const overlap = (a: string, b: string): boolean =>
        `${a}/`.startsWith(`${b}/`) || `${b}/`.startsWith(`${a}/`);
      // Guards: a file named for whichever row comes first.
      expect(paths.filter((p) => taken.some((o) => overlap(p, o)))).toEqual([]);
    });
  },
);
