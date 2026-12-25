/**
 * `deadCommands` — a documented command is dead only when no candidate
 * directory runs it. Each check has both halves: a planted defect that fires
 * and the clean twin that stays silent. The input is a markdown file and a
 * file map, read through the same two models the scan builds.
 */
import { describe, expect, it } from "vitest";

import { deadCommands, isJudgedTool } from "./command-resolves.js";
import { documentedCommands } from "./documented-commands.js";
import { listingOfPaths } from "./instruction-imports.js";
import { projectFactsOf } from "./project-facts.js";

/** The problems `markdown` in `from` has against the repository `files`. */
function problemsOf(
  markdown: string,
  files: Readonly<Record<string, string>>,
  from = "AGENTS.md",
) {
  const commands = documentedCommands(
    [{ path: from, text: markdown }],
    () => false,
    isJudgedTool,
  );
  const project = projectFactsOf(
    { list: listingOfPaths(Object.keys(files)), read: (p) => files[p] },
    commands.flatMap((c) => c.cwds),
  );
  return deadCommands(commands, project).map((d) => d.problem);
}

const pkg = (scripts: Readonly<Record<string, string>>, more = {}) =>
  JSON.stringify({ scripts, ...more });

describe("deadCommands — package scripts", () => {
  it("`pnpm run` of a script the package does not declare fires", () => {
    // Guards: a missing script read as fine.
    expect(
      problemsOf("`pnpm run no-such-script`", {
        "package.json": pkg({ build: "tsc" }),
      }),
    ).toEqual([
      {
        kind: "missing-script",
        tool: "pnpm",
        script: "no-such-script",
        manifest: "package.json",
      },
    ]);
  });

  it("`npm run` of a declared script, and `npm start` with server.js, stay silent", () => {
    expect(
      problemsOf("`npm run build` and `npm start`", {
        "package.json": pkg({ build: "tsc" }),
        "server.js": "",
      }),
    ).toEqual([]);
  });

  it("a near miss names the script it meant", () => {
    const [problem] = problemsOf("`bun run pr::comments`", {
      "package.json": pkg({ "pr:comments": "node x.js" }),
    });
    // Guards: the typo reported without the name to type instead.
    expect(problem).toMatchObject({
      kind: "missing-script",
      script: "pr::comments",
      hint: "pr:comments",
    });
  });

  it("a bare runner name that may be a dependency's bin stays silent", () => {
    // Guards: `pnpm vitest` (a bin, no node_modules in an audit) reported.
    expect(
      problemsOf("`pnpm vitest` then `bun tsc` then `pnpm test`", {
        "package.json": pkg({ test: "vitest" }, { devDependencies: {} }),
      }),
    ).toEqual([]);
  });
});

describe("deadCommands — where a script is looked up, and what stays silent", () => {
  it("a script is looked up in the nearest package.json above where it runs", () => {
    const files = {
      "package.json": pkg({ lint: "eslint" }),
      "web/package.json": pkg({ dev: "vite" }),
    };
    expect(problemsOf("`cd web && npm run dev`", files)).toEqual([]);
    // Guards: the root manifest read for a command that runs in `web`.
    expect(problemsOf("`cd web && npm run lint`", files)).toMatchObject([
      { kind: "missing-script", manifest: "web/package.json" },
    ]);
  });

  it("a flag that moves the command, or a placeholder, stays silent", () => {
    expect(
      problemsOf(
        "`pnpm --filter web run nope`, `npm run nope -w web`, `npm run {script}`",
        { "package.json": pkg({ build: "tsc" }) },
      ),
    ).toEqual([]);
  });

  it("a command that resolves from one candidate directory stays silent", () => {
    // From docs/, the folder has no package.json; the root's has the script.
    expect(
      problemsOf(
        "`npm run build`",
        { "package.json": pkg({ build: "tsc" }) },
        "docs/AGENTS.md",
      ),
    ).toEqual([]);
  });
});

describe("deadCommands — make", () => {
  const makefile = { Makefile: ".PHONY: build\nbuild:\n\tgo build\n" };

  it("a target the Makefile declares stays silent", () => {
    expect(problemsOf("`make build`", makefile)).toEqual([]);
  });

  it("a target the Makefile lacks fires", () => {
    // Guards: a missing make target read as fine.
    expect(problemsOf("`make deploy`", makefile)).toEqual([
      { kind: "missing-target", target: "deploy", makefile: "Makefile" },
    ]);
  });

  it("`make` with no Makefile anywhere it may run fires", () => {
    expect(problemsOf("`make build`", {})).toEqual([
      { kind: "no-makefile", dir: "" },
    ]);
  });

  it("a Makefile beyond the narrow read, or `make -C`, stays silent", () => {
    expect(
      problemsOf("`make deploy` and `make -C sub nope`", {
        Makefile: "include rules.mk\nbuild:\n",
      }),
    ).toEqual([]);
  });
});

describe("deadCommands — dotnet and cargo", () => {
  it("`dotnet run` where no project file is fires", () => {
    // Guards: the cd prefix ignored, so the repository root answers for it.
    expect(
      problemsOf("`cd dotnet/samples/Hello && dotnet run`", {
        "dotnet/samples/Other/Other.csproj": "",
      }),
    ).toEqual([
      { kind: "no-project", tool: "dotnet", dir: "dotnet/samples/Hello" },
    ]);
  });

  it("`dotnet run` beside a project, or naming one, stays silent", () => {
    expect(
      problemsOf(
        "`cd app && dotnet run -c Release` and `dotnet build --project x/x.csproj`",
        { "app/app.csproj": "" },
      ),
    ).toEqual([]);
  });

  it("`cargo build` with no Cargo.toml at or above where it runs fires", () => {
    expect(problemsOf("`cd tools && cargo build`", {})).toMatchObject([
      { kind: "no-project", tool: "cargo" },
    ]);
  });

  it("`cargo test` under a Cargo.toml, and `cargo install`, stay silent", () => {
    expect(
      problemsOf("`cd crates/a && cargo test` and `cargo install ripgrep`", {
        "Cargo.toml": "",
        "crates/a/src/lib.rs": "",
      }),
    ).toEqual([]);
  });
});
