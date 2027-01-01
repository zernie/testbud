/**
 * Re-running `testbud init` on a repo that ALREADY uses testbud (#338) — through
 * the REAL built CLI, in a scratch repo, the way the reporter ran it.
 *
 * The defect, measured on 33.3.0: re-running `init` only to pick up the new
 * skill links also created a CI workflow, wrote nine rules at `error` plus a
 * `harnesses` block into `.testbudrc.json`, scaffolded `testbud.harness.mjs` and
 * `.testbud/schema.json`, wrote specs for hand-written skills, and rewrote the
 * devDependency pin `^33.3.0` to `^33`. Every one of those had to be reverted by
 * hand.
 *
 * The contract now: on an adopted repo a bare `init` adds only what is missing
 * and is safe and local (the skill links, a missing devDependency), writes
 * nothing else, and prints what a full setup would add and the flag that does
 * it. A brand-new repo keeps the full setup.
 *
 * No network and no global install: HOME is a scratch dir and PATH holds only
 * `node`, so a Claude Code plugin step (if reached) reports "not installed".
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";

import { SHIPPED_SKILLS, STARTER_HARNESS_NAMES } from "./setup-plan.js";
import { getAdapter } from "./adapter-registry.js";
import { declaringMd } from "./testing/harness-list.test-support.js";
import { projectHome } from "./core/layout-lists.js";

const CLI = resolve(import.meta.dirname, "..", "dist", "cli.js");

const CC = "claude";

/** The Claude Code skills home, read off the layout. */
function ccSkillsHome(): string {
  const adapter = getAdapter(CC);
  const home =
    adapter === undefined ? null : projectHome(adapter.layout, "skill");
  assert.ok(home !== null);
  return home;
}

interface Scratch {
  readonly root: string;
  readonly home: string;
  readonly bin: string;
}

function withScratch(fn: (s: Scratch) => void): void {
  const s: Scratch = {
    root: mkdtempSync(join(tmpdir(), "testbud-init-rerun-")),
    home: mkdtempSync(join(tmpdir(), "testbud-init-rerun-home-")),
    bin: mkdtempSync(join(tmpdir(), "testbud-init-rerun-bin-")),
  };
  symlinkSync(process.execPath, join(s.bin, "node"));
  try {
    fn(s);
  } finally {
    [s.root, s.home, s.bin].forEach((d) => {
      rmSync(d, { recursive: true, force: true });
    });
  }
}

/** Run the built `init` with `args`, headless (no TTY, CI set). */
function init(s: Scratch, args: readonly string[] = []): string {
  return execFileSync(
    process.execPath,
    // `--no-install`: the package manager never runs here, so no network.
    [CLI, "init", `--harness=${CC}`, "--no-install", ...args],
    {
      cwd: s.root,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 120000,
      env: { ...process.env, HOME: s.home, PATH: s.bin, CI: "1" },
    },
  );
}

const ADOPTED_CONFIG = `${JSON.stringify({ harnesses: { [getAdapter(CC)?.name ?? ""]: {} }, maxRules: 200 }, null, 2)}\n`;

/**
 * The reporter's repo, reduced: testbud pinned and installed, its own
 * `.testbudrc.json`, a hand-written CLAUDE.md and a hand-written skill, no CI
 * workflow of testbud's.
 */
function adoptedRepo(
  root: string,
  devDependencies: Readonly<Record<string, string>> = { testbud: "^33.3.0" },
): void {
  mkdirSync(join(root, ".git"));
  writeFileSync(
    join(root, "package.json"),
    `${JSON.stringify({ name: "consumer", devDependencies }, null, 2)}\n`,
  );
  const pkg = join(root, "node_modules", "testbud");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "testbud" }));
  SHIPPED_SKILLS.forEach((name) => {
    mkdirSync(join(pkg, "skills", name), { recursive: true });
    writeFileSync(
      join(pkg, "skills", name, "SKILL.md"),
      `---\nname: ${name}\n---\n`,
    );
  });
  writeFileSync(join(root, ".testbudrc.json"), ADOPTED_CONFIG);
  writeFileSync(join(root, "CLAUDE.md"), "# Project\n\nHand-written.\n");
  const mine = join(root, ccSkillsHome(), "mine");
  mkdirSync(mine, { recursive: true });
  writeFileSync(
    join(mine, "SKILL.md"),
    "---\nname: mine\ndescription: Hand-written on purpose.\n---\nBody.\n",
  );
}

