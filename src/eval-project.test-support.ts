/**
 * A scratch project whose eval files run through the built CLI on fake agent
 * binaries, one per harness and first on PATH, that answer "ok" and call no model.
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

import { toCamelCase } from "remeda";

import { ADAPTERS, adapterForInstructionFile } from "./adapter-registry.js";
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

/** One harness a project's eval can name as a target. */
export interface ProjectHarness {
  readonly name: string;
  /** The binary its fake stands in for. */
  readonly binary: string;
  /** Whether its runs report a cost, so `maxCostUsd` can hold there. */
  readonly reportsCost: boolean;
  /** The import that brings its function into an eval file. */
  readonly imports: string;
  /** A call of that function, as source text. */
  readonly call: string;
}

/** Every harness that can run an eval. */
export const projectHarnesses = async (): Promise<readonly ProjectHarness[]> =>
  Promise.all(
    ADAPTERS.flatMap((a) => (a.harnessTesting ? [a] : [])).map(async (a) => {
      const f = toCamelCase(a.name);
      const entry = resolve(
        import.meta.dirname,
        `../dist/entries/harness/${a.name}.js`,
      );
      return {
        name: a.name,
        binary: a.runtime.agentBinary,
        reportsCost: (await a.liveDriver()).costUsd?.kind === "reported",
        imports: `import { ${f} } from ${JSON.stringify(entry)};\n`,
        call: `${f}()`,
      };
    }),
  );

/** What lets each harness that has no sandbox here run a fake unconfined. */
const UNCONFINED: Readonly<Record<string, string>> = Object.fromEntries(
  ADAPTERS.map((a) => [
    `TESTBUD_UNCONFINED_${a.name.toUpperCase().replaceAll("-", "_")}_EVAL`,
    "test: a fake agent on PATH",
  ]),
);

/** What an eval of a project says besides the fixed pieces; each part is source text. */
export interface EvalText {
  readonly prompt?: string;
  readonly score?: string;
  readonly assert?: string;
  /** The eval's targets, in place of its model. */
  readonly targets?: string;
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
  ${t.targets === undefined ? `model: "claude-sonnet-4-6-20260101"` : `targets: ${t.targets}`},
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
    mkdirSync(join(this.#root, "bin"));
    ADAPTERS.forEach(({ runtime }) => {
      this.#fake(runtime.agentBinary);
    });
    appendFileSync(this.#log, "");
  }

  get #log(): string {
    return join(this.#root, "agent-runs.log");
  }

  /** A binary that logs its start and answers "ok" in the words of every harness: each parser reads its own. */
  #fake(binary: string): void {
    const agent = join(this.#root, "bin", binary);
    writeFileSync(
      agent,
      `#!/bin/sh\ncase "$1" in --version) echo "${binary} 9.9.9"; exit 0;; esac\n` +
        `echo ${binary} >> "${this.#log}"\n` +
        `echo '{"type":"result","result":"ok","num_turns":1}'\n` +
        `echo '{"type":"item.completed","item":{"id":"1","type":"agent_message","text":"ok"}}'\n` +
        `echo '{"type":"turn.completed","usage":{"input_tokens":1,"cached_input_tokens":0,"output_tokens":1}}'\n`,
    );
    chmodSync(agent, 0o755);
  }

  /** The binary of each agent run started since this was last asked, in order. */
  agentsRun(): readonly string[] {
    const log = readFileSync(this.#log, "utf8");
    writeFileSync(this.#log, "");
    return log.split("\n").filter((line) => line !== "");
  }

  /** How many agent runs were started since this was last asked. */
  agentRuns(): number {
    return this.agentsRun().length;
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
    return this.runWith({}, ...args);
  }

  /** {@link run}, with `env` over what the project sets. */
  async runWith(
    env: Readonly<Record<string, string | undefined>>,
    ...args: readonly string[]
  ): Promise<Ran> {
    const r = await runCliInProcess([...args], {
      cwd: this.dir,
      env: {
        PATH: `${join(this.root, "bin")}${delimiter}${process.env["PATH"] ?? ""}`,
        TESTBUD_EVAL_LOCK: undefined,
        // CI promises a sandbox, and a fake runs unconfined on purpose.
        TESTBUD_EXPECT_SANDBOX: "",
        ...UNCONFINED,
        ...env,
      },
    });
    return { code: r.exitCode, out: r.stdout + r.stderr };
  }
}
