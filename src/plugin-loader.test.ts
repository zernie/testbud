/**
 * Tests for the COMPOSITION-ROOT loader (src/plugin-loader.ts) — the half the
 * `testbud/harness/claude-code` wrapper does not expose.
 *
 * The wrapper's own suite (`src/adapters/claude-code/plugin-loader.test.ts`)
 * covers `loadPlugin(dir)` ergonomics and the Claude Code default layout. This
 * file covers the third parameter that only the generic loader takes: the
 * `ExcludeSet`, which is how `.testbudrc.json#exclude` reaches surface discovery.
 * Model-free.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { describeNotLoaded, loadPlugin } from "./plugin-loader.js";
import { claudeCodeLayout } from "./adapters/claude-code/layout.js";
import type { PluginLayout } from "./core/layout.js";
import { excludeSet } from "./exclude.js";
import { makeTmpDir, cleanupTmpDir } from "./core/test-utils.js";
import { diskView } from "./host/disk-view.io.js";
import { mapView } from "./core/map-view.js";
import { surfaceDirs } from "./core/layout.js";
import type { FileView } from "./core/file-view.js";
import { ADAPTERS } from "./adapter-registry.js";

/**
 * `.testbudrc.json#exclude` reaches SURFACE DISCOVERY (#192), not just the
 * instruction file.
 *
 * Measured 2026-09-21 before the fix, through the real CLI: a repo carrying
 * `{"exclude": [".claude"]}` plus one skill at `.claude/skills/demo/SKILL.md`
 * printed `Skills (1): ✓ demo` and docked Safety to 90 for that skill's missing
 * `disallowed-tools:` fence — i.e. the grade was computed over a tree the user
 * had explicitly told the tool to ignore. `loadPlugin` took no `ExcludeSet` at
 * all, so the filter had nowhere to apply.
 *
 * Both directions are asserted in the SAME test on the SAME fixture, because the
 * only interesting failure is a filter that stopped filtering — and a test that
 * asserted the quiet side alone cannot tell that from a fixture that never had
 * the file.
 */
test("loadPlugin: an ExcludeSet drops an excluded surface, and keeps every other", () => {
  const root = makeTmpDir("plugin-exclude");
  try {
    writeFileSync(join(root, "CLAUDE.md"), "# demo project\n");
    mkdirSync(join(root, "skills", "mine"), { recursive: true });
    writeFileSync(
      join(root, "skills", "mine", "SKILL.md"),
      "---\nname: mine\ndescription: the project's own skill\n---\nbody\n",
    );
    // A vendored third-party tree copied INSIDE the surface dir — the shape the
    // walk-the-dot-directories discovery pass will meet, and the reason a filter
    // at the surface-dir entry point alone would not be enough.
    mkdirSync(join(root, "skills", "vendored", "theirs"), { recursive: true });
    writeFileSync(
      join(root, "skills", "vendored", "theirs", "SKILL.md"),
      "---\nname: theirs\ndescription: somebody else's skill\n---\nbody\n",
    );

    const before = loadPlugin(diskView(root), claudeCodeLayout);
    const key = join(".claude", "skills", "vendored", "theirs", "SKILL.md");
    assert.ok(
      before.files[key],
      "precondition: with no ExcludeSet the vendored skill IS read (the bug)",
    );

    const after = loadPlugin(
      diskView(root),
      claudeCodeLayout,
      excludeSet(root, ["skills/vendored"]),
    );
    assert.equal(
      after.files[key],
      undefined,
      "an excluded surface must be absent from the file map the report is computed from",
    );
    assert.ok(
      after.files[join(".claude", "skills", "mine", "SKILL.md")],
      "…and the project's OWN skill must survive — this is a filter, not a mute",
    );
    assert.ok(
      after.files["CLAUDE.md"],
      "…as must the instruction file, which nothing excluded",
    );
  } finally {
    cleanupTmpDir(root);
  }
});

