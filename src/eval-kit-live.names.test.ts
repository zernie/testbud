/**
 * The name a skill has in an eval: the one its author gave it, on every
 * harness, whether the inputs list the skill or the run says it fired.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { ModelOutputParser } from "./core/eval-driver.js";
import type { HarnessLiveDriver } from "./core/live-driver.js";
import type { Extension } from "./core/run-setup.js";
import { makeTmpDir } from "./core/tmp-root.js";
import { kitInputReader } from "./eval-kit-inputs.js";
import { portOf, seen, silent } from "./eval-kit-live.test-support.js";
import {
  foundSkills,
  pluginSkillsAt,
  type SkillPlaces,
} from "./eval-kit-skills.js";
import { pluginFormats, writtenFormat } from "./plugin-format.js";
import { testProc } from "./eval.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

/** Where `adapter`'s skills are found, on this machine's disk. */
const placesOf = (
  adapter: HarnessAdapter,
  live: Pick<HarnessLiveDriver, "skillId">,
): SkillPlaces => ({
  live,
  layout: adapter.layout,
  port: {
    harness: adapter.name,
    proc: testProc(),
    defaults: {},
    machine: evalKitMachine,
  },
});

/** The skills `extensions` install, as `live` spells their fires. */
const found = (
  adapter: HarnessAdapter,
  live: Pick<HarnessLiveDriver, "skillId">,
  extensions: readonly Extension[],
) => foundSkills({ extensions }, placesOf(adapter, live));

/** A plugin named `plug` with one skill, `greet`. */
const plugin = (): string => {
  const dir = makeTmpDir("kit-plugin");
  const manifest = join(dir, writtenFormat(pluginFormats()).manifest.path);
  mkdirSync(dirname(manifest), { recursive: true });
  writeFileSync(manifest, JSON.stringify({ name: "plug" }));
  mkdirSync(join(dir, "skills", "greet"), { recursive: true });
  writeFileSync(
    join(dir, "skills", "greet", "SKILL.md"),
    "---\nname: greet\ndescription: Greets.\n---\nbody\n",
  );
  return dir;
};

sharedSuite("the name of a skill an eval's setup installs", (adapter) => {
  it("spells each skill id as the harness's live driver spells it", async () => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const live = await adapter.liveDriver();
    const extensions = [{ kind: "plugin" as const, dir: plugin() }];
    // Guards (P0): a fire spelled by the app, not the adapter, never matches one on the other harness.
    expect(found(adapter, live, extensions)).toMatchObject([
      {
        name: "greet",
        firesAs: live.skillId?.("greet", { name: "plug" }) ?? "greet",
      },
    ]);
  });

  it("asks the driver it is handed how a skill fires, and keeps the bare name without one", () => {
    const extensions = [{ kind: "plugin" as const, dir: plugin() }];
    const asked: string[] = [];
    const skillId = (skill: string): string => {
      asked.push(skill);
      return `spelled:${skill}`;
    };
    // Guards: a driver that does not say leaves the bare name.
    expect(found(adapter, { skillId }, extensions)).toMatchObject([
      { firesAs: "spelled:greet" },
    ]);
    expect(asked).toEqual(["greet"]);
    expect(found(adapter, {}, extensions)).toMatchObject([
      { firesAs: "greet" },
    ]);
  });

  it("names a skill as its author does, whatever the harness calls it", () => {
    const extensions = [{ kind: "plugin" as const, dir: plugin() }];
    const live = { skillId: (s: string) => `spelled:${s}` };
    const io = kitInputReader(evalKitMachine, {
      name: adapter.name,
      instructionFile: adapter.layout.instructionFile,
      skills: (setup) => found(adapter, live, setup.extensions ?? []),
      plugin: (dir) => pluginSkillsAt(dir, placesOf(adapter, live)),
    });
    // Guards (P0): one eval compared on two harnesses writes one skill name.
    expect(io.skills({ extensions }).map((s) => s.id)).toEqual(["greet"]);
    const [{ dir }] = extensions;
    // Guards: the plugin read on its own is the one the setup installs.
    expect(found(adapter, live, extensions)).toMatchObject(
      io.skillNames(dir).map((name) => ({ name, plugin: io.pluginName(dir) })),
    );
    expect(io.skillNames(dir)).toEqual(["greet"]);
    // Guards: a prompt can name the file this harness reads, not another's.
    expect(io.instructionFile).toBe(adapter.layout.instructionFile);
  });
});

sharedSuite("the name of a skill a live run fired", (adapter) => {
  it("names a fire as the skill's author does", async () => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const live = await adapter.liveDriver();
    const firesAs = live.skillId?.("greet", { name: "kit" }) ?? "greet";
    const parse: ModelOutputParser = (out) => ({
      ...live.evalDriver.parse(out),
      skills: {
        observable: true,
        fired: [
          { id: firesAs, outcome: { state: "succeeded" }, resultText: "" },
        ],
      },
    });
    const port = await portOf(adapter, silent, {
      live: {
        ...live,
        evalDriver: { ...live.evalDriver, runner: silent, parse },
      },
      skills: () => [
        { name: "greet", plugin: "kit", firesAs, from: "the plugin" },
      ],
    });
    const fired = await seen(port, { prompt: "p" }, (r) =>
      r.skills.observable ? r.skills.fired : [],
    );
    // Guards (P0): `run.skills.fired` holds one name for a skill on every harness.
    expect(fired).toMatchObject([{ id: "greet", plugin: "kit" }]);
  });
});
