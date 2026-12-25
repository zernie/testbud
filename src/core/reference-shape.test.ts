/**
 * `referenceCandidate` — which markdown references are a path into the
 * repository at all. Every shape that is not one has a fixture that stays
 * silent, next to the path-shaped twin that is kept.
 */
import { describe, it, expect } from "vitest";

import { isUnderOutputDir, referenceCandidate } from "./reference-shape.js";

const code = (v: string, line = `see \`${v}\``) =>
  referenceCandidate(v, "code", { line });
const link = (v: string, line = `see [x](${v})`) =>
  referenceCandidate(v, "link", { line });

describe("referenceCandidate — kept", () => {
  it("a code span with a directory and a known extension, gated by its source", () => {
    // Guards: the whole value, not only that something came back.
    expect(code("docs/setup.md")).toEqual({
      token: "docs/setup.md",
      path: "docs/setup.md",
      via: "code",
      gate: "source",
    });
  });

  it("a code span ending in a slash is a directory reference, gated", () => {
    expect(code("src/core/")).toEqual({
      token: "src/core/",
      path: "src/core/",
      via: "code",
      gate: "source",
    });
  });

  it("a relative link of any shape, ungated", () => {
    expect(link("guide")).toEqual({
      token: "guide",
      path: "guide",
      via: "link",
      gate: "none",
    });
  });

  it("strips a leading ./, an anchor, a link query and a :line suffix", () => {
    expect(link("./docs/a.md#usage")?.path).toBe("docs/a.md");
    expect(link("docs/a.md?plain=1")?.path).toBe("docs/a.md");
    expect(code("src/a.ts:12")?.path).toBe("src/a.ts");
    expect(code("src/a.ts:12:3")?.path).toBe("src/a.ts");
    expect(code("docs/a.md#heading")?.path).toBe("docs/a.md");
  });

  it("a link destination may hold a plain space; a code span with one is a command", () => {
    // Guards: `[x](<docs/my file.md>)` arrives decoded and is still a path.
    expect(link("docs/my file.md", "see [x](<docs/my file.md>)")).toEqual({
      token: "docs/my file.md",
      path: "docs/my file.md",
      via: "link",
      gate: "none",
    });
    expect(code("docs/my file.md")).toBeNull();
    expect(link("docs/my\tfile.md")).toBeNull();
  });

  it("a file named in another script is a path", () => {
    expect(code("заметки/план.md")?.path).toBe("заметки/план.md");
  });

  it("trims the span", () => {
    expect(code(" docs/a.md ")?.token).toBe("docs/a.md");
  });
});

describe("referenceCandidate — silent", () => {
  it.each([
    ["a URL", "https://example.com/a.md"],
    ["mailto", "mailto:someone@example.com"],
    ["a node builtin", "node:fs/promises"],
    ["an npm specifier", "npm:left-pad/index.js"],
    ["a bare anchor", "#install"],
    ["an absolute path without an extension", "/etc/hosts"],
    ["a home path", "~/notes/a.md"],
    ["a variable", "$HOME/a.md"],
    ["a braced variable", "${ROOT}/a.md"],
    ["a Windows variable", "%APPDATA%/a.json"],
    ["a glob", "src/**/*.ts"],
    ["a brace glob", "src/{a,b}.ts"],
    ["a placeholder", "docs/<name>.md"],
    ["path/to", "path/to/file.md"],
    ["a date placeholder", "logs/YYYY-MM-DD.md"],
    ["a number placeholder", "docs/NNN-title.md"],
    ["an xxx placeholder", "notes/xxx.md"],
    ["a title-case Xxx slot", "src/hooks/useXxxConfig.ts"],
    ["an ellipsis", "docs/.../a.md"],
    ["a foo segment", "foo/bar.md"],
    ["a baz file", "src/baz.ts"],
    ["a scoped package", "@scope/pkg/index.js"],
    ["a dist path", "dist/cli.js"],
    ["a build path", "build/out.js"],
    ["coverage", "coverage/lcov.info.json"],
    ["node_modules", "node_modules/x/package.json"],
    [".next", ".next/server/app.js"],
    [".testbud", ".testbud/runs.jsonl"],
    ["target", "target/debug/main.rs"],
    ["a local-only settings file", ".config/settings.local.json"],
    ["a local-only env file", "app/.env.local"],
    ["a call", "src/a.ts(x)"],
    ["an empty span", ""],
    ["a dot", "."],
    ["a parent", ".."],
  ])("%s: %s", (_name, value) => {
    expect(code(value)).toBeNull();
    expect(link(value)).toBeNull();
  });
});