/** A top-level field of a repo JSON file. */
function jsonField(root: string, rel: string, key: string): unknown {
  const parsed: unknown = JSON.parse(read(root, rel));
  assert.ok(typeof parsed === "object" && parsed !== null, rel);
  return Object.entries(parsed).find(([k]) => k === key)?.[1];
}

/** The bytes of a repo file. */
function read(root: string, rel: string): string {
  return readFileSync(join(root, rel), "utf-8");
}

test("adopted repo: a bare re-run links the skills and writes nothing else", () => {
  withScratch((s) => {
    adoptedRepo(s.root);
    const pkgBefore = read(s.root, "package.json");
    const out = init(s);

    // What it SHOULD do: the skill links.
    SHIPPED_SKILLS.forEach((name) => {
      assert.ok(
        lstatSync(join(s.root, ccSkillsHome(), name)).isSymbolicLink(),
        `${name} linked\n${out}`,
      );
    });
    // Everything #338 had to revert by hand.
    assert.equal(
      existsSync(join(s.root, ".github", "workflows", "testbud.yml")),
      false,
      `no CI workflow\n${out}`,
    );
    assert.equal(read(s.root, ".testbudrc.json"), ADOPTED_CONFIG, "config");
    assert.equal(
      STARTER_HARNESS_NAMES.some((n) => existsSync(join(s.root, n))),
      false,
    );
    assert.equal(existsSync(join(s.root, ".testbud")), false, "no schema");
    assert.equal(existsSync(join(s.root, "CLAUDE.md.spec.ts")), false);
    assert.equal(
      existsSync(join(s.root, ccSkillsHome(), "mine", "SKILL.md.spec.ts")),
      false,
      "no spec for a hand-written skill",
    );
    assert.equal(read(s.root, "package.json"), pkgBefore, "pin untouched");
    // And it says what a full setup would add, and how to ask for it.
    assert.match(out, /init --full/);
    assert.match(out, /\.github\/workflows\/testbud\.yml/);
    assert.match(out, /"extends": "testbud:recommended"/);
  });
});

test("adopted repo with no testbud devDependency: the re-run adds it, at the running major", () => {
  withScratch((s) => {
    adoptedRepo(s.root, {});
    init(s);
    const dev = jsonField(s.root, "package.json", "devDependencies");
    // `latest` only for an unreleased build (version 0.0.0-…), as in this repo.
    assert.match(JSON.stringify(dev), /"testbud":"(\^\d+|latest)"/);
  });
});

test("adopted repo + --full: the full setup runs, keeping the user's own keys", () => {
  withScratch((s) => {
    adoptedRepo(s.root);
    init(s, ["--full", "--no-plugin"]);
    assert.ok(
      existsSync(join(s.root, ".github", "workflows", "testbud.yml")),
      "the full setup wires CI",
    );
    assert.equal(
      jsonField(s.root, ".testbudrc.json", "extends"),
      "testbud:recommended",
    );
    assert.equal(
      jsonField(s.root, ".testbudrc.json", "maxRules"),
      200,
      "the user's key is kept",
    );
  });
});

test("brand-new repo: a bare init is still the full setup, extending the preset", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    writeFileSync(
      join(s.root, "package.json"),
      JSON.stringify({ name: "fresh" }),
    );
    init(s, ["--no-plugin"]);
    // The generated workflow carries no version pin: the Action runs the
    // testbud package.json declares, so there is one pin, not two.
    assert.doesNotMatch(
      read(s.root, ".github/workflows/testbud.yml"),
      /^\s*version:/m,
    );
    assert.equal(
      jsonField(s.root, ".testbudrc.json", "extends"),
      "testbud:recommended",
    );
    assert.equal(
      jsonField(s.root, ".testbudrc.json", "rules"),
      undefined,
      "no per-rule lines",
    );
  });
});

