/**
 * Tests for the skill install source (src/eval-skill-install.ts): loose skills
 * packaged into a throwaway plugin, stubbed bodies, symlinked skill dirs and a
 * merged install set. Filesystem only, no model.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import {
  writeFileSync,
  mkdirSync,
  existsSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";

import {
  packageSkillsDir,
  packageInstallSet,
  stubbedPluginDir,
  installedSkillsDir,
  pluginName,
  pluginSkills,
} from "./eval-skill-install.js";
import { jsonSettingsCodec } from "./core/settings-codec.js";
import { projectSkillFolders } from "./plugin-format.js";
import { makeTmpDir, cleanupTmpDir } from "./core/test-utils.js";
test("a plugin is read where its format says, whatever the folders are called", () => {
  const root = makeTmpDir("skills-format");
  const manifest = { path: "pack.json", codec: jsonSettingsCodec };
  const formats = [{ skills: "abilities", otherSkills: [], manifest }];
  try {
    writeFileSync(join(root, "pack.json"), '{"name":"packed"}');
    // Guards: a folder or manifest path spelled here instead of read from the layout.
    assert.equal(pluginName(root, formats), "packed");
    assert.equal(installedSkillsDir(root, formats), join(root, "abilities"));
  } finally {
    cleanupTmpDir(root);
  }
});

test("packageSkillsDir throws when the skills dir does not exist", () => {
  assert.throws(
    () => packageSkillsDir("/no/such/skills/dir"),
    /skillsDir not found/,
  );
});

test("packageSkillsDir follows a SYMLINKED skill directory (npm-linked skills)", () => {
  // 🔴 THE REGRESSION THIS PINS. `Dirent.isDirectory()` describes the ENTRY, not its
  // target: for a symlink to a directory it is FALSE. Skipping on it dropped symlinked
  // skills from the temp install SILENTLY — the run then fired nothing on any prompt
  // and reported 0% recall, which reads as a finding about the skill's description
  // rather than about the packaging. A symlinked skills tree is the ordinary shape
  // when skills ship as an npm package and are linked into `.claude/skills/`.
  const dir = makeTmpDir("symlinked-skill");
  const real = join(dir, "package", "beta");
  mkdirSync(real, { recursive: true });
  writeFileSync(
    join(real, "SKILL.md"),
    "---\nname: beta\ndescription: linked from a package\n---\n\n# Procedure\nrun it\n",
  );
  const skills = join(dir, "skills");
  mkdirSync(join(skills, "alpha"), { recursive: true });
  writeFileSync(
    join(skills, "alpha", "SKILL.md"),
    "---\nname: alpha\ndescription: a real directory\n---\n\n# Procedure\nrun it\n",
  );
  // The linked one, exactly as `npm`/a consumer would leave it: a RELATIVE link.
  symlinkSync(join("..", "package", "beta"), join(skills, "beta"));
  // A DANGLING link must not throw and must not count — statSync on it raises.
  symlinkSync(join("..", "package", "gone"), join(skills, "ghost"));

  const pkg = packageSkillsDir(skills);
  // Both skills present: the real directory AND the symlinked one.
  assert.ok(
    existsSync(join(pkg, "skills", "alpha", "SKILL.md")),
    "real dir missing",
  );
  assert.ok(
    existsSync(join(pkg, "skills", "beta", "SKILL.md")),
    "SYMLINKED skill missing — Dirent.isDirectory() answered about the link",
  );
  // The dangling link is simply not a skill, and it did not blow up the packaging.
  assert.ok(
    !existsSync(join(pkg, "skills", "ghost")),
    "dangling link was packaged",
  );
  // Content travelled, not just the name.
  assert.ok(
    readFileSync(join(pkg, "skills", "beta", "SKILL.md"), "utf-8").includes(
      "linked from a package",
    ),
  );
  rmSync(pkg, { recursive: true, force: true });
  cleanupTmpDir(dir);
});

test("stubbedPluginDir falls back to .claude/skills and tolerates a missing manifest", () => {
  const dir = makeTmpDir("stubbed-fallback");
  // No .claude-plugin/plugin.json (pluginName → undefined) and skills under
  // .claude/skills/ (skillsDirOf's fallback branch), not skills/.
  const skills = join(dir, ".claude", "skills", "foo");
  mkdirSync(skills, { recursive: true });
  writeFileSync(
    join(skills, "SKILL.md"),
    "---\nname: foo\ndescription: does foo\n---\n\n# Procedure\nrun it\n",
  );
  // A stray NON-directory entry at the skills root — packageSkillsDir skips it.
  writeFileSync(join(dir, ".claude", "skills", "README.md"), "not a skill\n");
  const pkg = stubbedPluginDir(dir);
  const md = readFileSync(join(pkg, "skills", "foo", "SKILL.md"), "utf-8");
  assert.ok(md.includes("description: does foo")); // frontmatter kept
  assert.ok(!md.includes("run it")); // body stubbed
  // pluginName returned undefined → packageSkillsDir's default name.
  const manifest = JSON.parse(
    readFileSync(join(pkg, ".claude-plugin", "plugin.json"), "utf-8"),
  ) as { name: string };
  assert.equal(manifest.name, "testbud-loose-skills");
  rmSync(pkg, { recursive: true, force: true });
  cleanupTmpDir(dir);
});

test("packageSkillsDir builds a --plugin-dir from loose .claude/skills", () => {
  const dir = makeTmpDir("pkg-skills");
  const skills = join(dir, ".claude", "skills");
  mkdirSync(join(skills, "foo", "references"), { recursive: true });
  writeFileSync(
    join(skills, "foo", "SKILL.md"),
    "---\nname: foo\ndescription: does foo\n---\nbody\n",
  );
  writeFileSync(join(skills, "foo", "references", "extra.md"), "ref\n");
  // a non-skill dir (no SKILL.md) is skipped
  mkdirSync(join(skills, "notaskill"), { recursive: true });

  const pluginDir = packageSkillsDir(skills);
  assert.ok(existsSync(join(pluginDir, ".claude-plugin", "plugin.json")));
  assert.ok(existsSync(join(pluginDir, "skills", "foo", "SKILL.md")));
  // recursive copy brings references/ along
  assert.ok(
    existsSync(join(pluginDir, "skills", "foo", "references", "extra.md")),
  );
  assert.ok(!existsSync(join(pluginDir, "skills", "notaskill")));
  const manifest = JSON.parse(
    readFileSync(join(pluginDir, ".claude-plugin", "plugin.json"), "utf-8"),
  ) as { name: string };
  assert.ok(manifest.name.length > 0);
  cleanupTmpDir(dir);
});

test("packageSkillsDir { stub } writes frontmatter-only skills (no body, no references)", () => {
  const dir = makeTmpDir("pkg-stub");
  const skills = join(dir, "skills");
  mkdirSync(join(skills, "foo", "references"), { recursive: true });
  writeFileSync(
    join(skills, "foo", "SKILL.md"),
    "---\nname: foo\ndescription: does foo\n---\n\n# Procedure\nrun the whole thing\n",
  );
  writeFileSync(join(skills, "foo", "references", "big.md"), "x".repeat(5000));

  const pkg = packageSkillsDir(skills, { stub: true, name: "testbud" });
  const md = readFileSync(join(pkg, "skills", "foo", "SKILL.md"), "utf-8");
  assert.ok(md.includes("description: does foo")); // trigger surface kept
  assert.ok(!md.includes("run the whole thing")); // body stripped
  // references/ are not copied in stub mode (the body won't run).
  assert.ok(!existsSync(join(pkg, "skills", "foo", "references")));
  // plugin name preserved so `<name>:<skill>` still matches.
  const manifest = JSON.parse(
    readFileSync(join(pkg, ".claude-plugin", "plugin.json"), "utf-8"),
  ) as { name: string };
  assert.equal(manifest.name, "testbud");
  cleanupTmpDir(dir);
});

test("packageSkillsDir throws when the dir has no <name>/SKILL.md", () => {
  const dir = makeTmpDir("pkg-empty");
  mkdirSync(join(dir, "skills"), { recursive: true });
  assert.throws(() => packageSkillsDir(join(dir, "skills")), /No .*SKILL\.md/);
  cleanupTmpDir(dir);
});

test("packageInstallSet merges under-test + competitors (under-test wins a collision)", () => {
  const base = makeTmpDir("under-test"); // loose skills dir of the skill under test
  mkdirSync(join(base, "mine"), { recursive: true });
  writeFileSync(
    join(base, "mine", "SKILL.md"),
    "---\nname: mine\ndescription: D\n---\nUNDERTEST\n",
  );
  mkdirSync(join(base, "dup"), { recursive: true }); // collides with a competitor
  writeFileSync(
    join(base, "dup", "SKILL.md"),
    "---\nname: dup\ndescription: mine\n---\nMINE\n",
  );

  const comp = makeTmpDir("competitor"); // a plugin-shaped competitor (skills/)
  const compSkills = join(comp, "skills");
  mkdirSync(join(compSkills, "rival"), { recursive: true });
  writeFileSync(
    join(compSkills, "rival", "SKILL.md"),
    "---\nname: rival\ndescription: R\n---\nRIVAL\n",
  );
  mkdirSync(join(compSkills, "dup"), { recursive: true });
  writeFileSync(
    join(compSkills, "dup", "SKILL.md"),
    "---\nname: dup\ndescription: theirs\n---\nTHEIRS\n",
  );
  // junk the merge must skip: a stray file (non-dir) and a dir with no SKILL.md
  writeFileSync(join(compSkills, "notes.txt"), "not a skill");
  mkdirSync(join(compSkills, "empty"), { recursive: true });

  const comp2 = makeTmpDir("competitor2"); // a .claude/skills-shaped competitor
  const cc = join(comp2, ".claude", "skills");
  mkdirSync(join(cc, "extra"), { recursive: true });
  writeFileSync(
    join(cc, "extra", "SKILL.md"),
    "---\nname: extra\ndescription: E\n---\nEXTRA\n",
  );

  const { dir, added } = packageInstallSet({
    underTestSrc: base,
    name: "testbud",
    installSet: [comp, comp2],
    stub: false,
  });
  // 'rival' (skills/) + 'extra' (.claude/skills/) added; 'dup' collided → not counted
  assert.equal(added, 2);
  assert.ok(existsSync(join(dir, "skills", "extra", "SKILL.md")));
  // named for the under-test plugin so `<name>:<skill>` ids still match `fired`
  const manifest = JSON.parse(
    readFileSync(join(dir, ".claude-plugin", "plugin.json"), "utf-8"),
  ) as { name: string };
  assert.equal(manifest.name, "testbud");
  assert.ok(existsSync(join(dir, "skills", "mine", "SKILL.md")));
  assert.ok(existsSync(join(dir, "skills", "rival", "SKILL.md")));
  // the under-test 'dup' won the collision (its body, not the competitor's)
  assert.match(
    readFileSync(join(dir, "skills", "dup", "SKILL.md"), "utf-8"),
    /MINE/,
  );
  rmSync(dir, { recursive: true, force: true });
  cleanupTmpDir(base);
  cleanupTmpDir(comp);
  cleanupTmpDir(comp2);
});

test("packageInstallSet throws (and cleans up) on a missing installSet source", () => {
  const ut = makeTmpDir("ut-ok");
  mkdirSync(join(ut, "mine"), { recursive: true });
  writeFileSync(
    join(ut, "mine", "SKILL.md"),
    "---\nname: mine\ndescription: D\n---\nbody\n",
  );
  assert.throws(
    () =>
      packageInstallSet({
        underTestSrc: ut,
        name: "n",
        installSet: ["/no/such/install/source"],
        stub: false,
      }),
    /installSet source not found/,
  );
  cleanupTmpDir(ut);
});

test("packageInstallSet stubs bodies and throws on an empty under-test source", () => {
  const empty = makeTmpDir("ut-empty"); // no <name>/SKILL.md
  const comp = makeTmpDir("comp2");
  mkdirSync(join(comp, "x"), { recursive: true });
  writeFileSync(
    join(comp, "x", "SKILL.md"),
    "---\nname: x\ndescription: X\n---\nbody\n",
  );
  assert.throws(
    () =>
      packageInstallSet({
        underTestSrc: empty,
        name: "n",
        installSet: [comp],
        stub: false,
      }),
    /skill-under-test/,
  );

  const ut = makeTmpDir("ut2");
  mkdirSync(join(ut, "mine"), { recursive: true });
  writeFileSync(
    join(ut, "mine", "SKILL.md"),
    "---\nname: mine\ndescription: D\n---\nSECRET BODY\n",
  );
  const { dir } = packageInstallSet({
    underTestSrc: ut,
    name: "n",
    installSet: [comp],
    stub: true,
  });
  const md = readFileSync(join(dir, "skills", "mine", "SKILL.md"), "utf-8");
  assert.ok(md.includes("description: D") && !md.includes("SECRET BODY"));
  rmSync(dir, { recursive: true, force: true });
  cleanupTmpDir(empty);
  cleanupTmpDir(comp);
  cleanupTmpDir(ut);
});

test("a project's skills are taken from every folder its harness reads", () => {
  for (const folders of projectSkillFolders()) {
    const dir = makeTmpDir("every-folder");
    folders.forEach((folder, n) => {
      mkdirSync(join(dir, folder, `s${n}`), { recursive: true });
      writeFileSync(
        join(dir, folder, `s${n}`, "SKILL.md"),
        `---\nname: s${n}\ndescription: D\n---\nbody\n`,
      );
    });
    const names = new Set(folders.map((_, n) => `s${n}`));
    // Guards: skills of the second folder left out of a count or a package.
    assert.deepEqual(new Set(pluginSkills(dir).skills), names);
    const pkg = stubbedPluginDir(dir);
    assert.deepEqual(new Set(pluginSkills(pkg).skills), names);
    rmSync(pkg, { recursive: true, force: true });
    cleanupTmpDir(dir);
  }
});
