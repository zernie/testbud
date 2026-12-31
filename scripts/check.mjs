#!/usr/bin/env node
/**
 * check.mjs — every command CI's `check` jobs run, runnable in one line locally.
 *
 * WHY THIS EXISTS, and it is not "convenience". On 2026-08-16 three PRs went to
 * `main` red. The author had run a five-command list from memory; the `check` job
 * runs thirteen. The one that failed — `tsc -p test/types/tsconfig.json` — sits in
 * a SEPARATE tsconfig excluded from the root one, so the root type-check could not
 * see it, and three `@ts-expect-error` assertions had silently stopped failing.
 *
 * The fix is not a longer list to remember. It is that CI now INVOKES this file
 * (`run: npm run check`) instead of restating the commands, so there is one list
 * and it cannot drift from itself. That is the pre-commit / just / mise pattern:
 * the task definition is the source of truth and CI calls it.
 *
 * WHAT STAYS IN ci.yml, deliberately: the two `uses: ./` steps that dogfood this
 * repo's own composite Action (`command: lint`, `command: eval-check`). They
 * exercise the ACTION WRAPPER, which has no shell equivalent — running
 * `testbud lint` here would test the CLI, which the `cli-lint` entry below
 * already does, and would prove nothing about the wrapper. They are the only
 * things in that job this file does not cover, and that is a property of what
 * they test, not an omission. One more stays there: the zizmor scan of the
 * workflows, because it needs `pipx`; its local command is beside it.
 *
 * THE STAGES ARE LOAD-BEARING, not decoration. Some of these commands WRITE the
 * files the others READ — `generate types` rewrites `.testbud/generated.d.ts`,
 * `api-extractor` rewrites `api-surface/*.api.md`, `build` rewrites `dist/`.
 * Running a writer beside a reader is a race whose outcome depends on timing, so
 * writers are serialized and only the read-only group runs in parallel.
 *
 * On failure it names the command that failed. That is the one thing the old
 * per-step CI names bought, and it is cheap to keep.
 *
 *   node scripts/check.mjs               # everything, the unit suite included
 *   node scripts/check.mjs --skip-unit   # without the unit suite (CI: the `test` job runs it)
 *   node scripts/check.mjs --skip-lint   # without ESLint (CI: the `check-lint` job runs it)
 *   node scripts/check.mjs --skip-build  # on the dist/ already there (CI: an earlier step built it)
 *   node scripts/check.mjs --list        # print the commands, run nothing
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cpus } from "node:os";

/**
 * The CI jobs this file does NOT run, and the command that does.
 *
 * 🔴 THE NAME OVERPROMISES, AND THAT COST A CYCLE (2026-09-03). This file's own
 * header says it exists so nobody runs a remembered subset — and it covers ONE
 * of the workflow's jobs. Reading `18/18 passed` as "CI would pass" is exactly
 * the mistake it was written to prevent, one level up: a green `check` says
 * nothing about `test`, which is where a UNC-denylist regression was caught
 * after a push made on this file's word alone.
 *
 * The unit suite IS folded in locally (the `unit` stage below), because a
 * printed gap was not enough: on testbud#1314 `26/26 passed` and exit 0 sat on a
 * head with 5 failing unit tests, and the gap line above the summary went unread.
 * CI's `check` job passes `--skip-unit`, since its `test` job runs the same suite;
 * so `test` stays listed here as a job CI's `check` does not cover, and the run
 * prints it only when the unit stage was skipped.
 *
 * `scripts/check-covers-ci.test.ts` asserts this list plus `check` accounts for
 * every job in every workflow, so a NEW job is a failing test rather than a silent
 * seventh thing nobody runs locally.
 */
