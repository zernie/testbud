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
  const list = listingOfPaths(Object.keys(files));
  const commands = documentedCommands(
    [{ path: from, text: markdown }],
    { excluded: () => false, wanted: isJudgedTool },
    list,
  );
  const project = projectFactsOf(
    { list, read: (p) => files[p] },
    commands.flatMap((c) => [...c.cwds, ...c.named]),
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

  it("`--if-present` stays silent: npm exits 0 for a missing script", () => {
    // Guards: a documented optional script is not a dead command.
    expect(
      problemsOf(
        "`npm run --if-present optional`, `npm run optional --if-present`",
        {
          "package.json": pkg({ build: "tsc" }),
        },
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

describe("deadCommands — a workspace package beside the file", () => {
  const files = (root: Readonly<Record<string, string>>) => ({
    "package.json": pkg(root),
    "tools/package.json": pkg({ lint: "eslint" }),
  });

  it("a script only the root package.json declares stays silent", () => {
    // Guards: a script whose nearest package.json is a workspace package — the root, a candidate too, declares it.
    expect(
      problemsOf(
        "`pnpm run embeddings --refresh`",
        files({ embeddings: "node e.js" }),
        "tools/skills/AGENTS.md",
      ),
    ).toEqual([]);
    // Guards: a script whose nearest package.json is a workspace package — one further up, not the root, declares it.
    expect(
      problemsOf(
        "`pnpm run embeddings`",
        {
          "package.json": pkg({ build: "tsc" }),
          "apps/package.json": pkg({ embeddings: "node e.js" }),
          "apps/web/package.json": pkg({ dev: "vite" }),
        },
        "apps/web/docs/AGENTS.md",
      ),
    ).toEqual([]);
  });

  it("a script no package.json on the way up declares fires", () => {
    // Guards: a script whose nearest package.json is a workspace package — dead when no candidate declares it.
    expect(
      problemsOf(
        "`pnpm run embeddings --refresh`",
        files({ build: "tsc" }),
        "tools/skills/AGENTS.md",
      ),
    ).toMatchObject([{ kind: "missing-script", script: "embeddings" }]);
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

  it("a target missing from a Makefile that is there fires with no `cd`", () => {
    // Guards: a make command whose folder has no Makefile — a Makefile at another candidate still answers.
    expect(
      problemsOf("`make sync-docs`", makefile, "docs/a/b/AGENTS.md"),
    ).toEqual([
      { kind: "missing-target", target: "sync-docs", makefile: "Makefile" },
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

describe("deadCommands — make, and the folder a `cd` names", () => {
  const makefile = { Makefile: ".PHONY: build\nbuild:\n\tgo build\n" };

  it("`make` after a `cd` into a folder with no Makefile fires", () => {
    // Guards: a make command whose folder has no Makefile — the cd names the folder, so its absence is a finding.
    expect(problemsOf("`cd docs && make coverage`", {})).toEqual([
      { kind: "no-makefile", dir: "docs" },
    ]);
  });

  it("`make` with no `cd` and no Makefile beside the file stays silent", () => {
    const md =
      "Run these from the `docs/` folder.\n\n```sh\nmake coverage\n```";
    // Guards: a make command whose folder has no Makefile — with no cd, the prose names the folder.
    expect(problemsOf(md, {}, "skills/docs-check/SKILL.md")).toEqual([]);
    // Guards: a make command in a deep docs folder — no Makefile there or at the root, no cd.
    expect(problemsOf("`make sync-docs`", {}, "docs/a/b/AGENTS.md")).toEqual(
      [],
    );
  });

  it("a span repeating a command a `cd` placed earlier is judged there", () => {
    const md = [
      "```sh",
      "cd docs && make coverage",
      "```",
      "",
      "Then re-run `make coverage`.",
    ].join("\n");
    const files = { ...makefile, "docs/Makefile": "coverage:\n\tsphinx\n" };
    // Guards: a make command whose folder has no Makefile — the root Makefile lacks the target, the folder the earlier cd named has it.
    expect(problemsOf(md, files, "skills/x/SKILL.md")).toEqual([]);
  });

  it("a second `cd` in a block is also read from the base, as a new terminal", () => {
    const md = [
      "```bash",
      "# Terminal 1",
      "cd server/",
      "serve -p 3000",
      "",
      "# Terminal 2",
      "cd web",
      "make dev",
      "```",
    ].join("\n");
    // Guards: two terminals in one block — the second cd starts from the root, where web/Makefile has the target.
    expect(problemsOf(md, { "web/Makefile": "dev:\n\tvite\n" })).toEqual([]);
    // Guards: two terminals in one block — still dead when neither reading has a Makefile.
    expect(problemsOf(md, {})).toMatchObject([{ kind: "no-makefile" }]);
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

  it("`cargo` in a shipped skill of a repository with no Cargo.toml stays silent", () => {
    // Guards: a cargo command in a skill of a repo without Cargo.toml — no cd, so the skill means the repo it is used in.
    expect(
      problemsOf("```sh\ncargo xtask codegen\n```", {}, "skills/x/SKILL.md"),
    ).toEqual([]);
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

describe("deadCommands — a folder the prose of its section names", () => {
  const md = [
    "# Docs",
    "",
    "The docs app lives in `apps/docs/`.",
    "",
    "```sh",
    "pnpm run embeddings --refresh",
    "```",
  ].join("\n");

  it("a script no candidate declares, the named folder included, fires", () => {
    // Guards: a folder named in the prose that lacks the script clears nothing.
    expect(
      problemsOf(md, {
        "package.json": pkg({ build: "tsc" }),
        "apps/docs/package.json": pkg({ dev: "next" }),
      }),
    ).toMatchObject([{ kind: "missing-script", script: "embeddings" }]);
  });

  it("the clean twin: only the folder the prose names declares the script", () => {
    // Guards: "The docs app lives in `apps/docs/`." over a block running a script of apps/docs/package.json.
    expect(
      problemsOf(md, {
        "package.json": pkg({ build: "tsc" }),
        "apps/docs/package.json": pkg({ embeddings: "node x.js" }),
      }),
    ).toEqual([]);
  });

  it("a heading above the section names the folder for every block under it", () => {
    // Guards: the folder named in a parent section's prose reaches a command in a subsection.
    const nested = md.replace("```sh", "## Refresh\n\n```sh");
    expect(
      problemsOf(nested, {
        "package.json": pkg({ build: "tsc" }),
        "apps/docs/package.json": pkg({ embeddings: "node x.js" }),
      }),
    ).toEqual([]);
  });
});

describe("deadCommands — what a folder named in prose cannot do", () => {
  const md = [
    "# Docs",
    "",
    "The docs app lives in `apps/docs/`.",
    "",
    "```sh",
    "pnpm run embeddings --refresh",
    "```",
  ].join("\n");

  it("a folder named in a sibling section is no candidate", () => {
    // Guards: the scope stays the heading chain, not the whole file.
    const sibling = md.replace("```sh", "# Other\n\n```sh");
    expect(
      problemsOf(sibling, {
        "package.json": pkg({ build: "tsc" }),
        "apps/docs/package.json": pkg({ embeddings: "node x.js" }),
      }),
    ).toMatchObject([{ kind: "missing-script", script: "embeddings" }]);
  });

  it("after a literal cd the named folder is not tried", () => {
    // Guards: a cd names where the command runs; prose around it does not move it.
    const moved = md.replace("pnpm run", "cd web && pnpm run");
    expect(
      problemsOf(moved, {
        "web/package.json": pkg({ build: "tsc" }),
        "apps/docs/package.json": pkg({ embeddings: "node x.js" }),
      }),
    ).toMatchObject([{ kind: "missing-script", script: "embeddings" }]);
  });

  it("a named folder with no Makefile never makes `make` dead", () => {
    // Guards: a folder named nearby only clears; without a cd, no project file is no finding.
    expect(
      problemsOf("See `apps/docs/`: run `make html`.", {
        "apps/docs/README.md": "",
      }),
    ).toEqual([]);
  });
});