/**
 * The instruction half of the same parameter: `exclude` naming the instruction
 * file drops it, which is the behaviour `TestbudConfig#exclude` has documented
 * all along ("`audit` does not read an excluded instruction file") and which
 * `loadPlugin` never implemented on its own.
 */
test("loadPlugin: an excluded instruction file is not read", () => {
  const root = makeTmpDir("plugin-exclude-instr");
  try {
    writeFileSync(join(root, "CLAUDE.md"), "# theirs\n");
    assert.ok(
      loadPlugin(diskView(root), claudeCodeLayout).files["CLAUDE.md"],
      "precondition: it is read when nothing excludes it",
    );
    assert.equal(
      loadPlugin(
        diskView(root),
        claudeCodeLayout,
        excludeSet(root, ["CLAUDE.md"]),
      ).files["CLAUDE.md"],
      undefined,
    );
  } finally {
    cleanupTmpDir(root);
  }
});

/**
 * A declared root that holds NOTHING LOADABLE must not become a scope.
 *
 * 🔴 WHY THIS TEST EXISTS, AND IT IS NOT A HYPOTHETICAL. `surfaceSource` falls
 * back to the project scope only when the scope list is EMPTY — that fallback is
 * the reason a plain repo is not read as an empty machine. An empty declared
 * root, counted as a scope, makes the list non-empty and cancels the fallback,
 * so a repo loses the `.claude/` tree it always had by adding one config line
 * that names a directory with nothing in it.
 *
 * MEASURED both ways on this exact fixture: with the probe filter the keys are
 * `["CLAUDE.md", ".claude/skills/alpha/README.md"]`; with it removed they are
 * `["CLAUDE.md"]` — the project tree silently gone.
 */
test("loadPlugin: an EMPTY declared root does not cancel the project scope", () => {
  const root = makeTmpDir("declared-empty");
  try {
    writeFileSync(join(root, "CLAUDE.md"), "# demo project\n");
    // Declared, and present on disk, but holding no loadable file.
    mkdirSync(join(root, ".ai", "skills"), { recursive: true });
    // The project tree the fallback exists to keep reading. Deliberately a
    // NON-loadable file: that is what makes `userHasLoadable` false and puts the
    // repo on the fallback path this test is about.
    mkdirSync(join(root, ".claude", "skills", "alpha"), { recursive: true });
    writeFileSync(
      join(root, ".claude", "skills", "alpha", "README.md"),
      "hi\n",
    );

    assert.deepEqual(
      Object.keys(
        loadPlugin(diskView(root), claudeCodeLayout, undefined, [".ai"]).files,
      ),
      ["CLAUDE.md", ".claude/skills/alpha/README.md"],
      "the empty declaration changed nothing",
    );
    // The positive half, on the same fixture: fill the declared root and it DOES
    // become a scope — so "no new key" above is about emptiness, not about the
    // declaration being ignored outright.
    mkdirSync(join(root, ".ai", "skills", "check-dor"), { recursive: true });
    writeFileSync(
      join(root, ".ai", "skills", "check-dor", "SKILL.md"),
      "---\nname: check-dor\ndescription: checks the definition of ready\n---\nbody\n",
    );
    assert.deepEqual(
      Object.keys(
        loadPlugin(diskView(root), claudeCodeLayout, undefined, [".ai"]).files,
      ),
      [
        "CLAUDE.md",
        ".claude/skills/alpha/README.md",
        ".ai/skills/check-dor/SKILL.md",
      ],
    );
  } finally {
    cleanupTmpDir(root);
  }
});

/**
 * The two-level warning counts the HARNESS's OWN levels, not a declared root.
 *
 * It fires only when the plugin and project scopes are both present, and every
 * sentence in it is about what a real session loads under two names. A declared
 * root is not such a level, so its files must not be added to the total — the
 * warning would then report a number about files it is not talking about.
 *
 * Both halves on one fixture: the warning still FIRES (the real ambiguity is
 * there) and the number is 2, not the 3 that includes the declared skill.
 */