export const CI_JOBS_NOT_COVERED = [
  {
    job: "test",
    cmd: "npm run coverage",
    unitStage: true,
    why: "vitest + the 100% coverage gate — the job a green `check` says nothing about",
  },
  {
    job: "test-shard",
    cmd: "",
    why: "the vitest shards `test` merges; `npm run coverage` above runs the same suite unsharded",
  },
  {
    job: "e2e",
    cmd: "npm run test:e2e",
    why: "the e2e vitest project (real built CLI over fixture repos)",
  },
  {
    job: "alpine",
    cmd: "npm run build && npx vitest run --project e2e src/package-install-scripts.e2e.test.ts",
    why: "platform.yml: the packaging e2e again inside node:22-alpine (musl), after the macOS jobs, whose results it checks — needs that container",
  },
  {
    job: "macos-unit",
    cmd: "",
    why: "platform.yml: merges the three macOS unit shards, every skip checked against test/platform-skips/macos-unit.json — needs a Mac",
  },
  {
    job: "macos-unit-shard",
    cmd: "",
    why: "the three macOS vitest shards `macos-unit` merges — needs a Mac",
  },
  {
    job: "codeql",
    cmd: "",
    ciOnly: true,
    why: "codeql.yml: GitHub's scanner over this repository's code; it needs GitHub's own runner setup",
  },
  {
    job: "scorecard",
    cmd: "",
    ciOnly: true,
    why: "scorecard.yml: the OpenSSF score of `main`, never of a pull request",
  },
  {
    job: "macos-probe",
    cmd: "",
    why: "macos-probe.yml: one test file on a Mac, run only by a dispatch (testbud#815) — needs a Mac",
  },
  {
    job: "macos-harness",
    cmd: "",
    why: "platform.yml: the harness tier on macOS, every skip checked against test/platform-skips/macos-harness.json — needs a Mac",
  },
  {
    job: "macos-quickstart",
    cmd: "",
    why: "platform.yml: the README Quick start walk on macOS, every skip checked against test/platform-skips/macos-quickstart.json — needs a Mac",
  },
  {
    job: "sandbox-scenarios",
    cmd: "npm run build && node test/e2e/sandbox-scenarios/run-scenario.ts --suite stock",
    ciOnly: true,
    why: "platform.yml: the per-PR sandbox scenarios (#1062) — run a hook that executes its input, install packages with sudo and start Docker, so only on a machine you can throw away",
  },
  {
    job: "platform-changes",
    cmd: "",
    why: "platform.yml: the path filter that decides whether `sandbox-on-change` runs; nothing to run locally",
  },
  {
    job: "sandbox-on-change",
    cmd: "npm run build && node test/e2e/sandbox-scenarios/run-scenario.ts --scenario 8",
    ciOnly: true,
    why: "platform.yml: the concurrency, air-gap and bounds sandbox rows (#1062), on a PR that changes what they test — same machine requirement as sandbox-scenarios",
  },
  {
    job: "sandbox-nightly",
    cmd: "npm run build && node test/e2e/sandbox-scenarios/run-scenario.ts --scenario 5-fedora",
    ciOnly: true,
    why: "platform.yml, nightly: the distro and AppArmor sandbox rows (#1062) — same machine requirement as sandbox-scenarios",
  },
  {
    job: "real-agent-nightly",
    cmd: "npm run test:real-agent",
    ciOnly: true,
    why: "platform.yml, nightly: every test that starts a real agent, against the newest ones — the coverage run has the same tests on the installed ones",
  },
  {
    job: "nightly-issue",
    cmd: "",
    why: "platform.yml, nightly: opens or updates the one issue about a red night — acts on GitHub, checks nothing itself",
  },
  {
    job: "harness",
    cmd: "npm run test:harness",
    why: "the deterministic harness tier — needs the claude binary",
  },
  {
    job: "real-repos",
    cmd: "npm run test:real-repos",
    why: "every charge on the whole repositories of test/real-repos against its checked answer — downloads about 800 MB the first time",
  },
  {
    job: "container",
    cmd: "npx vitest run src/host/container.io.test.ts",
    why: "the Docker-backed container runner tests — need Docker and Node 22.22+ (testcontainers 12)",
  },
  {
    job: "container-arm",
    cmd: "",
    why: "ci.yml: the container runner tests again on an ARM64 Linux runner (testbud#1196) — needs an ARM64 host with Docker",
  },
  {
    job: "site",
    cmd: "npm --prefix site run test:browser && npm --prefix site run test:e2e",
    why: "the site's browser + Playwright tests — needs a Chromium download",
  },
  {
    job: "changes",
    cmd: "",
    why: "the path-filter classifier — decides which jobs run; nothing to run locally",
  },
  // Jobs in the OTHER workflows. None is a code gate, so none has a local command; they are named
  // because the guard test reads every workflow, and an unnamed job there is indistinguishable
  // from a forgotten one.
  {
    job: "describe",
    cmd: "",
    why: "pr-describe.yml: writes the PR description — not a check on the code",
  },
  {
    job: "validate",
    cmd: "",
    why: "pr-title.yml: the Conventional-Commit title linter — reads the PR title, not the tree",
  },
  {
    job: "sync",
    cmd: "",
    why: "labels.yml: syncs .github/labels.yml to the repository's labels (a dry run on a pull request) — acts on GitHub, checks nothing in the tree",
  },
  {
    job: "release",
    cmd: "",
    why: "release.yml: semantic-release on main — publishes, checks nothing",
  },
  {
    job: "merge",
    cmd: "",
    why: "dependabot-automerge.yml: merges a bot PR after its CI run is green — acts on GitHub, checks nothing itself",
  },
  {
    job: "build-and-deploy",
    cmd: "",
    why: "pages.yml: deploys the site on main — the site job in ci.yml is its check",
  },
  {
    job: "cleanup",
    cmd: "",
    why: "delete-merged-branches.yml: manual branch housekeeping",
  },
];

