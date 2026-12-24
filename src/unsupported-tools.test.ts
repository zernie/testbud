/**
 * The list of tools testbud does not support yet: no row outlives the adapter
 * that replaces it, and every row is told to the reader of the docs.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import { ownsPath } from "./core/harness-evidence.js";
import { UNSUPPORTED_TOOLS } from "./unsupported-tools.js";

const DOC = readFileSync(
  new URL("../docs/harnesses.md", import.meta.url),
  "utf8",
);

const owned = (path: string): boolean =>
  ADAPTERS.some(({ layout }) => ownsPath(layout, path));

describe.each(UNSUPPORTED_TOOLS.map((t) => [t.name, t] as const))(
  "%s",
  (name, { files, dirs }) => {
    const paths = [...files, ...dirs.map((d) => d.dir)];

    it("is the file of no supported harness", () => {
      // Guards: a tool that got its adapter still called unsupported.
      expect(paths.filter(owned)).toEqual([]);
    });

    it("is in the docs, with every path", () => {
      expect(DOC).toContain(`**${name}**`);
      // Guards: a path testbud skips that no page names.
      expect(paths.filter((p) => !DOC.includes(`\`${p}`))).toEqual([]);
    });
  },
);