describe("referenceCandidate — silent code spans (a link of the same shape is kept)", () => {
  it.each([
    ["a suffix", ".spec.ts"],
    ["a git branch", "origin/main"],
    ["a feature branch", "feat/new-rule"],
    ["a MIME type", "application/json"],
    ["an owner/repo", "octo/widgets"],
    ["and/or", "and/or"],
    ["an RPC method", "tools/list"],
    ["dotted code", "process.env.X"],
    ["a method call", "foo.bar()"],
    ["a slash-less directory", "src/"],
    ["a path symbol reference (refs.ts owns it)", "src/a.ts#parse"],
    ["an HTTP route", "GET /health"],
    ["a command", "npm run build.sh"],
    ["a route", "/health"],
    ["an extension outside the list", "logs/run.log"],
    ["a single-character glob (in a link, `?` starts a query)", "src/a?.ts"],
  ])("code span — %s: %s", (_name, value) => {
    expect(code(value)).toBeNull();
  });
});

describe("referenceCandidate — the produced-file cue", () => {
  it.each([
    ["docs/api.md", "the generated `docs/api.md` lists every export"],
    ["out2/report.json", "the build writes `out2/report.json`"],
    ["notes/today.md", "a `notes/today.md` is created on first run"],
    ["cache2/state.json", "`cache2/state.json` is gitignored"],
  ])("a line saying the file is produced: %s", (value, line) => {
    expect(code(value, line)).toBeNull();
    // Guards: the cue decides, not the path — the same path on a plain line is kept.
    expect(code(value, `see \`${value}\``)).not.toBeNull();
  });
});

describe("isUnderOutputDir", () => {
  it("is true through any output segment, or for a local-only name", () => {
    expect(isUnderOutputDir("pkg/dist/a.js")).toBe(true);
    expect(isUnderOutputDir("CLAUDE.local.md")).toBe(true);
    expect(isUnderOutputDir("docs/distribution.md")).toBe(false);
    expect(isUnderOutputDir("docs/localization.md")).toBe(false);
  });
});

describe("referenceCandidate — slots, placeholder links and prose cues", () => {
  it("a template's slot segment is no path", () => {
    // Guards: each spelling of a slot the SLOT_SEGMENT pattern names.
    expect(
      [
        "packages/ui/src/elements/ComponentName/",
        "docs/versions/MAJOR.MINOR.mdx",
        "site/docs/plugins/myplugin.md",
        "skills/my-skill/SKILL.md",
      ].map((v) => code(v)),
    ).toEqual([null, null, null, null]);
    // Guards: a word that merely ends in "name" is no slot.
    expect(code("src/rename/hostname.ts")?.path).toBe("src/rename/hostname.ts");
  });

  it("the clean twin: capitals that are no version word stay a path", () => {
    // Guards: a real upper-case file name is not taken for a slot.
    expect(code("references/WORKSPACES.md")?.path).toBe(
      "references/WORKSPACES.md",
    );
    expect(code("src/mysql/conn.ts")?.path).toBe("src/mysql/conn.ts");
  });

  it("a placeholder link destination is no path; a real one-word link is", () => {
    // Guards: both halves of PLACEHOLDER_LINKS.
    expect(link("link")).toBeNull();
    expect(link("CHANGELOG")?.path).toBe("CHANGELOG");
  });

  it("a fetched or materialized file on the line is produced", () => {
    // Guards: the produced words added for files a build or a script brings in.
    expect(
      code("apps/kb/content/", "fetched into `apps/kb/content/`"),
    ).toBeNull();
    expect(code("apps/kb/content/", "lives in `apps/kb/content/`")?.path).toBe(
      "apps/kb/content/",
    );
  });

  it("a prose cue drops the candidate; without one it is kept", () => {
    const cue = { block: ["deleted"], before: ["deleted"], lead: [] };
    const none = { block: ["see"], before: ["see"], lead: [] };
    // Guards: referenceCandidate reads the prose it is handed.
    expect(
      referenceCandidate("references/finance.md", "code", {
        line: "",
        prose: cue,
      }),
    ).toBeNull();
    expect(
      referenceCandidate("references/finance.md", "code", {
        line: "",
        prose: none,
      })?.path,
    ).toBe("references/finance.md");
  });
});