test("loadPlugin: the two-level warning excludes a declared root from its count", () => {
  const root = makeTmpDir("declared-count");
  try {
    const skill = (name: string): string =>
      `---\nname: ${name}\ndescription: does ${name} things for the fixture\n---\nbody\n`;
    writeFileSync(join(root, "CLAUDE.md"), "# demo project\n");
    for (const [rel, name] of [
      ["skills/plugin-one", "plugin-one"],
      [".claude/skills/project-one", "project-one"],
      [".ai/skills/declared-one", "declared-one"],
    ] as const) {
      mkdirSync(join(root, rel), { recursive: true });
      writeFileSync(join(root, rel, "SKILL.md"), skill(name));
    }
    const warning = loadPlugin(diskView(root), claudeCodeLayout, undefined, [
      ".ai",
    ]).warnings.find((w) => w.includes("TWO discovery levels"));
    assert.ok(warning, "the real plugin/project ambiguity still warns");
    assert.match(warning, /2 file\(s\) were read from both/);
    assert.doesNotMatch(warning, /3 file\(s\)/);
  } finally {
    cleanupTmpDir(root);
  }
});

/**
 * A surface dir LINKED to the root one (`.claude/skills` → `../skills`, the
 * common way to share one skill set) is one set of skills, not two. Read
 * twice, every skill overlapped itself and the grade fell to F (#761).
 */
test("loadPlugin: a linked surface dir is read once and is not a second level (#761)", () => {
  // Only a layout with a second (user) level can link one to the other.
  const twoLevel = ADAPTERS.filter(
    (a) => a.layout.userSurfaceRoot !== undefined,
  );
  // Guards: the loop below is not vacuous.
  assert.ok(twoLevel.length > 0, "some adapter reads two levels");
  for (const { name, layout } of twoLevel) {
    const surface = surfaceDirs(layout).at(0);
    const userRoot = layout.userSurfaceRoot;
    if (surface === undefined || userRoot === undefined) continue;
    const root = makeTmpDir(`linked-${name}`);
    try {
      writeFileSync(join(root, layout.instructionFile), "# demo\n");
      for (const skill of ["one", "two"]) {
        mkdirSync(join(root, surface, skill), { recursive: true });
        writeFileSync(
          join(root, surface, skill, "SKILL.md"),
          `---\nname: ${skill}\ndescription: does ${skill} things for the fixture\n---\nbody\n`,
        );
      }
      mkdirSync(join(root, userRoot), { recursive: true });
      symlinkSync(join("..", surface), join(root, userRoot, surface));

      const loaded = loadPlugin(diskView(root), layout);
      const skillFiles = Object.keys(loaded.files).filter((k) =>
        k.endsWith("SKILL.md"),
      );
      // Guards: each skill materialized once, not once per scope.
      assert.equal(skillFiles.length, 2, `${name}: ${skillFiles.join(", ")}`);
      // Guards: a link is not a second discovery level.
      assert.ok(
        !loaded.warnings.some((w) => w.includes("TWO discovery levels")),
        `${name}: ${loaded.warnings.join(" | ")}`,
      );
    } finally {
      cleanupTmpDir(root);
    }
  }
});

/** Files named `h.py` a repo loads when the skill under `linker` links its helper from the one under `owner`. */
function linkedHelpers(
  layout: PluginLayout,
  at: {
    readonly surface: string;
    readonly owner: string;
    readonly linker: string;
    /** Folder names of the two skills; the same name in both is the #814 case. */
    readonly names?: readonly [string, string];
  },
): readonly string[] {
  const { surface, owner, linker } = at;
  const [ownerName, linkerName] = at.names ?? ["owner", "linker"];
  const root = makeTmpDir("shared-file");
  try {
    writeFileSync(join(root, layout.instructionFile), "# demo\n");
    for (const [base, skill] of [
      [owner, ownerName],
      [linker, linkerName],
    ] as const) {
      mkdirSync(join(root, base, surface, skill, "scripts"), {
        recursive: true,
      });
      writeFileSync(
        join(root, base, surface, skill, "SKILL.md"),
        `---\nname: ${skill}\ndescription: does ${skill} things for the fixture\n---\nbody\n`,
      );
    }
    const real = join(root, owner, surface, ownerName, "scripts", "h.py");
    writeFileSync(real, "print(1)\n");
    symlinkSync(
      real,
      join(root, linker, surface, linkerName, "scripts", "h.py"),
    );
    const loaded = loadPlugin(diskView(root), layout);
    return Object.keys(loaded.files).filter((k) => k.endsWith("h.py"));
  } finally {
    cleanupTmpDir(root);
  }
}