test("a repo set up before the list of harnesses existed gets it from a re-run, and lint then runs", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    writeFileSync(join(s.root, "CLAUDE.md"), "# Project\n\nRun tests.\n");
    const config = join(s.root, ".testbudrc.json");
    writeFileSync(config, '{ "maxRules": 60 }\n');
    const preview = init(s, ["--no-plugin", "--dry-run"]);
    assert.match(preview, /list of your harnesses/);
    assert.equal(readFileSync(config, "utf-8"), '{ "maxRules": 60 }\n');
    init(s, ["--no-plugin"]);
    // Guards: lint naming `init` as the cure, and init saying nothing is missing.
    assert.deepEqual(jsonField(s.root, ".testbudrc.json", "harnesses"), {
      [getAdapter(CC)?.name ?? ""]: {},
    });
    assert.equal(jsonField(s.root, ".testbudrc.json", "maxRules"), 60);
    assert.deepEqual(lintSpecFindings(s), []);
  });
});

test("#1159: a repo whose .testbudrc.json holds only audit's remembered no gets the full setup, keeping the answer", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    writeFileSync(
      join(s.root, "package.json"),
      JSON.stringify({ name: "fresh" }),
    );
    writeFileSync(
      join(s.root, ".testbudrc.json"),
      `${JSON.stringify({ audit: { measure: false } }, null, 2)}\n`,
    );
    const out = init(s, ["--no-plugin"]);
    // Guards: #1159 audit's remembered no read as "already set up", so init wired no CI.
    assert.ok(
      existsSync(join(s.root, ".github", "workflows", "testbud.yml")),
      `the full setup wires CI\n${out}`,
    );
    assert.equal(
      jsonField(s.root, ".testbudrc.json", "extends"),
      "testbud:recommended",
    );
    assert.deepEqual(jsonField(s.root, ".testbudrc.json", "audit"), {
      measure: false,
    });
  });
});

test("new repo: bare init adopts every hand-written instruction file, nested ones too, so its first lint has no spec finding", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    writeFileSync(join(s.root, "CLAUDE.md"), "# Project\n\nHand-written.\n");
    mkdirSync(join(s.root, "pkg"));
    writeFileSync(join(s.root, "pkg", "CLAUDE.md"), "# Pkg\n\nNested.\n");
    const out = init(s, ["--no-plugin"]);
    assert.ok(existsSync(join(s.root, "CLAUDE.md.spec.ts")), out);
    assert.ok(existsSync(join(s.root, "pkg", "CLAUDE.md.spec.ts")), out);
    const lint = execFileSync(process.execPath, [CLI, "lint"], {
      cwd: s.root,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 120000,
      env: { ...process.env, HOME: s.home, PATH: s.bin, CI: "1" },
    });
    assert.doesNotMatch(lint, /\[require-instructions-spec\]/);
  });
});

/**
 * `lint` in the scratch repo: the files it asks a spec for. Under
 * `testbud:recommended` each one is an error, so `lint` must exit 2 exactly
 * when there is one and 0 otherwise.
 */
function lintSpecFindings(
  s: Scratch,
  args: readonly string[] = [],
): readonly string[] {
  const r = spawnSync(process.execPath, [CLI, "lint", ...args], {
    cwd: s.root,
    encoding: "utf-8",
    timeout: 120000,
    env: { ...process.env, HOME: s.home, PATH: s.bin, CI: "1" },
  });
  const found = [
    ...r.stdout.matchAll(
      /\[require-instructions-spec\] \S+ No spec file found for "([^"]+)"/g,
    ),
  ]
    .map((m) => m[1])
    .sort((a, b) => a.localeCompare(b));
  assert.equal(r.status, found.length > 0 ? 2 : 0, r.stdout + r.stderr);
  return found;
}