describe("referenceCandidate — root-anchored code spans", () => {
  it("a code span from the root with a directory part is read from the root", () => {
    // Guards: the leading slash is dropped and the gate is the root's.
    expect(code("/src/core/a.ts")).toEqual({
      token: "/src/core/a.ts",
      path: "src/core/a.ts",
      via: "root-anchored",
      gate: "root",
    });
  });

  it("the clean twins: a slash command, a route, a system path, a scheme-less URL, a root link", () => {
    // Guards: what has no directory part and extension (or trailing slash) is
    // no root-anchored path; a link from the root stays unread.
    expect(
      [
        "/review",
        "/compact",
        "/api/users",
        "/etc/hosts",
        "/usr/local/bin/x",
        "//cdn.example.com/lib/a.js",
      ].map((v) => code(v)),
    ).toEqual([null, null, null, null, null, null]);
    expect(link("/docs/a.md")).toBeNull();
  });
});

describe("referenceCandidate — bare file names", () => {
  it("a slash-less code span with a known extension is a bare-name candidate", () => {
    // Guards: the shape the near-miss lookup reads, tagged so the finding says so.
    expect(code("validate-migration.js")).toEqual({
      token: "validate-migration.js",
      path: "validate-migration.js",
      via: "bare-name",
      gate: "name",
    });
  });

  it("the clean twins: a dotfile, a suffix, an extensionless name, a local-only file", () => {
    // Guards: these never reach the near-miss lookup at all.
    expect(
      [".env", ".spec.ts", "Dockerfile", "CLAUDE.local.md", "run.log"].map(
        (v) => code(v),
      ),
    ).toEqual([null, null, null, null, null]);
  });

  it("a well-known object's property, and a placeholder name, stay silent", () => {
    // Guards: a dotted identifier read as a bare file name — `env` is a file extension too.
    expect(["process.env", "import.meta.env"].map((v) => code(v))).toEqual([
      null,
      null,
    ]);
    // Guards: a placeholder bare name — a slot for the reader, never a file to find.
    expect(
      ["example.ts", "my-notes.md", "foo.ts", "noFooBar.ts", "my-*.md"].map(
        (v) => code(v),
      ),
    ).toEqual([null, null, null, null, null]);
  });

  it("a real bare name with the same extensions fires", () => {
    // Guards: a dotted identifier read as a bare file name — a file stem is still read.
    expect(code("production.env")?.via).toBe("bare-name");
    // Guards: a placeholder bare name — a name that only contains a common word is read.
    expect(code("examples-index.ts")?.via).toBe("bare-name");
    expect(code("progress_bar.py")?.via).toBe("bare-name");
  });
});

describe("referenceCandidate — a placeholder word inside a path", () => {
  it("a segment holding foo, baz or qux stays silent", () => {
    // Guards: a placeholder segment — `test_foo.py` and `noFooBar.ts` name an example file.
    expect(
      ["tests/test_foo.py::test_bar[case1]", "lint/rules/noFooBar.spec.ts"].map(
        (v) => code(v),
      ),
    ).toEqual([null, null]);
  });

  it("a segment whose word only starts like one fires", () => {
    // Guards: a placeholder segment — `food`, `bazaar` are words, not placeholders.
    expect(code("src/food.ts")?.via).toBe("code");
    expect(code("src/bazaar/menu.ts")?.via).toBe("code");
  });
});

describe("referenceCandidate — an example cue", () => {
  const example = { block: ["e.g"], before: ["e.g"], lead: [] };

  it("keeps a code span with a directory, gated on its whole directory", () => {
    // Guards: an example is read only where its directory exists (rails `e.g. tools/release.rb`).
    expect(
      referenceCandidate("tools/release.rb", "code", {
        line: "",
        prose: example,
      }),
    ).toEqual({
      token: "tools/release.rb",
      path: "tools/release.rb",
      via: "code",
      gate: "directory",
    });
  });

  it("drops a bare name and a root-anchored span named as an example", () => {
    // Guards: an example bare name is a kind of file, never a near miss.
    expect(
      ["config.json", "/src/a.ts"].map((v) =>
        referenceCandidate(v, "code", { line: "", prose: example }),
      ),
    ).toEqual([null, null]);
  });
});

describe("referenceCandidate — a pytest node id", () => {
  it("is stripped from a code span; the token stays as written", () => {
    // Guards: `tests/x.py::C::t` names the file `tests/x.py`.
    expect(code("tests/x.py::TestC::test_a")).toEqual({
      token: "tests/x.py::TestC::test_a",
      path: "tests/x.py",
      via: "code",
      gate: "source",
    });
  });

  it("the clean twin: a Rust path is no path once its tail is gone", () => {
    // Guards: the `::` cut does not invent a path out of a module path.
    expect(code("std::fs::read")).toBeNull();
  });
});
