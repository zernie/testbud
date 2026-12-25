/**
 * `documentedCommands` — which code in a markdown file is a command the agent
 * is told to run, where it is written, and the directories it may run from.
 */
import { describe, expect, it } from "vitest";

import {
  documentedCommands,
  type DocumentedCommand,
} from "./documented-commands.js";
import { listingOfPaths } from "./instruction-imports.js";

const never = (): boolean => false;
const every = (): boolean => true;

const NO_FILES = listingOfPaths([]);

const commandsOf = (
  text: string,
  path = "docs/guide.md",
): readonly DocumentedCommand[] =>
  documentedCommands(
    [{ path, text }],
    { excluded: never, wanted: every },
    NO_FILES,
  );

/** Each command as its literal words joined by a space. */
const said = (cmds: readonly DocumentedCommand[]): readonly string[] =>
  cmds.map((c) =>
    c.argv.map((w) => (w.kind === "literal" ? w.text : "$?")).join(" "),
  );

describe("documentedCommands", () => {
  it("reads an inline code span and a shell fence, each at its line", () => {
    const cmds = commandsOf(
      [
        "Run `pnpm run build` first.",
        "",
        "```bash",
        "$ make test",
        "npm run lint",
        "```",
      ].join("\n"),
    );
    expect(cmds.map((c) => [c.line, c.text])).toEqual([
      [1, "pnpm run build"],
      [4, "make test"],
      [5, "npm run lint"],
    ]);
  });

  it("reads only the `$ ` lines of a console or bare fence", () => {
    const cmds = commandsOf(
      ["```console", "$ make build", "make: Nothing to be done", "```"].join(
        "\n",
      ),
    );
    // Guards: a transcript's output line read as a command.
    expect(said(cmds)).toEqual(["make build"]);
  });

  it("never reads bold text, prose, or a fence in another language", () => {
    const cmds = commandsOf(
      [
        "**npm run build** then make test.",
        "",
        "```js",
        "make('x')",
        "```",
      ].join("\n"),
    );
    // Guards: a command found outside code.
    expect(cmds).toEqual([]);
  });

  it("skips a span that does not parse as shell", () => {
    // Guards: a placeholder span (`<script>` is a redirection) read as a command.
    expect(commandsOf("Run `pnpm run <script>`.")).toEqual([]);
  });
});

describe("documentedCommands — where a command runs", () => {
  it("a literal `cd` moves the command, from the file's folder and from the root", () => {
    const [cmd] = commandsOf(
      "`cd samples/Hello && dotnet run`",
      "docs/guide.md",
    );
    // Guards: the cd prefix dropped, or only one base tried.
    expect(cmd?.text).toBe("dotnet run");
    expect(cmd?.cwds).toEqual(["docs/samples/Hello", "samples/Hello"]);
  });

  it("a `cd` on an earlier line of a block moves the lines after it", () => {
    const cmds = commandsOf(
      ["```sh", "cd web", "npm run dev", "```"].join("\n"),
      "AGENTS.md",
    );
    expect(cmds.map((c) => c.cwds)).toEqual([["web"]]);
  });

  it("marks whether a literal `cd` placed the command", () => {
    const cmds = commandsOf(
      ["```sh", "make docs", "cd web", "make build", "```"].join("\n"),
      "AGENTS.md",
    );
    // Guards: a make command whose folder has no Makefile — the detector needs to know a cd named the folder.
    expect(cmds.map((c) => c.movedByCd)).toEqual([false, true]);
  });

  it("a later span repeating a command an earlier `cd` placed runs there too", () => {
    const md = [
      "```sh",
      "cd docs && make coverage",
      "```",
      "",
      "Re-run `make coverage`, then `make html`.",
    ].join("\n");
    const cmds = commandsOf(md, "skills/x/SKILL.md");
    // Guards: a make command whose folder has no Makefile — the prose repeats a command the block placed with a cd.
    expect(cmds.map((c) => [c.text, c.cwds, c.movedByCd])).toEqual([
      ["make coverage", ["skills/x/docs", "docs"], true],
      ["make coverage", ["skills/x/docs", "docs"], true],
      ["make html", ["skills/x", ""], false],
    ]);
  });

  it("a `cd` to somewhere it cannot follow drops the commands after it", () => {
    const cmds = commandsOf(
      ["```sh", 'cd "$REPO"', "make build", "```"].join("\n"),
    );
    // Guards: a command judged from a directory that is a guess.
    expect(cmds).toEqual([]);
  });

  it("a word that varies is kept as dynamic, not as text", () => {
    const [cmd] = commandsOf("`make $TARGET`");
    expect(cmd?.argv[1]).toEqual({ kind: "dynamic" });
  });
});

describe("documentedCommands — what is kept", () => {
  it("keeps a command's text and line after a non-ASCII character", () => {
    const cmds = commandsOf(
      ["```sh", 'echo "✅ ready"', "make build", "```"].join("\n"),
    );
    // Guards: byte offsets read as string indices, cutting the text short.
    expect(cmds.map((c) => [c.line, c.text])).toEqual([
      [2, 'echo "✅ ready"'],
      [3, "make build"],
    ]);
  });

  it("keeps only the programs the caller wants", () => {
    const cmds = documentedCommands(
      [{ path: "a.md", text: "`make a` and `.octo/STATE.md`" }],
      { excluded: never, wanted: (head) => head === "make" },
      NO_FILES,
    );
    // Guards: every code span that parses as shell kept in the model.
    expect(said(cmds)).toEqual(["make a"]);
  });

  it("the ignore markers silence their line, or the file", () => {
    // Guards: an author's opt-out not honoured.
    expect(
      said(commandsOf("`make a` <!-- testbud:ignore -->\n\n`make b`")),
    ).toEqual(["make b"]);
    expect(commandsOf("<!-- testbud:ignore-file -->\n\n`make a`\n")).toEqual(
      [],
    );
  });

  it("an excluded file is not read", () => {
    expect(
      documentedCommands(
        [{ path: "vendor/x.md", text: "`make build`" }],
        { excluded: (p) => p.startsWith("vendor/"), wanted: every },
        NO_FILES,
      ),
    ).toEqual([]);
  });
});
