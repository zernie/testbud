/**
 * What each module an eval file names can leave behind: a file of the project
 * is as clean as every file it loads, however deep, and a package is not read.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, expect, test } from "vitest";

import type { ModuleFacts } from "../core/eval-module-facts.js";
import { modulesOf } from "./eval-modules.io.js";

const root = mkdtempSync(join(tmpdir(), "testbud-eval-modules-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const FILES = {
  "clean.mjs": `import { x } from "./loop.mjs"; import data from "./data.json" with { type: "json" }; export const f = () => [x, data];`,
  "loop.mjs": `import { f } from "./clean.mjs"; export const x = () => f;`,
  "deep.mjs": `export { g } from "./middle.mjs";`,
  "middle.mjs": `import { keep } from "./keeps.mjs"; export const g = () => keep(1);`,
  "keeps.mjs": `const kept = [];\nexport const keep = (x) => kept.push(x);`,
  "data.json": "{}",
  "node_modules/pkg/index.js": "",
  "node_modules/testbud/index.js": "",
  "own/index.js": "fetch('x');",
};
Object.entries(FILES).forEach(([path, text]) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
});

const urlOf = (path: string): string => pathToFileURL(join(root, path)).href;

const modules = modulesOf(urlOf("x.eval.mjs"), {
  isTestbud: (url) => url.startsWith(urlOf("own/")),
  resolver: {
    keyOf: (url) => url,
    resolve: (specifier, from) => {
      if (specifier === "gone") return undefined;
      return specifier.startsWith(".")
        ? new URL(specifier, from).href
        : urlOf(`node_modules/${specifier}/index.js`);
    },
  },
});

const read = (specifier: string): ModuleFacts => modules(specifier, "import");

test("a project file is clean when it and all it loads are, a loop included", () => {
  expect(read("./clean.mjs")).toEqual({ kind: "project" });
  expect(read("./data.json")).toEqual({ kind: "project" });
  // Guards (P0): state kept three files down still counts.
  const deep = read("./deep.mjs");
  expect(deep.kind === "unknown" ? deep.why : "").toMatch(
    /keeps\.mjs line 2 uses `kept\.push`/u,
  );
});

test("testbud is trusted, a package and an unresolved name are not", () => {
  expect(read("./own/index.js").kind).toBe("testbud");
  expect(read("testbud").kind).toBe("testbud");
  expect(read("pkg").kind).toBe("unknown");
  expect(read("gone").kind).toBe("unknown");
  expect(read("node:path").kind).toBe("builtin");
  expect(read("node:child_process").kind).toBe("unknown");
});
