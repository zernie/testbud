/**
 * The always-loaded context as Codex loads it (vitest, unit tier, nothing spawned):
 * bytes, not characters; no output styles at all; and its own skill-listing
 * entry shape. The Claude Code twin is
 * `src/adapters/claude-code/always-loaded.test.ts`.
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

import { weighAlwaysLoaded } from "../../core/always-loaded.js";
import { listedIn } from "../../testing/listed-skills.test-support.js";
import { sizeIn } from "../../core/harness-unit.js";
import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { excludeSet } from "../../exclude.js";
import { measureAlwaysLoaded } from "../../scan.js";
import { scanFiles } from "../../scan-files.js";
import { codexAdapter } from "./adapter.js";
import { codexDialect } from "./dialect.js";
import { codexLayout } from "./layout.js";
import { codexSkillListing } from "./skill-listing.js";
import { diskView } from "../../host/disk-view.io.js";
import { scanOne } from "../../testing/scan-one.test-support.js";

const CX = { layout: codexLayout, dialect: codexDialect };

const INSTRUCTION_FILE = codexLayout.instructionFile;

/**
 * The instructions' committed total, sized the way the weight sizes it — the
 * chain itself is the instruction weight's own suite; here only the root file
 * exists, so its size IS the committed total.
 */
function weigh(files: Record<string, string>) {
  const root = files[INSTRUCTION_FILE];
  return weighAlwaysLoaded({
    weight: {
      unit: "bytes",
      committedTotal: root === undefined ? 0 : sizeIn(root, "bytes"),
    },
    files,
    layout: codexLayout,
    skills: listedIn(codexLayout, files),
    dialect: codexDialect,
  });
}

describe("Codex always-loaded context", () => {
  it("weighs instructions and listing in bytes; output styles are not supported", () => {
    const description = "Проверяет дифф"; // 14 chars, 27 bytes
    const f = weigh({
      "AGENTS.md": "a".repeat(100),
      ".agents/skills/review/SKILL.md": `---\nname: review\ndescription: ${description}\n---\nbody`,
    });
    const line = `- review: (file: .agents/skills/review/SKILL.md)`;
    expect(f.unit).toBe("bytes");
    expect(f.outputStyle).toEqual({ kind: "not-supported" });
    expect(f.skillListing).toEqual({
      kind: "counted",
      total: Buffer.byteLength(line, "utf8"),
      files: [
        {
          path: ".agents/skills/review/SKILL.md",
          size: Buffer.byteLength(line, "utf8"),
        },
      ],
    });
    expect(f.total).toBe(100 + Buffer.byteLength(line, "utf8"));
  });
});

/** The committed settings that make Codex send descriptions. */
const ON = { features: { omit_skill_descriptions: false } };

describe("codexSkillListing.entry", () => {
  const read = (fm: Record<string, unknown> | null) => ({
    path: ".agents/skills/x/SKILL.md",
    dirName: "x",
    frontmatter: fm,
    body: "",
  });

  it("cuts a description over 1,024 characters to 1,021 and '...'", () => {
    const line = codexSkillListing.entry(
      read({ description: "d".repeat(2000) }),
      ON,
    );
    expect(line).toBe(
      `- x: ${"d".repeat(1021)}... (file: .agents/skills/x/SKILL.md)`,
    );
    // Exactly at the cap: kept whole, no suffix.
    expect(
      codexSkillListing.entry(read({ description: "d".repeat(1024) }), ON),
    ).toBe(`- x: ${"d".repeat(1024)} (file: .agents/skills/x/SKILL.md)`);
  });

  it("counts the cap in code points, so an emoji is one character", () => {
    const line = codexSkillListing.entry(
      read({ description: "😀".repeat(1100) }),
      ON,
    );
    expect(line).toBe(
      `- x: ${"😀".repeat(1021)}... (file: .agents/skills/x/SKILL.md)`,
    );
  });

  it("collapses whitespace in the name and the description to single spaces", () => {
    expect(
      codexSkillListing.entry(
        read({ name: " my\n  skill ", description: "line one\n  line\ttwo\n" }),
        ON,
      ),
    ).toBe("- my skill: line one line two (file: .agents/skills/x/SKILL.md)");
  });
});