/** Stage 1 — everything downstream reads `dist/`. */
const BUILD = { name: "build", cmd: "npm run build" };

/** Stage 2 — read-only. Safe to run together; none of these writes a tracked file. */
const READERS = [
  { name: "types:root", cmd: "npx tsc --noEmit" },
  { name: "types:test", cmd: "npx tsc --noEmit -p test/types/tsconfig.json" },
  // The published `.d.ts`, and every TypeScript example, on the other compilers
  // users have: the repo stays on 5.9 (typescript-eslint's peer range, #1202).
  // TODO(#1202): move the repo to TypeScript 7; then these passes cover 5.9 and 6.
  // `npx -p` keeps the pinned compilers out of package.json; move a pin
  // deliberately, with the output read (#1215).
  ...["6.0.3", "7.1.2"].map((version) => ({
    name: `types:test-ts${version}`,
    cmd: `npx --yes -p typescript@${version} tsc --noEmit -p test/types/tsconfig.json`,
  })),
  { name: "types:site", cmd: "npx tsc --noEmit -p site/tsconfig.json" },
  // Doc paths named in site/src. Here, not in the `site` job: that job skips
  // docs-only diffs (`!docs/**` in ci.yml), and a docs rename is exactly what
  // breaks a site pointer. The `check` job runs on every PR.
  { name: "docpaths:site", cmd: "npm --prefix site run check:docpaths" },
  { name: "types:lint-config", cmd: "npx tsc -p tsconfig.lint.json" },
  { name: "jest", cmd: "npx jest" },
  // The same `check.*` cases under node:test — no runner dependency at all.
  { name: "node-runner", cmd: "node --test test/runners/checks.node-test.mjs" },
  { name: "cli-lint", cmd: "node dist/cli.js lint" },
  { name: "lint", cmd: "npm run lint" },
  { name: "format", cmd: "npm run fmt:check" },
  {
    name: "docs-imports",
    cmd: "node scripts/check-doc-imports.mjs . docs README.md",
  },
  { name: "export-prefixes", cmd: "node scripts/check-export-prefixes.mjs ." },
  // The `@experimental` NAMING half of this used to live here too. It is now the
  // ESLint rule `local/experimental-name`, so it runs inside the `lint` stage
  // above rather than as its own — see the rule's header for why the move was
  // possible only after the re-export aliasing went away.
  { name: "internal-tag", cmd: "node scripts/check-internal-tag.mjs" },
  { name: "dist-types", cmd: "node scripts/check-dist-types.mjs" },
  // The budget file cannot vouch for itself: shrink-only is judged against the
  // base branch's copy (CI's `check` job fetches full history).
  { name: "budget-shrink", cmd: "node scripts/check-budget-shrink.mjs" },
  // Same for eslint-suppressions.json: ESLint fails on a stale suppression, but
  // only the base branch's copy can show one that `--suppress-all` added.
  {
    name: "suppressions-shrink",
    cmd: "node scripts/check-suppressions-shrink.mjs",
  },
  // And for the charges on real repositories that nobody has judged yet.
  {
    name: "undecided-shrink",
    cmd: "node scripts/check-undecided-shrink.ts",
  },
  // And for the facts about an agent that say no source yet.
  {
    name: "old-facts-shrink",
    cmd: "node scripts/check-old-facts-shrink.ts",
  },
  // And for the test files that start a real agent without saying so in their name.
  {
    name: "older-agent-files-shrink",
    cmd: "node scripts/check-older-agent-files-shrink.ts",
  },
  { name: "typedoc", cmd: "npx typedoc" },
  { name: "doc-links", cmd: "npm run docs:links" },
  // Vale (ai-tells) over README.md and docs/: a file's error count may only go down.
  { name: "prose", cmd: "npm run docs:prose" },
  {
    name: "corpus-guards",
    cmd: "node bench/corpus/verify.mjs && node bench/corpus/verify-headroom.mjs",
  },
  { name: "text-sources", cmd: "node scripts/check-text-sources.mjs" },
  {
    name: "rule-enforcer",
    cmd: "npm ci --prefix rule-enforcer && node rule-enforcer/gate.js",
  },
];

/** Stage 3 — these WRITE. Serialized after the readers have finished. */
const WRITERS = [
  { name: "api-surface", cmd: "node scripts/api-extractor.mjs" },
  {
    name: "generated-types",
    cmd: "node dist/cli.js generate types && npx tsc --noEmit",
  },
  {
    name: "generated-types:committed",
    cmd: "git diff --exit-code .testbud/generated.d.ts",
  },
];

/**
 * Stage 4 — the unit suite, the command `npm run coverage` runs minus its build
 * (stage 1 built). Last, because it reads what the writers wrote.
 */