/** Every way a two-level adapter can share a helper: link at either level, same or different folder names. */
function linkedHelperCases({ name, layout }: (typeof ADAPTERS)[number]) {
  const userRoot = layout.userSurfaceRoot ?? "";
  const orders = [
    { owner: "", linker: userRoot },
    { owner: userRoot, linker: "" },
  ];
  const namePairs = [
    ["owner", "linker"],
    ["same", "same"],
  ] as const;
  return orders.flatMap((order) =>
    namePairs.map((names) => ({ name, layout, ...order, names })),
  );
}

test("loadPlugin: a skill keeps a file it links from another skill (#761)", () => {
  const twoLevel = ADAPTERS.filter(
    (a) => a.layout.userSurfaceRoot !== undefined,
  );
  // Guards: the loop below is not vacuous.
  assert.ok(twoLevel.length > 0, "some adapter reads two levels");
  // Either level may hold the link, and the two skills may share a folder
  // name: every combination must keep both files.
  const cases = twoLevel.flatMap(linkedHelperCases);
  for (const { name, layout, owner, linker, names } of cases) {
    const surface = surfaceDirs(layout).at(0) ?? "";
    const helpers = linkedHelpers(layout, { surface, owner, linker, names });
    // Guards: a retained skill is not stripped of a file it links, even when
    // the other skill has the same folder name.
    assert.equal(helpers.length, 2, `${name}: ${helpers.join(", ")}`);
  }
});

test("loadPlugin: a nested path that ends like a root skill does not hide it (#761)", () => {
  const twoLevel = ADAPTERS.filter(
    (a) => a.layout.userSurfaceRoot !== undefined,
  );
  // Guards: the loop below is not vacuous.
  assert.ok(twoLevel.length > 0, "some adapter reads two levels");
  for (const { name, layout } of twoLevel) {
    const surface = surfaceDirs(layout).at(0) ?? "";
    const userRoot = layout.userSurfaceRoot ?? "";
    const root = makeTmpDir("nested-tail");
    try {
      writeFileSync(join(root, layout.instructionFile), "# demo\n");
      const rootSkill = join(root, surface, "foo");
      mkdirSync(rootSkill, { recursive: true });
      writeFileSync(
        join(rootSkill, "SKILL.md"),
        "---\nname: foo\ndescription: does foo things for the fixture\n---\nbody\n",
      );
      const nested = join(root, userRoot, surface, "group", surface, "foo");
      mkdirSync(nested, { recursive: true });
      symlinkSync(join(rootSkill, "SKILL.md"), join(nested, "SKILL.md"));
      const loaded = loadPlugin(diskView(root), layout);
      // Guards: the root skill is loaded although a deeper path ends the same way.
      assert.ok(
        `${surface}/foo/SKILL.md` in loaded.files,
        `${name}: ${Object.keys(loaded.files).join(", ")}`,
      );
    } finally {
      cleanupTmpDir(root);
    }
  }
});

