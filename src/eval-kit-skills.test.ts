/**
 * The skills a run loads, found on this machine's disk for each harness
 * (`./eval-kit-skills.ts`) and read through the inputs an eval's `cases` and
 * `task` get: the plan checks a scorer's skill against this list, so a skill
 * missing here is refused though the run has it, and one listed for nothing
 * is a check that can never match.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { SkillsSetup } from "./core/eval-kit/samples.js";
import { skillsHome } from "./core/layout.js";
import { servedLedger } from "./core/served-model.js";
import { makeTmpDir } from "./core/tmp-root.js";
import { kitRun } from "./eval-kit-adapter.js";
import { testProc } from "./eval.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

const skillText = (name: string): string =>
  `---\nname: ${name}\ndescription: Does ${name}.\n---\nbody\n`;

/** `dir` holding one `SKILL.md` folder per name. */
function skillsIn(dir: string, ...names: readonly string[]): string {
  names.forEach((name) => {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, "SKILL.md"), skillText(name));
  });
  return dir;
}

/** A plugin dir named `name` that carries `skills`. */
function pluginNamed(
  adapter: HarnessAdapter,
  name: string,
  ...skills: readonly string[]
): string {
  const dir = makeTmpDir("kit-skills");
  const manifest = join(dir, adapter.layout.manifestPath);
  mkdirSync(join(manifest, ".."), { recursive: true });
  writeFileSync(manifest, JSON.stringify({ name }));
  skillsIn(join(dir, "skills"), ...skills);
  return dir;
}

/** The ids of the skills `setup` loads on `adapter`'s harness. */
async function idsOn(
  adapter: HarnessAdapter,
  setup: SkillsSetup,
): Promise<readonly string[]> {
  const def = {
    cases: () => [{}],
    trials: 1,
    task: () => ({ prompt: "p" }),
    score: () => 1,
    report: () => ({}),
  };
  const { io } = await kitRun(adapter, def, {
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    served: servedLedger(),
  });
  return io.skills(setup).map((s) => s.id);
}

const plugin = (dir: string) => ({ kind: "plugin", dir }) as const;
const loose = (dir: string) => ({ kind: "skills", dir }) as const;

sharedSuite("the skills a setup loads", (adapter) => {
  /** The folder this harness finds a project's own skills in. */
  const home = skillsHome(adapter.layout) ?? "none";

  it("are its extensions' and its project's own, each by its author's name", async () => {
    const work = makeTmpDir("kit-work");
    skillsIn(join(work, home), "own");
    const setup = {
      extensions: [
        plugin(pluginNamed(adapter, "kit", "tdd")),
        loose(skillsIn(makeTmpDir("kit-loose"), "wave")),
      ],
      project: { dir: work },
    };
    // Guards (P1): a check of the project's own skill is not refused as one no run loads.
    expect(await idsOn(adapter, setup)).toEqual(["own", "tdd", "wave"]);
  });

  it("are read from a made-up project's files and from an overlay", async () => {
    const files = { [`${home}/own/SKILL.md`]: skillText("own") };
    expect(await idsOn(adapter, { project: { files } })).toEqual(["own"]);
    const dir = makeTmpDir("kit-work");
    expect(await idsOn(adapter, { project: { dir, overlay: files } })).toEqual([
      "own",
    ]);
  });

  it("are none where the setup installs none", async () => {
    // Guards: the author's own machine lends a run no skill.
    expect(await idsOn(adapter, {})).toEqual([]);
  });
});

sharedSuite("the skills of a setup that cannot be loaded", (adapter) => {
  it.each<[string, (dir: string) => SkillsSetup, RegExp]>([
    [
      "a dir that is not there",
      (dir) => ({ extensions: [plugin(join(dir, "nope"))] }),
      /does not exist/,
    ],
    [
      "a loose dir with no skill folder",
      (dir) => ({ extensions: [loose(dir)] }),
      /holds no skill folder/,
    ],
    [
      "an ignored path that was not built",
      (dir) => ({
        extensions: [{ ...plugin(dir), includeIgnored: ["dist"] }],
      }),
      /"dist".*build it first/,
    ],
  ])("refuse %s", async (_what, setup, why) => {
    // Guards (P0): a setup that installs nothing is never measured as a skill that did not fire.
    await expect(
      idsOn(adapter, setup(makeTmpDir("kit-empty"))),
    ).rejects.toThrow(why);
  });

  it("are told apart by plugin where two share a name, or refused where the harness cannot", async () => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const live = await adapter.liveDriver();
    const setup = {
      extensions: ["a", "b"].map((name) =>
        plugin(pluginNamed(adapter, name, "tdd")),
      ),
    };
    const distinct =
      live.skillId?.("tdd", { name: "a" }) !==
      live.skillId?.("tdd", { name: "b" });
    // Guards (P0): two skills one harness calls alike are never scored as one.
    if (distinct)
      expect(await idsOn(adapter, setup)).toEqual(["a:tdd", "b:tdd"]);
    else
      await expect(idsOn(adapter, setup)).rejects.toThrow(/"tdd" comes from/);
  });
});
