/**
 * `testbud init` installs and prints with the repo's own package manager (#753): the
 * generated workflow's install step and the "run X to fetch it" line, one fixture per
 * manager, through the CLI. `--no-plugin` keeps init from running an install.
 */
import { describe, expect, test } from "vitest";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { load } from "js-yaml";
import { Schema } from "effect";
import { tmpdir } from "node:os";
import {
  COREPACK as COREPACK_PACKAGE,
  installCommand,
} from "./core/download.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import { adapterForInstructionFile } from "./adapter-registry.js";

/**
 * These repos hold no harness's own file, and a headless init never guesses
 * one (#1025); the package manager, not the harness, is under test here.
 */
const harnessFlag = `--harness=${adapterForInstructionFile("CLAUDE.md")?.name ?? ""}`;

interface Fixture {
  readonly files: Readonly<Record<string, string>>;
  readonly packageManager?: string;
}

/** Run `init --no-plugin` in a repo with these files; the workflow text and stdout. */
async function initIn(
  fixture: Fixture,
): Promise<{ workflow: string; stdout: string }> {
  const dir = mkdtempSync(join(tmpdir(), "testbud-ci-install-"));
  try {
    const pkg = {
      name: "demo",
      ...(fixture.packageManager === undefined
        ? {}
        : { packageManager: fixture.packageManager }),
    };
    writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
    Object.entries(fixture.files).forEach(([name, text]) => {
      writeFileSync(join(dir, name), text);
    });
    const { stdout } = await runCliInProcess(
      ["init", "--no-plugin", harnessFlag],
      {
        cwd: dir,
      },
    );
    const workflow = readFileSync(
      join(dir, ".github/workflows/testbud.yml"),
      "utf-8",
    );
    return { workflow, stdout };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SETUP_NODE = '          node-version: "lts/*"\n';
const COREPACK = `      - run: ${installCommand([COREPACK_PACKAGE])} && corepack enable\n`;

interface ManagerCase {
  readonly name: string;
  readonly fixture: Fixture;
  readonly steps: string;
  readonly fetch: string;
}

/** One fixture per manager: the steps the harness and eval-check jobs run, and the fetch command init prints. */
const MANAGER_CASES: readonly ManagerCase[] = [
  {
    name: "pnpm",
    fixture: { files: { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" } },
    steps: `${COREPACK}      - run: pnpm install --frozen-lockfile\n`,
    fetch: "pnpm install",
  },
  {
    name: "Yarn (yarn.lock): corepack, nypm's frozen flag",
    fixture: { files: { "yarn.lock": "# yarn lockfile v1\n" } },
    steps: `${COREPACK}      - run: yarn install --immutable\n`,
    fetch: "yarn install",
  },
  {
    name: "Yarn Berry (packageManager yarn@4): --immutable",
    fixture: {
      packageManager: "yarn@4.5.0",
      files: { "yarn.lock": "__metadata:\n  version: 8\n" },
    },
    steps: `${COREPACK}      - run: yarn install --immutable\n`,
    fetch: "yarn install",
  },
  {
    name: "bun",
    fixture: { files: { "bun.lock": "{}" } },
    steps:
      "      - uses: oven-sh/setup-bun@v2\n      - run: bun install --frozen-lockfile\n",
    fetch: "bun install",
  },
  {
    name: "the packageManager field wins over a disagreeing lockfile, and pnpm has none to freeze to",
    fixture: {
      packageManager: "pnpm@9.15.0",
      files: { "package-lock.json": "{}" },
    },
    steps: `${COREPACK}      - run: pnpm install\n`,
    fetch: "pnpm install",
  },
];

describe("init uses the repo's package manager", () => {
  test("npm (package-lock.json only): every job installs with `npm ci`", async () => {
    const { workflow, stdout } = await initIn({
      files: { "package-lock.json": "{}" },
    });
    // Guards: CI resolving versions the lockfile does not pin.
    expect(workflow.split("      - run: npm ci")).toHaveLength(4);
    expect(workflow).not.toMatch(/run: npm install\n|corepack/);
    expect(stdout).toContain("run `npm install` to fetch it");
  });

  test("no lockfile and no packageManager field: `npm install`, since `npm ci` would fail", async () => {
    const { workflow, stdout } = await initIn({ files: {} });
    expect(workflow).toContain(`${SETUP_NODE}      - run: npm install\n`);
    expect(stdout).toContain("run `npm install` to fetch it");
  });

  test.each(MANAGER_CASES)("$name", async ({ fixture, steps, fetch }) => {
    const { workflow, stdout } = await initIn(fixture);
    // The harness job and the eval-check job both install this way.
    expect(workflow.split(`${SETUP_NODE}${steps}`)).toHaveLength(3);
    expect(workflow).not.toContain("run: npm install\n");
    expect(stdout).toContain(`run \`${fetch}\` to fetch it`);
    expect(stdout).not.toMatch(/(?<!p)npm install/); // "pnpm install" contains "npm install"
  });
});

/** Every file under `root`, relative, with its bytes. */
function filesUnder(root: string): ReadonlyMap<string, string> {
  const entries = readdirSync(root, { recursive: true, withFileTypes: true });
  return new Map(
    entries
      .filter((e) => e.isFile())
      .map((e) => {
        const abs = join(e.parentPath, e.name);
        return [relative(root, abs), readFileSync(abs, "utf-8")] as const;
      }),
  );
}

describe("init --ci-only writes the gate and leaves the package alone (#1162)", () => {
  test("package.json and the lockfile stay byte-identical; a checkout's build pins no version", async () => {
    const dir = mkdtempSync(join(tmpdir(), "testbud-ci-only-"));
    try {
      writeFileSync(join(dir, "package.json"), '{"name":"demo"}\n');
      writeFileSync(join(dir, "package-lock.json"), '{"lockfileVersion":3}\n');
      const before = filesUnder(dir);
      const { stdout, exitCode } = await runCliInProcess(
        ["init", "--ci-only", harnessFlag],
        { cwd: dir },
      );
      expect(exitCode).toBe(0);
      const after = filesUnder(dir);
      // Guards: `npm ci` keeps passing, because neither file changed.
      expect(after.get("package.json")).toBe(before.get("package.json"));
      expect(after.get("package-lock.json")).toBe(
        before.get("package-lock.json"),
      );
      // Guards: the gate is the workflow plus the config it reads.
      const workflow = join(".github", "workflows", "testbud.yml");
      expect(after.has(workflow)).toBe(true);
      expect(after.has(".testbudrc.json")).toBe(true);
      // Guards: a version npm does not have, from a build that was never published.
      const parsed: unknown = load(after.get(workflow) ?? "");
      expect(JSON.stringify(parsed)).not.toContain('"version"');
      // Guards: the printed commit names every file the run wrote.
      const commit = stdout.split("\n").find((l) => l.includes("git add "));
      const named = commit?.split("git add ")[1]?.split(" && ")[0]?.split(" ");
      const written = [...after.keys()].filter(
        (f) => before.get(f) !== after.get(f),
      );
      expect(new Set(named)).toEqual(new Set(written));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** Each step's `run` or `uses`, for one job of a workflow. */
const LINT_STEPS = Schema.Struct({
  jobs: Schema.Struct({
    lint: Schema.Struct({
      steps: Schema.Array(
        Schema.Struct({
          run: Schema.optional(Schema.String),
          uses: Schema.optional(Schema.String),
        }),
      ),
    }),
  }),
});

test("--ci-only on a repo that declares testbud: the lint job installs the locked copy before the Action", async () => {
  const dir = mkdtempSync(join(tmpdir(), "testbud-ci-declared-"));
  try {
    const pkg = { name: "demo", devDependencies: { testbud: "^83.0.0" } };
    writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
    writeFileSync(join(dir, "package-lock.json"), "{}");
    await runCliInProcess(["init", "--ci-only", harnessFlag], { cwd: dir });
    const path = join(dir, ".github/workflows/testbud.yml");
    const { jobs } = Schema.decodeUnknownSync(LINT_STEPS)(
      load(readFileSync(path, "utf-8")),
    );
    const steps = jobs.lint.steps.map((s) => s.run ?? s.uses ?? "");
    // Guards: npx fetching testbud's dependencies fresh, past the lockfile; and
    // a dependency's install script beside a token that can write.
    expect(steps.at(-2)).toBe("npm ci --ignore-scripts");
    expect(steps.at(-1)).toMatch(/^zernie\/testbud@/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** What a workflow, or one of its jobs, may do. */
const SCOPE = Schema.Struct({
  permissions: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const WORKFLOW = Schema.Struct({
  ...SCOPE.fields,
  jobs: Schema.Record(Schema.String, SCOPE),
});

test("the generated workflow lets only the job that comments write to pull requests", async () => {
  const { workflow } = await initIn({ files: { "package-lock.json": "{}" } });
  const { jobs, permissions } = Schema.decodeUnknownSync(WORKFLOW)(
    load(workflow),
  );
  const writers = Object.entries(jobs)
    .filter(([, job]) =>
      Object.values(job.permissions ?? permissions ?? {}).includes("write"),
    )
    .map(([name]) => name);
  // Guards: a job that runs install scripts and the repo's tests holds no
  // token that can write, and the lint job can still post its comment.
  expect(Object.keys(jobs).length).toBeGreaterThan(1);
  expect(writers).toEqual(["lint"]);
});