/** The `*.spec.ts` files under `root`, repo-relative and sorted. */
function specsUnder(root: string, dir = ""): readonly string[] {
  return readdirSync(join(root, dir), { withFileTypes: true })
    .flatMap((e) => {
      const rel = dir === "" ? e.name : `${dir}/${e.name}`;
      if (e.isDirectory()) {
        return [".git", "node_modules", ".testbud"].includes(e.name)
          ? []
          : specsUnder(root, rel);
      }
      return e.name.endsWith(".spec.ts") ? [rel] : [];
    })
    .sort((a, b) => a.localeCompare(b));
}

const POINTER = "@AGENTS.md\n";

/** The config of a scratch repo that lists its harness, plus `rest`. */
function configure(
  s: Scratch,
  rest: Readonly<Record<string, unknown>> = {},
): void {
  writeFileSync(join(s.root, ".testbudrc.json"), declaringMd(rest));
}

/** Opt the scratch repo into the spec demand as `init` does (#766: off by default). */
function optIn(s: Scratch): void {
  configure(s, { extends: "testbud:recommended" });
}

test("#765: `@AGENTS.md` redirects, root and nested, owe no spec — init adopts only their targets and the first lint is clean", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    writeFileSync(join(s.root, "CLAUDE.md"), POINTER);
    writeFileSync(join(s.root, "AGENTS.md"), "# Root\n\nRun tests.\n");
    for (const p of ["a", "b"]) {
      mkdirSync(join(s.root, "packages", p), { recursive: true });
      // Byte-identical across packages on purpose: the dedupe merged them.
      writeFileSync(join(s.root, "packages", p, "CLAUDE.md"), POINTER);
      writeFileSync(
        join(s.root, "packages", p, "AGENTS.md"),
        "# Pkg\n\nPkg tests.\n",
      );
    }
    const owed = ["AGENTS.md", "packages/a/AGENTS.md", "packages/b/AGENTS.md"];
    // Guards: lint with only the harness list asks no file for a spec (#766).
    configure(s);
    assert.deepEqual(lintSpecFindings(s), []);
    // Guards: opted in, the rule fires on exactly the real files, never a pointer.
    optIn(s);
    assert.deepEqual(lintSpecFindings(s), owed);
    // Back to the bug report's first-run state: no config written yet.
    rmSync(join(s.root, ".testbudrc.json"));
    const out = init(s, ["--no-plugin"]);
    // Guards: init adopts exactly what lint asked for — no pointer, no target missed.
    assert.deepEqual(
      specsUnder(s.root),
      owed.map((f) => `${f}.spec.ts`),
      out,
    );
    // Guards: no spec was compiled over the root pointer.
    assert.equal(readFileSync(join(s.root, "CLAUDE.md"), "utf-8"), POINTER);
    assert.deepEqual(lintSpecFindings(s), []);
  });
});

test("#765: byte-identical hand-written files in two packages are two files — init adopts both", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    writeFileSync(join(s.root, "CLAUDE.md"), "# Project\n\nHand-written.\n");
    for (const p of ["a", "b"]) {
      mkdirSync(join(s.root, "packages", p), { recursive: true });
      writeFileSync(
        join(s.root, "packages", p, "CLAUDE.md"),
        "# Pkg\n\nSame text.\n",
      );
    }
    const out = init(s, ["--no-plugin"]);
    assert.deepEqual(
      specsUnder(s.root),
      [
        "CLAUDE.md.spec.ts",
        "packages/a/CLAUDE.md.spec.ts",
        "packages/b/CLAUDE.md.spec.ts",
      ],
      out,
    );
    assert.deepEqual(lintSpecFindings(s), []);
  });
});

test("#765: a pointer at a skill is not a redirect — a skill owes no instructions spec, so the pointer keeps the demand", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    mkdirSync(join(s.root, "skills", "foo"), { recursive: true });
    writeFileSync(join(s.root, "CLAUDE.md"), "@skills/foo/SKILL.md\n");
    writeFileSync(
      join(s.root, "skills", "foo", "SKILL.md"),
      "---\nname: foo\ndescription: Use when foo.\n---\n\nNever force-push.\n",
    );
    optIn(s);
    // Guards: lint walks the skill, yet nothing carries the obligation there.
    assert.deepEqual(lintSpecFindings(s), ["CLAUDE.md"]);
  });
});

