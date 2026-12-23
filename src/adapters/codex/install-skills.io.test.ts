/**
 * A plugin's skills as Codex gets them for an eval: in the folder it reads,
 * each whole.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { installCodexSkills } from "./install-skills.io.js";

test("installCodexSkills materializes a plugin's skills into <cwd>/.agents/skills", () => {
  // Guards: the skills land where Codex discovers a project's skills (the
  // layout's `.agents/skills`), not the `.codex/skills` it never reads.
  const root = mkdtempSync(join(tmpdir(), "codex-install-"));
  try {
    const pluginDir = join(root, "plugin");
    for (const name of ["alpha", "beta"]) {
      mkdirSync(join(pluginDir, "skills", name), { recursive: true });
      writeFileSync(
        join(pluginDir, "skills", name, "SKILL.md"),
        `---\nname: ${name}\n---\nbody`,
      );
    }
    const cwd = join(root, "run");
    mkdirSync(cwd, { recursive: true });
    const n = installCodexSkills(pluginDir, cwd);
    assert.equal(n, 2);
    assert.ok(existsSync(join(cwd, ".agents", "skills", "alpha", "SKILL.md")));
    assert.match(
      readFileSync(join(cwd, ".agents", "skills", "beta", "SKILL.md"), "utf-8"),
      /name: beta/,
    );
    // no skills dir → 0, no throw
    assert.equal(installCodexSkills(join(root, "nope"), cwd), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("installCodexSkills brings a skill's scripts and references, not only its SKILL.md", () => {
  const root = mkdtempSync(join(tmpdir(), "codex-install-"));
  try {
    const skill = join(root, "plugin", "skills", "alpha");
    const shared = join(root, "shared.md");
    writeFileSync(shared, "shared");
    mkdirSync(join(skill, "references"), { recursive: true });
    mkdirSync(join(skill, "scripts"));
    writeFileSync(join(skill, "SKILL.md"), "---\nname: alpha\n---\nbody");
    writeFileSync(join(skill, "references", "guide.md"), "guide");
    symlinkSync(shared, join(skill, "references", "shared.md"));
    symlinkSync(skill, join(skill, "references", "loop"));
    writeFileSync(join(skill, "scripts", "x.sh"), "echo x", { mode: 0o755 });
    const cwd = join(root, "run");
    installCodexSkills(join(root, "plugin"), cwd);
    const at = (...rel: string[]) =>
      join(cwd, ".agents", "skills", "alpha", ...rel);
    // Guards (P1, #1404): a skill whose steps run its own script was measured without it.
    assert.equal(readFileSync(at("scripts", "x.sh"), "utf-8"), "echo x");
    assert.equal(statSync(at("scripts", "x.sh")).mode & 0o111, 0o111);
    assert.equal(readFileSync(at("references", "guide.md"), "utf-8"), "guide");
    // Guards: a linked file arrives as its content; a link out of the run's
    // directory leads nowhere in the sandbox.
    assert.equal(lstatSync(at("references", "shared.md")).isFile(), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