describe("codexSkillListing.entry: skills Codex does not list", () => {
  const read = (fm: Record<string, unknown> | null) => ({
    path: ".agents/skills/x/SKILL.md",
    dirName: "x",
    frontmatter: fm,
    body: "",
  });

  it("does not list a skill Codex fails to parse", () => {
    // No frontmatter block, a block that is not YAML, no description, a
    // description that is only whitespace, a name over 64 characters.
    expect(codexSkillListing.entry(read({}), ON)).toBeNull();
    expect(codexSkillListing.entry(read(null), ON)).toBeNull();
    expect(codexSkillListing.entry(read({ name: "x" }), ON)).toBeNull();
    expect(
      codexSkillListing.entry(read({ description: " \n\t" }), ON),
    ).toBeNull();
    expect(
      codexSkillListing.entry(
        read({ name: "n".repeat(65), description: "d" }),
        ON,
      ),
    ).toBeNull();
    expect(
      codexSkillListing.entry(
        read({ name: "n".repeat(64), description: "d" }),
        ON,
      ),
    ).toBe(`- ${"n".repeat(64)}: d (file: .agents/skills/x/SKILL.md)`);
  });

  it("falls back to the directory name when the frontmatter has none", () => {
    expect(codexSkillListing.entry(read({ description: "d" }), ON)).toBe(
      "- x: d (file: .agents/skills/x/SKILL.md)",
    );
  });
});

describe("Codex always-loaded context through scanPlugin and scanFiles", () => {
  const fixture: Record<string, string> = {
    "AGENTS.md": "# Rules\nÜbersicht\n",
    ".agents/skills/review/SKILL.md":
      "---\nname: review\ndescription: Prüft einen Diff\n---\nbody",
  };

  it("measures the same bytes on disk and in the map", () => {
    const tmp = makeTmpDir("always-loaded-codex");
    for (const [rel, body] of Object.entries(fixture)) {
      mkdirSync(dirname(join(tmp, rel)), { recursive: true });
      writeFileSync(join(tmp, rel), body);
    }
    const disk = scanOne(diskView(tmp), CX);
    const map = scanFiles(fixture, codexLayout, codexDialect);
    expect(disk.harnesses[0].alwaysLoaded).toEqual(
      map.harnesses[0].alwaysLoaded,
    );
    expect(
      measureAlwaysLoaded(diskView(tmp), codexAdapter).alwaysLoaded,
    ).toEqual(disk.harnesses[0].alwaysLoaded);
    const line = "- review: (file: .agents/skills/review/SKILL.md)";
    expect(disk.harnesses[0].alwaysLoaded).toEqual({
      unit: "bytes",
      instructions: Buffer.byteLength(fixture["AGENTS.md"] ?? "", "utf8"),
      outputStyle: { kind: "not-supported" },
      skillListing: {
        kind: "counted",
        total: Buffer.byteLength(line, "utf8"),
        files: [
          {
            path: ".agents/skills/review/SKILL.md",
            size: Buffer.byteLength(line, "utf8"),
          },
        ],
      },
      total:
        Buffer.byteLength(fixture["AGENTS.md"] ?? "", "utf8") +
        Buffer.byteLength(line, "utf8"),
      // No committed `[skills] max_context_tokens`: the thread-start budget.
      skillListingLimit: {
        kind: "limit",
        limit: 8000,
        onExceed: "omits-skills",
      },
      skillNamesOnly: "features.omit_skill_descriptions = false",
    });
    cleanupTmpDir(tmp);
  });
});