test("loadPlugin: one file shared by two surface kinds loads as both (#761)", () => {
  const twoLevel = ADAPTERS.filter(
    (a) => a.layout.userSurfaceRoot !== undefined,
  );
  // Guards: the loop below is not vacuous.
  assert.ok(twoLevel.length > 0, "some adapter reads two levels");
  for (const { name, layout } of twoLevel) {
    const { agent, command } = layout.legacySurfaces;
    const userRoot = layout.userSurfaceRoot ?? "";
    if (agent === undefined || command === undefined) continue;
    const root = makeTmpDir("cross-surface");
    try {
      writeFileSync(join(root, layout.instructionFile), "# demo\n");
      mkdirSync(join(root, command), { recursive: true });
      const real = join(root, command, "review.md");
      writeFileSync(real, "---\ndescription: review the diff\n---\nbody\n");
      mkdirSync(join(root, userRoot, agent), { recursive: true });
      symlinkSync(real, join(root, userRoot, agent, "review.md"));
      const loaded = loadPlugin(diskView(root), layout);
      const keys = Object.keys(loaded.files);
      // Guards: an agent and a command sharing a source are two surfaces, not one.
      assert.ok(
        keys.some((k) => k.endsWith(`${agent}/review.md`)) &&
          keys.some((k) => k.endsWith(`${command}/review.md`)),
        `${name}: ${keys.join(", ")}`,
      );
    } finally {
      cleanupTmpDir(root);
    }
  }
});

/**
 * An unreadable file is a not-loaded entry under EVERY registered harness, not
 * a throw (#737): the loader is shared, but each harness reaches it through its
 * own instruction file and its own surface directories.
 */
test("loadPlugin: every harness reports an unreadable instruction file and an unlistable surface, and loads the rest", () => {
  for (const { name, layout } of ADAPTERS) {
    const surface = surfaceDirs(layout).at(0);
    if (surface === undefined)
      throw new Error(`${name}: a layout with no surface dir`);
    const map = mapView(
      {
        [layout.instructionFile]: "# rules",
        [`${surface}/one/SKILL.md`]: "---\nname: one\ndescription: d\n---\n",
        "keep/kept.md": "kept",
      },
      "/repo",
    );
    const view: FileView = {
      ...map,
      read: (path) =>
        path === `/repo/${layout.instructionFile}`
          ? { kind: "unreadable", code: "EACCES" }
          : map.read(path),
      list: (dir) =>
        dir === `/repo/${surface}` ? { kind: "not-a-dir" } : map.list(dir),
    };
    const loaded = loadPlugin(view, layout);
    // Guards: both failure kinds reach `notLoaded` on every harness, by path.
    assert.deepEqual(
      loaded.notLoaded,
      [
        {
          path: `/repo/${layout.instructionFile}`,
          reason: { kind: "unreadable", code: "EACCES" },
        },
        { path: `/repo/${surface}`, reason: { kind: "not-a-dir" } },
      ],
      name,
    );
  }
});

test("describeNotLoaded: every reason names the path and reads differently", () => {
  const reasons: readonly Parameters<typeof describeNotLoaded>[0]["reason"][] =
    [
      { kind: "unreadable", code: "EACCES" },
      { kind: "not-a-file" },
      { kind: "not-a-dir" },
      { kind: "missing" },
      { kind: "manifest-path", problem: "not-dot-relative" },
      { kind: "manifest-path", problem: "escapes-plugin" },
    ];
  const lines = reasons.map((reason) =>
    describeNotLoaded({ path: "skills/a/SKILL.md", reason }),
  );
  // Guards: the warning and the refusal tell the reader WHICH file, for every reason.
  for (const line of lines) assert.ok(line.includes("skills/a/SKILL.md"), line);
  // Guards: no two reasons collapse into one wording, so the cause stays visible.
  assert.equal(new Set(lines).size, reasons.length);
});

test("describeNotLoaded throws on a reason from a later release", () => {
  // Guards: a reason this release does not know is never worded by guess.
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the arm's whole point is that the type refuses this value.
  const reason: never = { kind: "~future" } as never;
  assert.throws(
    () => describeNotLoaded({ path: "skills/a/SKILL.md", reason }),
    /upgrade testbud/,
  );
});
