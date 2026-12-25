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
import {
  SURFACE_KINDS,
  type PluginLayout,
  type SurfaceKind,
} from "./core/layout.js";
import { excludeSet } from "./exclude.js";
import { makeTmpDir, cleanupTmpDir } from "./core/test-utils.js";
import { diskView } from "./host/disk-view.io.js";
import { mapView } from "./core/map-view.js";
import { foldersOf, projectHome } from "./core/layout-lists.js";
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

test("loadPlugin: a declared root adds what it holds and moves nothing", () => {
  const root = makeTmpDir("declared-empty");
  const keys = (): readonly string[] =>
    Object.keys(
      loadPlugin(diskView(root), claudeCodeLayout, undefined, [".ai"]).files,
    );
  const skill = (at: string, name: string): void => {
    mkdirSync(join(root, at, name), { recursive: true });
    writeFileSync(
      join(root, at, name, "SKILL.md"),
      `---\nname: ${name}\ndescription: d\n---\nbody\n`,
    );
  };
  try {
    writeFileSync(join(root, "CLAUDE.md"), "# demo project\n");
    skill(".claude/skills", "alpha");
    mkdirSync(join(root, ".ai", "skills"), { recursive: true });
    const own = ["CLAUDE.md", ".claude/skills/alpha/SKILL.md"];
    // Guards: an empty declared folder costing the repo the tree it had.
    assert.deepEqual(keys(), own);
    skill(".ai/skills", "check-dor");
    assert.deepEqual(keys(), [...own, ".ai/skills/check-dor/SKILL.md"]);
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

/** The first plugin folder and the first project folder of `kind`; throws without both. */
function levelsOf(
  layout: PluginLayout,
  kind: SurfaceKind,
): readonly [plugin: string, project: string] {
  const plugin = foldersOf(layout, kind, "plugin").at(0)?.dir;
  const project = projectHome(layout, kind);
  if (plugin === undefined || project === null)
    throw new Error(`${layout.name}: ${kind} has one level`);
  return [plugin, project];
}

/** The harnesses that read every kind at two levels; only there can one link the other. */
const twoLevel = ADAPTERS.filter(({ layout }) =>
  SURFACE_KINDS.every((kind) =>
    (["plugin", "project"] as const).every(
      (scope) => foldersOf(layout, kind, scope).length > 0,
    ),
  ),
);

/**
 * A surface dir LINKED to the root one (`.claude/skills` → `../skills`, the
 * common way to share one skill set) is one set of skills, not two. Read
 * twice, every skill overlapped itself and the grade fell to F (#761).
 */
test("loadPlugin: a linked surface dir is read once and is not a second level (#761)", () => {
  // Guards: the loop below is not vacuous.
  assert.ok(twoLevel.length > 0, "some adapter reads two levels");
  for (const { name, layout } of twoLevel) {
    const [plugin, project] = levelsOf(layout, "skill");
    const root = makeTmpDir(`linked-${name}`);
    try {
      writeFileSync(join(root, layout.instructionFile), "# demo\n");
      for (const skill of ["one", "two"]) {
        mkdirSync(join(root, plugin, skill), { recursive: true });
        writeFileSync(
          join(root, plugin, skill, "SKILL.md"),
          `---\nname: ${skill}\ndescription: does ${skill} things for the fixture\n---\nbody\n`,
        );
      }
      mkdirSync(join(root, project, ".."), { recursive: true });
      symlinkSync(join(root, plugin), join(root, project));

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
    /** The skills folder that holds the helper, and the one that links it. */
    readonly owner: string;
    readonly linker: string;
    /** Folder names of the two skills; the same name in both is the #814 case. */
    readonly names?: readonly [string, string];
  },
): readonly string[] {
  const { owner, linker } = at;
  const [ownerName, linkerName] = at.names ?? ["owner", "linker"];
  const root = makeTmpDir("shared-file");
  try {
    writeFileSync(join(root, layout.instructionFile), "# demo\n");
    for (const [base, skill] of [
      [owner, ownerName],
      [linker, linkerName],
    ] as const) {
      mkdirSync(join(root, base, skill, "scripts"), {
        recursive: true,
      });
      writeFileSync(
        join(root, base, skill, "SKILL.md"),
        `---\nname: ${skill}\ndescription: does ${skill} things for the fixture\n---\nbody\n`,
      );
    }
    const real = join(root, owner, ownerName, "scripts", "h.py");
    writeFileSync(real, "print(1)\n");
    symlinkSync(real, join(root, linker, linkerName, "scripts", "h.py"));
    const loaded = loadPlugin(diskView(root), layout);
    return Object.keys(loaded.files).filter((k) => k.endsWith("h.py"));
  } finally {
    cleanupTmpDir(root);
  }
}

/** Every way a two-level adapter can share a helper: link at either level, same or different folder names. */
function linkedHelperCases({ name, layout }: (typeof ADAPTERS)[number]) {
  const [plugin, project] = levelsOf(layout, "skill");
  const orders = [
    { owner: plugin, linker: project },
    { owner: project, linker: plugin },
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
  // Guards: the loop below is not vacuous.
  assert.ok(twoLevel.length > 0, "some adapter reads two levels");
  // Either level may hold the link, and the two skills may share a folder
  // name: every combination must keep both files.
  const cases = twoLevel.flatMap(linkedHelperCases);
  for (const { name, layout, owner, linker, names } of cases) {
    const helpers = linkedHelpers(layout, { owner, linker, names });
    // Guards: a retained skill is not stripped of a file it links, even when
    // the other skill has the same folder name.
    assert.equal(helpers.length, 2, `${name}: ${helpers.join(", ")}`);
  }
});

test("loadPlugin: a nested path that ends like a root skill does not hide it (#761)", () => {
  // Guards: the loop below is not vacuous.
  assert.ok(twoLevel.length > 0, "some adapter reads two levels");
  for (const { name, layout } of twoLevel) {
    const [plugin, project] = levelsOf(layout, "skill");
    const root = makeTmpDir("nested-tail");
    try {
      writeFileSync(join(root, layout.instructionFile), "# demo\n");
      const rootSkill = join(root, plugin, "foo");
      mkdirSync(rootSkill, { recursive: true });
      writeFileSync(
        join(rootSkill, "SKILL.md"),
        "---\nname: foo\ndescription: does foo things for the fixture\n---\nbody\n",
      );
      const nested = join(root, project, "group", plugin, "foo");
      mkdirSync(nested, { recursive: true });
      symlinkSync(join(rootSkill, "SKILL.md"), join(nested, "SKILL.md"));
      const loaded = loadPlugin(diskView(root), layout);
      // Guards: the root skill is loaded although a deeper path ends the same way.
      assert.ok(
        `${plugin}/foo/SKILL.md` in loaded.files,
        `${name}: ${Object.keys(loaded.files).join(", ")}`,
      );
    } finally {
      cleanupTmpDir(root);
    }
  }
});

test("loadPlugin: one file shared by two surface kinds loads as both (#761)", () => {
  // Guards: the loop below is not vacuous.
  assert.ok(twoLevel.length > 0, "some adapter reads two levels");
  for (const { name, layout } of twoLevel) {
    const [, agent] = levelsOf(layout, "agent");
    const [command] = levelsOf(layout, "command");
    const root = makeTmpDir("cross-surface");
    try {
      writeFileSync(join(root, layout.instructionFile), "# demo\n");
      mkdirSync(join(root, command), { recursive: true });
      const real = join(root, command, "review.md");
      writeFileSync(real, "---\ndescription: review the diff\n---\nbody\n");
      mkdirSync(join(root, agent), { recursive: true });
      symlinkSync(real, join(root, agent, "review.md"));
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
    const surface = projectHome(layout, "skill");
    if (surface === null) throw new Error(`${name}: no project skills folder`);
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
