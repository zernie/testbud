/**
 * The skills of a run's plugins and skill folders as Codex gets them: in the
 * folder it reads, each whole, and never over a skill that is there already.
 */
import { afterEach, beforeEach, expect, it } from "vitest";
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

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "codex-install-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Write a skill `name` saying `text` in the skills folder `rel`; the folder `rel` names. */
function skill(rel: string, name: string, text = name): void {
  mkdirSync(join(root, rel, name), { recursive: true });
  writeFileSync(join(root, rel, name, "SKILL.md"), text);
}
const plugin = (rel: string) => ({ kind: "plugin", dir: join(root, rel) });
const folder = (rel: string) => ({ kind: "skills", dir: join(root, rel) });
const cwd = (): string => join(root, "run");
const installed = (name: string): string =>
  join(cwd(), ".agents", "skills", name, "SKILL.md");

it("installs a plugin's skills and a folder's where Codex discovers a project's", () => {
  // Guards: Codex reads two folders, and a new skill goes to the documented one.
  skill("plugin/skills", "alpha");
  skill("repo/.agents/skills", "beta");
  skill("loose", "gamma");
  const sources = [plugin("plugin"), plugin("repo"), folder("loose")];
  expect(installCodexSkills(sources, cwd())).toEqual({
    kind: "installed",
    skills: ["alpha", "beta", "gamma"],
  });
  for (const name of ["alpha", "beta", "gamma"])
    expect(readFileSync(installed(name), "utf-8")).toBe(name);
  expect(installCodexSkills([], cwd())).toEqual({
    kind: "installed",
    skills: [],
  });
});

it("never overwrites the project's own skill: the name is refused, nothing is copied", () => {
  skill("run/.agents/skills", "review", "the project's own");
  skill("plugin/skills", "review", "the plugin's");
  skill("plugin/skills", "another");
  const done = installCodexSkills([plugin("plugin")], cwd());
  // Guards (P0): the plugin's skill replaced the project's, and the run measured the wrong one.
  expect(readFileSync(installed("review"), "utf-8")).toBe("the project's own");
  expect(existsSync(installed("another"))).toBe(false);
  expect(done).toMatchObject({ kind: "refused" });
  expect(done.kind === "refused" && done.why).toMatch(
    /"review" comes from both the project itself .* and .*plugin/,
  );
});

it("takes a project's skills from every folder Codex reads, a linked one once", () => {
  skill("repo/.agents/skills", "alpha");
  skill("repo/.codex/skills", "beta");
  skill("linked/.agents/skills", "gamma");
  mkdirSync(join(root, "linked", ".codex"));
  symlinkSync(
    join(root, "linked", ".agents", "skills"),
    join(root, "linked", ".codex", "skills"),
  );
  symlinkSync(
    join(root, "repo", ".agents", "skills", "alpha"),
    join(root, "repo", ".codex", "skills", "alpha"),
  );
  // Guards: half the project's skills left out of the run, or one refused as
  // its own twin, whether the folder is linked or the one skill in it.
  expect(installCodexSkills([plugin("repo"), plugin("linked")], cwd())).toEqual(
    { kind: "installed", skills: ["alpha", "beta", "gamma"] },
  );
});

it("refuses a name the project has in the folder testbud does not write to", () => {
  skill("run/.codex/skills", "review", "the project's own");
  skill("plugin/skills", "review", "the plugin's");
  // Guards: Codex would list both, and the run could follow either.
  expect(installCodexSkills([plugin("plugin")], cwd())).toMatchObject({
    kind: "refused",
  });
  expect(existsSync(installed("review"))).toBe(false);
});

it("refuses one name from two sources, naming both", () => {
  skill("one/skills", "review");
  skill("two", "review");
  const done = installCodexSkills([plugin("one"), folder("two")], cwd());
  // Guards (P0): the last one copied won, silently.
  expect(done.kind === "refused" && done.why).toMatch(
    /"review" comes from both .*one and .*two,/,
  );
  expect(existsSync(installed("review"))).toBe(false);
});

it("refuses a source Codex would load in part, or not at all", () => {
  skill("whole/skills", "alpha");
  for (const part of ["hooks", "agents", "commands"])
    mkdirSync(join(root, "whole", part));
  writeFileSync(join(root, "whole", ".mcp.json"), "{}");
  mkdirSync(join(root, "empty"));
  const why = (source: Parameters<typeof installCodexSkills>[0][number]) => {
    const done = installCodexSkills([source], cwd());
    return done.kind === "refused" ? done.why : "installed";
  };
  // Guards: a plugin with hooks ran on Codex as if whole, the hooks silently gone.
  expect(why(plugin("whole"))).toMatch(
    /holds hooks, agents, commands, \.mcp\.json, which a Codex run/,
  );
  // Guards: a source that installs nothing would measure a run without it.
  for (const source of [plugin("empty"), folder("empty"), folder("nope")])
    expect(why(source)).toMatch(/holds no skill Codex can load/);
  expect(existsSync(cwd())).toBe(false);
});

it("brings a skill's scripts and references, not only its SKILL.md", () => {
  skill("plugin/skills", "alpha");
  const from = join(root, "plugin", "skills", "alpha");
  const shared = join(root, "shared.md");
  writeFileSync(shared, "shared");
  mkdirSync(join(from, "references"));
  mkdirSync(join(from, "scripts"));
  writeFileSync(join(from, "references", "guide.md"), "guide");
  symlinkSync(shared, join(from, "references", "shared.md"));
  symlinkSync(from, join(from, "references", "loop"));
  writeFileSync(join(from, "scripts", "x.sh"), "echo x", { mode: 0o755 });
  installCodexSkills([plugin("plugin")], cwd());
  const at = (...rel: string[]) =>
    join(cwd(), ".agents", "skills", "alpha", ...rel);
  // Guards (P1, #1404): a skill whose steps run its own script was measured without it.
  expect(readFileSync(at("scripts", "x.sh"), "utf-8")).toBe("echo x");
  expect(statSync(at("scripts", "x.sh")).mode & 0o111).toBe(0o111);
  expect(readFileSync(at("references", "guide.md"), "utf-8")).toBe("guide");
  // Guards: a linked file arrives as its content; a link out of the run's
  // directory leads nowhere in the sandbox.
  expect(lstatSync(at("references", "shared.md")).isFile()).toBe(true);
});
