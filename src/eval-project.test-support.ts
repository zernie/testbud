/**
 * A scratch project whose eval files run through the built CLI on a fake agent
 * binary, first on PATH, that answers "ok" and calls no model.
 */
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

import { adapterForInstructionFile } from "./adapter-registry.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";

/** The built `testbud/eval` entry an eval file of the project imports. */
export const EVAL_ENTRY = resolve(
  import.meta.dirname,
  "..",
  "dist/entries/eval.js",
);

const HARNESS = adapterForInstructionFile("CLAUDE.md")?.name ?? "";

/** The imports every eval file of a project starts with. */
export const IMPORTS = `import { defineEval, stat } from ${JSON.stringify(EVAL_ENTRY)};\n`;

/** What an eval of a project says besides the fixed pieces; each part is source text. */
export interface EvalText {
  readonly prompt?: string;
  readonly score?: string;
  readonly assert?: string;
  readonly more?: string;
}

/** `defineEval({…})` as source text: one case, one trial, a rate of the runs that scored 1. */
export const evalText = (t: EvalText = {}): string =>
  `defineEval({
  cases: () => [{ n: 0 }],
  trials: 1,
  task: () => ({ prompt: ${t.prompt ?? `"task"`} }),
  score: ${t.score ?? `(run) => (run.output === "ok" ? 1 : 0)`},
  report: (s, i) => ({ rate: stat({ id: "t:rate" }, (xs) => xs.filter((x) => x.value === 1).length / xs.length)(s, i) }),
  model: "claude-sonnet-4-6-20260101",
  env: { kind: "local", inherit: "all", reason: "a fake agent binary" },
  assert: ${t.assert ?? `(r) => r.rate.atLeast(1)`},
  ${t.more ?? ""}
})`;

/** How a command ended: its exit code, and everything it printed. */
export interface Ran {
  readonly code: number;
  readonly out: string;
}

/** Scratch projects under one folder, removed together. */
export class EvalProjects {
  readonly #root = mkdtempSync(join(tmpdir(), "testbud-eval-projects-"));
  #count = 0;

  constructor() {
    const agent = join(this.#root, "bin", "claude");
    mkdirSync(dirname(agent));
    writeFileSync(
      agent,
      `#!/bin/sh\ncase "$1" in --version) echo "9.9.9"; exit 0;; esac\n` +
        `echo run >> "${this.#log}"\n` +
        `echo '{"type":"result","result":"ok","num_turns":1}'\n`,
    );
    chmodSync(agent, 0o755);
    appendFileSync(this.#log, "");
  }

  get #log(): string {
    return join(this.#root, "agent-runs.log");
  }

  /** How many agent runs were started since this was last asked. */
  agentRuns(): number {
    const n = readFileSync(this.#log, "utf8").split("\n").length - 1;
    writeFileSync(this.#log, "");
    return n;
  }

  #next(): string {
    this.#count += 1;
    return join(this.#root, `p${String(this.#count)}`);
  }

  /** A new project holding `files`, by path. */
  project(files: Readonly<Record<string, string>>): EvalProject {
    const dir = this.#next();
    const project = new EvalProject(dir, dirname(this.#log));
    project.write({
      "package.json": JSON.stringify({ name: "fixture", private: true }),
      ".testbudrc.json": JSON.stringify({ harnesses: { [HARNESS]: {} } }),
      ...files,
    });
    return project;
  }

  /** A copy of `from` at a new path, with `files` written over it. */
  copy(
    from: EvalProject,
    files: Readonly<Record<string, string>>,
  ): EvalProject {
    const dir = this.#next();
    cpSync(from.dir, dir, { recursive: true, verbatimSymlinks: true });
    const project = new EvalProject(dir, dirname(this.#log));
    project.write(files);
    return project;
  }

  remove(): void {
    rmSync(this.#root, { recursive: true, force: true });
  }
}

/** One scratch project. */
export class EvalProject {
  constructor(
    readonly dir: string,
    private readonly root: string,
  ) {}

  write(files: Readonly<Record<string, string>>): void {
    Object.entries(files).forEach(([path, text]) => {
      const at = join(this.dir, path);
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, text);
    });
  }

  read(path: string): string {
    return readFileSync(join(this.dir, path), "utf8");
  }

  remove(path: string): void {
    rmSync(join(this.dir, path));
  }

  has(path: string): boolean {
    return existsSync(join(this.dir, path));
  }

  /** Run the built CLI in the project: `testbud <args>`. */
  async run(...args: readonly string[]): Promise<Ran> {
    const r = await runCliInProcess([...args], {
      cwd: this.dir,
      env: {
        PATH: `${join(this.root, "bin")}${delimiter}${process.env["PATH"] ?? ""}`,
        TESTBUD_EVAL_LOCK: undefined,
      },
    });
    return { code: r.exitCode, out: r.stdout + r.stderr };
  }
}