const UNIT = {
  name: "unit",
  cmd: "npx vitest run --coverage --project unit --project real-agent --project integration --project runners",
};

/** `--skip-unit` drops stage 4 and says so on the last line of the run. */
const SKIP_UNIT = process.argv.includes("--skip-unit");

/** `--skip-lint` drops ESLint from stage 2 and says so on the last line too. */
const SKIP_LINT = process.argv.includes("--skip-lint");
const PARALLEL = READERS.filter((s) => !(SKIP_LINT && s.name === "lint"));

/** `--skip-build` drops stage 1, for a caller that has just built. */
const SKIP_BUILD = process.argv.includes("--skip-build");

const ALL = [
  ...(SKIP_BUILD ? [] : [BUILD]),
  ...PARALLEL,
  ...WRITERS,
  ...(SKIP_UNIT ? [] : [UNIT]),
];

/**
 * The command as printed. A `ciOnly` job's command is printed WITHOUT the
 * flag that would let it run here, and says so: the sandbox scenarios arm a
 * hook that runs "rm -rf /", and a line in this footer is what a developer or
 * an agent told to run the remaining gates pastes. Pasted off a GitHub-hosted
 * runner, the driver refuses it.
 */
function shownCmd(j) {
  return j.ciOnly
    ? `${j.cmd}   # CI only: refuses off a GitHub-hosted runner`
    : j.cmd;
}

/** The CI jobs this run leaves out, each with the command that runs it. */
function printNotCovered() {
  const runnable = CI_JOBS_NOT_COVERED.filter(
    (j) => j.cmd && !(j.unitStage && !SKIP_UNIT),
  );
  console.log(
    `\nNOT covered here — ${runnable.length} more CI job(s):\n` +
      runnable.map((j) => `  ${j.job.padEnd(8)} ${shownCmd(j)}`).join("\n"),
  );
}

if (process.argv.includes("--list")) {
  for (const s of ALL) console.log(`${s.name.padEnd(26)} ${s.cmd}`);
  printNotCovered();
  process.exit(0);
}

function run({ name, cmd }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const p = spawn(cmd, { shell: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) =>
      resolve({ name, cmd, code, out, ms: Date.now() - started }),
    );
  });
}

/** Bounded concurrency — 13 `tsc`/`jest` processes at once thrashes a laptop. */
async function pool(items, limit) {
  const results = [];
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        const r = await run(items[i]);
        results[i] = r;
        console.log(
          `${r.code === 0 ? "✓" : "✗"} ${r.name} (${(r.ms / 1000).toFixed(1)}s)`,
        );
      }
    },
  );
  await Promise.all(workers);
  return results;
}

const failures = [];
const t0 = Date.now();

if (SKIP_BUILD && !existsSync("dist/cli.js")) {
  console.error("✗ --skip-build, but dist/ is missing: npm run build");
  process.exit(1);
}
const build = SKIP_BUILD ? null : await run(BUILD);
if (build)
  console.log(
    `${build.code === 0 ? "✓" : "✗"} ${build.name} (${(build.ms / 1000).toFixed(1)}s)`,
  );
if (build && build.code !== 0) {
  // Nothing downstream can be trusted without dist/, so stop rather than emit
  // twelve derived failures that all say the same thing.
  console.error(`\n${build.out}\n✗ build failed — the rest cannot run.`);
  process.exit(1);
}

failures.push(
  ...(await pool(PARALLEL, Math.max(2, Math.min(6, cpus().length - 1)))).filter(
    (r) => r.code !== 0,
  ),
);

for (const w of SKIP_UNIT ? WRITERS : [...WRITERS, UNIT]) {
  const r = await run(w);
  console.log(
    `${r.code === 0 ? "✓" : "✗"} ${r.name} (${(r.ms / 1000).toFixed(1)}s)`,
  );
  if (r.code !== 0) failures.push(r);
}

// Say what this run did NOT cover. A green `check` is not a green CI, and the
// difference is invisible unless it is printed.
printNotCovered();

for (const f of failures) {
  console.error(
    `\n──────── ✗ ${f.name} ────────\n$ ${f.cmd}\n${f.out.trimEnd()}`,
  );
}
if (failures.length)
  console.error(`\nFAILED: ${failures.map((f) => f.name).join(", ")}`);

// The summary is the LAST line, so a skipped unit suite cannot hide above it.
console.log(
  `\n${ALL.length - failures.length}/${ALL.length} passed in ${((Date.now() - t0) / 1000).toFixed(0)}s` +
    (SKIP_UNIT ? " · unit tests NOT run (--skip-unit): npm run coverage" : "") +
    (SKIP_LINT ? " · ESLint NOT run (--skip-lint): npm run lint" : "") +
    (SKIP_BUILD ? " · dist/ NOT rebuilt (--skip-build)" : ""),
);
process.exit(failures.length ? 1 : 0);
