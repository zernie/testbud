/**
 * What a command says when it cannot choose a harness (#1165): every command
 * the refusal prints works when run exactly as printed, for every candidate,
 * and the repository is not refused again afterwards. The refusal once told
 * the user that `init` writes the missing key, and `init` refused the same way.
 *
 * The commands are read off the printed text and run by a real shell, so the
 * wording around them is free to change. PATH holds only `node` and two
 * stand-ins: `npx testbud` starts the built CLI, `npm` installs nothing.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

import {
  ADAPTERS,
  getAdapter,
  resolveHarnessSelection,
} from "./adapter-registry.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import {
  enterDefaults,
  harnessRefusal,
  selectionOf,
  type NeedsChoice,
} from "./harness-selection.js";

const CLI = resolve(import.meta.dirname, "..", "dist", "cli.js");

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach(cleanupTmpDir);
});

/** A scratch dir, removed after the test. */
function scratch(name: string): string {
  const dir = makeTmpDir(name);
  dirs.push(dir);
  return dir;
}

/** A scratch repo holding `files`; its path has a space, as a user's may. */
function repo(files: Readonly<Record<string, string>>): string {
  const dir = join(scratch("refusal"), "my repo");
  mkdirSync(dir);
  Object.entries({ "package.json": '{ "name": "t" }\n', ...files }).forEach(
    ([rel, text]) => {
      writeFileSync(join(dir, rel), text);
    },
  );
  return dir;
}

/** A PATH where `npx testbud …` is the built CLI and `npm …` does nothing. */
function bin(): string {
  const dir = scratch("refusal-bin");
  symlinkSync(process.execPath, join(dir, "node"));
  const script = (name: string, body: string): void => {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  script(
    "npx",
    `[ "$1" = testbud ] || exit 64; shift; exec node '${CLI}' "$@"`,
  );
  script("npm", "exit 0");
  return dir;
}

/** Run one command line in `cwd` with a shell, headless. */
function sh(command: string, cwd: string) {
  const r = spawnSync("/bin/sh", ["-c", command], {
    cwd,
    encoding: "utf-8",
    timeout: 120_000,
    env: {
      ...process.env,
      PATH: bin(),
      HOME: scratch("refusal-home"),
      CI: "1",
    },
  });
  return { code: r.status, text: r.stdout + r.stderr, stderr: r.stderr };
}

/** Every command printed in `text`: a line's text from its first command word on. */
const commandsIn = (text: string): string[] =>
  text
    .split("\n")
    .map((line) => /(?:cd .* && )?npx testbud .*$/.exec(line)?.[0])
    .filter((c) => c !== undefined);

/** The harness each printed command names. */
const named = (commands: readonly string[]): (string | undefined)[] =>
  commands.map((c) => /--harness=(\S+)/.exec(c)?.[1]);

/** The `needs-choice` a repo gives. */
function needsChoiceOf(root: string): NeedsChoice {
  const sel = resolveHarnessSelection({ root });
  if (sel.kind !== "needs-choice") throw new Error(`${root} chose a harness`);
  return sel;
}

describe("a refusal's commands work as printed", () => {
  const cases = [
    ["only a shared file", { "AGENTS.md": "# Agents\n" }],
    ["no harness file at all", {}],
  ] as const;

  it.each(cases)("%s: `init` and `lint`", (_name, files) => {
    const names = needsChoiceOf(repo(files)).candidates.map((a) => a.name);
    for (const verb of ["init --yes", "lint"]) {
      const first = sh(`npx testbud ${verb}`, repo(files));
      expect(first.code, first.text).toBe(2);
      const commands = commandsIn(first.stderr);
      // Guards: each candidate has a command, and none is printed without its harness.
      expect(named(commands)).toEqual(names);
      for (const command of commands) {
        const dir = repo(files);
        const ran = sh(command, dir);
        // Guards: #1165 — the fix sent the user to a command that refused the same way.
        expect(ran.code, `${command}\n${ran.text}`).toBe(0);
        // Guards: the choice is recorded, so the refused command is not refused again.
        const again = sh(`npx testbud ${verb}`, dir);
        expect(commandsIn(again.stderr), again.text).toEqual([]);
      }
    }
  });

  it("for another directory: run from here, the command sets up that one", () => {
    const there = repo({ "AGENTS.md": "# Agents\n" });
    const here = repo({});
    const refused = sh(`npx testbud lint '${there}'`, here);
    expect(refused.code, refused.text).toBe(2);
    const commands = commandsIn(refused.stderr);
    expect(commands.length).toBeGreaterThan(0);
    const [command = ""] = commands;
    const ran = sh(command, here);
    expect(ran.code, ran.text).toBe(0);
    // Guards: the config is written where it is read — the target, never the cwd.
    expect(readFileSync(join(there, ".testbudrc.json"), "utf-8")).toContain(
      named([command])[0],
    );
    expect(() => readFileSync(join(here, ".testbudrc.json"))).toThrow();
  });
});

describe.each(ADAPTERS.map((a) => [a.name, a] as const))(
  "the candidates are the registry's, not a list of ours (beside %s)",
  (_name, builtIn) => {
    /** An adapter of someone else's, registered beside the built-in ones. */
    const thirdParty: HarnessAdapter = { ...builtIn, name: "acme-agent" };

    it("a third-party adapter gets its own command", () => {
      expect(getAdapter(thirdParty.name)).toBeUndefined();
      const sel = selectionOf({ kind: "none" }, [...ADAPTERS, thirdParty]);
      if (sel.kind !== "needs-choice") throw new Error("unreachable");
      // Guards: the refusal is built from the adapters it is given.
      expect(
        named(commandsIn(harnessRefusal(sel, { target: "/r", cwd: "/r" }))),
      ).toEqual([...ADAPTERS, thirdParty].map((a) => a.name));
    });

    it("`init`'s Enter takes own files, and never a file several tools read", () => {
      const own = { adapter: builtIn, strength: 1, path: "x" };
      expect(enterDefaults({ kind: "own", found: [own] })).toEqual([builtIn]);
      // Guards: a repository of a tool testbud does not know set up for the one
      // harness it knows that reads the same file.
      expect(
        enterDefaults({
          kind: "shared-only",
          paths: ["AGENTS.md"],
          candidates: [thirdParty],
        }),
      ).toEqual([]);
      expect(enterDefaults({ kind: "none" })).toEqual([]);
    });
  },
);
