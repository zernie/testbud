/**
 * `judgeRunner` — how a package runner treats a name with no script: npm and
 * `pnpm run` fail (strict), the rest fall back to a bin (typo only).
 */
import { describe, expect, it } from "vitest";

import {
  closest,
  isPlaceholder,
  judgeRunner,
  type RunnerProject,
} from "./command-runners.js";
import { npmScriptRef } from "./package-scripts.js";

const project = (
  scripts: Readonly<Record<string, string>>,
  packages: readonly string[] = [],
): RunnerProject => ({
  manifest: "package.json",
  names: Object.keys(scripts),
  packages,
  verdict: (name) =>
    npmScriptRef(
      { scripts: { kind: "scripts", scripts }, hasServerJs: false },
      name,
    ),
});

const kindOf = (tool: string, args: string, p: RunnerProject | null) =>
  judgeRunner(tool, args.split(" "), p).kind;

describe("judgeRunner", () => {
  const p = project({ build: "tsc", "pr:comments": "node c.js" }, ["vitest"]);

  it("strict runners report any name that is no script", () => {
    // Guards: `npm run`/`pnpm run`/`npm test` of a missing script read as fine.
    expect(kindOf("npm", "run nope", p)).toBe("dead");
    expect(kindOf("pnpm", "run nope", p)).toBe("dead");
    expect(kindOf("npm", "test", p)).toBe("dead");
  });

  it("strict runners pass a declared script", () => {
    expect(kindOf("npm", "run build", p)).toBe("resolves");
    expect(kindOf("pnpm", "--silent run build", p)).toBe("resolves");
  });

  it("fallback runners report only a near miss of a script", () => {
    expect(kindOf("bun", "run pr::comments", p)).toBe("dead");
    expect(kindOf("pnpm", "buil", p)).toBe("dead");
  });

  it("fallback runners leave builtins, packages, files and far names alone", () => {
    // Guards: a dependency's bin or a runner's own command reported.
    expect(kindOf("pnpm", "vitest", p)).toBe("undecidable");
    expect(kindOf("pnpm", "install", p)).toBe("undecidable");
    expect(kindOf("bun", "run src/index.ts", p)).toBe("undecidable");
    expect(kindOf("yarn", "run eslint", p)).toBe("undecidable");
    expect(kindOf("npm", "ci", p)).toBe("undecidable");
  });

  it("no package.json is undecidable, never a finding", () => {
    expect(kindOf("npm", "run build", null)).toBe("undecidable");
  });
});

describe("closest and isPlaceholder", () => {
  it("a short name reaches one edit, a long one two", () => {
    expect(closest("tsc", ["test"])).toBeUndefined();
    expect(closest("buidl", ["build"])).toBeUndefined();
    expect(closest("biuld", ["build"])).toBeUndefined();
    expect(closest("buil", ["build"])).toBe("build");
    expect(closest("pr::comment", ["pr:comments"])).toBe("pr:comments");
  });

  it("marks the shapes a reader fills in", () => {
    expect(["<file>", "...", "$X", "{x}", "TARGET"].every(isPlaceholder)).toBe(
      true,
    );
    expect(["build", "pr:comments"].some(isPlaceholder)).toBe(false);
  });
});