test("#765: `lint <file>` judges a pointer by the whole repo, as plain `lint` does", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    writeFileSync(join(s.root, "CLAUDE.md"), POINTER);
    writeFileSync(join(s.root, "AGENTS.md"), "# Root\n\nRun tests.\n");
    optIn(s);
    // Guards: a pre-commit call naming only the pointer gets the same verdict.
    assert.deepEqual(lintSpecFindings(s, ["CLAUDE.md"]), []);
    assert.deepEqual(lintSpecFindings(s), ["AGENTS.md"]);
  });
});

/** Run the built CLI in the scratch repo, as a user would, with no `--harness=`. */
function run(s: Scratch, args: readonly string[]): string {
  return execFileSync(process.execPath, [CLI, ...args], {
    cwd: s.root,
    encoding: "utf-8",
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 120000,
    env: { ...process.env, HOME: s.home, PATH: s.bin, CI: "1" },
  });
}

test("#907: a byte-identical AGENTS.md copy — lint agrees with init before and after the first compile", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    const text = "# Project\n\nRun tests with npm test.\n";
    writeFileSync(join(s.root, "CLAUDE.md"), text);
    writeFileSync(join(s.root, "AGENTS.md"), text);
    const out = run(s, ["init", "--no-install", "--no-plugin"]);
    // Guards: init specs the copy once, as its mirror note says.
    assert.deepEqual(specsUnder(s.root), ["CLAUDE.md.spec.ts"], out);
    // Guards: the CI workflow init writes is green on its first push.
    assert.deepEqual(lintSpecFindings(s), []);
    run(s, ["compile"]);
    // Guards: compile keeps the copy byte-identical, so it still owes no spec.
    assert.equal(read(s.root, "AGENTS.md"), read(s.root, "CLAUDE.md"));
    assert.deepEqual(lintSpecFindings(s), []);
  });
});

test("#907: a hand-written CLAUDE.md in a fixture folder — init skips it and lint does not ask it for a spec", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    writeFileSync(join(s.root, "CLAUDE.md"), "# Root\n\nRun tests.\n");
    mkdirSync(join(s.root, "examples", "web"), { recursive: true });
    writeFileSync(
      join(s.root, "examples", "web", "CLAUDE.md"),
      "# Web\n\nUse pnpm.\n",
    );
    init(s, ["--no-plugin"]);
    // Guards: one walk — the file init does not adopt is not demanded by lint.
    assert.deepEqual(specsUnder(s.root), ["CLAUDE.md.spec.ts"]);
    assert.deepEqual(lintSpecFindings(s), []);
  });
});

test("#907: a redirect cannot hand its spec duty to a file in a fixture folder", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    writeFileSync(join(s.root, "CLAUDE.md"), "@examples/AGENTS.md\n");
    mkdirSync(join(s.root, "examples"), { recursive: true });
    writeFileSync(join(s.root, "examples", "AGENTS.md"), "# Ex\n\nDemo.\n");
    optIn(s);
    // Guards: the duty stays on CLAUDE.md, since the target owes none.
    assert.deepEqual(lintSpecFindings(s), ["CLAUDE.md"]);
  });
});

test("#907: an explicit --harness= is kept as typed even when AGENTS.md is a copy", () => {
  withScratch((s) => {
    mkdirSync(join(s.root, ".git"));
    const text = "# Project\n\nRun tests.\n";
    writeFileSync(join(s.root, "CLAUDE.md"), text);
    writeFileSync(join(s.root, "AGENTS.md"), text);
    init(s, ["--no-plugin"]);
    // Guards: the copy adds a harness only when the repo's files chose them.
    const declared = jsonField(s.root, ".testbudrc.json", "harnesses");
    assert.ok(typeof declared === "object" && declared !== null);
    assert.deepEqual(Object.keys(declared), [getAdapter(CC)?.name]);
  });
});