describe("Codex walks its skills folder recursively", () => {
  const skill = (name: string) =>
    `---\nname: ${name}\ndescription: d\n---\nbody`;
  // Measured on codex-cli 0.153.0: the first four are listed, the last two not.
  const fixture: Record<string, string> = {
    "AGENTS.md": "# Rules\n",
    ".agents/skills/SKILL.md": skill("top"),
    ".agents/skills/group/nested/SKILL.md": skill("nested"),
    ".agents/skills/p/SKILL.md": skill("parent"),
    ".agents/skills/a/b/c/d/e/f/SKILL.md": skill("six"),
    ".agents/skills/a/b/c/d/e/f/g/SKILL.md": skill("seven"),
    ".agents/skills/.hidden/h/SKILL.md": skill("hidden"),
  };
  // In `localeCompare` order, as the part lists them.
  const listed = [
    ".agents/skills/a/b/c/d/e/f/SKILL.md",
    ".agents/skills/group/nested/SKILL.md",
    ".agents/skills/p/SKILL.md",
    ".agents/skills/SKILL.md",
  ];

  it("counts a nested skill on disk and in the map, and skips what Codex skips", () => {
    const view = diskView(makeTmpDir("always-loaded-codex-nested"));
    for (const [rel, body] of Object.entries(fixture)) {
      mkdirSync(dirname(join(view.root, rel)), { recursive: true });
      writeFileSync(join(view.root, rel), body);
    }
    const disk = scanOne(view, CX).harnesses[0].alwaysLoaded;
    const [map] = scanFiles(fixture, codexLayout, codexDialect).harnesses;
    cleanupTmpDir(view.root);
    expect(disk).toEqual(map.alwaysLoaded);
    const part = disk?.skillListing;
    expect(
      part?.kind === "counted" ? part.files.map((f) => f.path) : [],
    ).toEqual(listed);
  });

  it("names a SKILL.md directly in the folder after the folder", () => {
    const f = weigh({
      ".agents/skills/SKILL.md": "---\ndescription: d\n---\n",
    });
    const line = "- skills: (file: .agents/skills/SKILL.md)";
    expect(f.skillListing).toEqual({
      kind: "counted",
      total: Buffer.byteLength(line, "utf8"),
      files: [
        {
          path: ".agents/skills/SKILL.md",
          size: Buffer.byteLength(line, "utf8"),
        },
      ],
    });
  });
});

describe("Codex skill folders linked in", () => {
  it("the audit's skill count and the listing agree on symlinked skill folders", () => {
    // The Claude Code twin's fixture, in Codex's layout: one walk classifier
    // for both readers, and `exclude` as the one stated reason they differ.
    const tmp = makeTmpDir("always-loaded-codex-link-count");
    const skill = (dir: string, name: string): void => {
      mkdirSync(join(tmp, dir), { recursive: true });
      writeFileSync(
        join(tmp, dir, "SKILL.md"),
        `---\nname: ${name}\ndescription: The ${name} skill\n---\n`,
      );
    };
    skill(".agents/skills/own", "own");
    skill("shared/linked", "linked");
    skill("shared/vendored", "vendored");
    symlinkSync(join(tmp, "shared/linked"), join(tmp, ".agents/skills/linked"));
    symlinkSync(
      join(tmp, "shared/vendored"),
      join(tmp, ".agents/skills/vendored"),
    );
    // A link back over the skills folder is a cycle: neither walk enters it.
    symlinkSync(
      join(tmp, ".agents/skills"),
      join(tmp, ".agents/skills/own/back"),
    );
    writeFileSync(join(tmp, "AGENTS.md"), "# Rules\n");
    const excludes = excludeSet(tmp, [".agents/skills/vendored"]);

    const audited = scanOne(diskView(tmp), CX, {
      excludes,
    }).skills.map((s) => s.name);
    const listing = measureAlwaysLoaded(diskView(tmp), codexAdapter)
      .alwaysLoaded?.skillListing;
    const listed =
      listing?.kind === "counted" ? listing.files.map((f) => f.path) : [];
    const withoutExclude = scanOne(diskView(tmp), CX).skills.map((s) => s.name);
    cleanupTmpDir(tmp);

    expect(listed).toEqual([
      ".agents/skills/linked/SKILL.md",
      ".agents/skills/own/SKILL.md",
      ".agents/skills/vendored/SKILL.md",
    ]);
    expect(audited.sort()).toEqual(["linked", "own"]);
    expect(withoutExclude.sort()).toEqual(["linked", "own", "vendored"]);
  });
});
