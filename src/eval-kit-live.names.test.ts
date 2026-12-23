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
import type { Extension } from "./core/project.js";
import type { ExtensionKind } from "./core/setup.js";
import { makeTmpDir } from "./core/tmp-root.js";
import { kitInputReader } from "./eval-kit-inputs.js";
import { portOf, seen, silent } from "./eval-kit-live.test-support.js";
import { foundSkills } from "./eval-kit-skills.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

/** The skills `extensions` install, as `live` spells their fires. */
const found = (
  adapter: HarnessAdapter,
  live: Pick<HarnessLiveDriver, "skillId">,
  extensions: readonly Extension<ExtensionKind>[],
) =>
  foundSkills(
    { extensions },
    {
      live,
      layout: adapter.layout,
      loadedFiles: () => ({}),
      workTreeTop: () => undefined,
    },
  );

/** A plugin named `plug` with one skill, `greet`. */
const plugin = (adapter: HarnessAdapter): string => {
  const dir = makeTmpDir("kit-plugin");
  const manifest = join(dir, adapter.layout.manifestPath);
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
    const extensions = [{ kind: "plugin" as const, dir: plugin(adapter) }];
    // Guards (P0): a fire spelled by the app, not the adapter, never matches one on the other harness.
    expect(found(adapter, live, extensions)).toMatchObject([
      {
        name: "greet",
        firesAs: live.skillId?.("greet", { name: "plug" }) ?? "greet",
      },
    ]);
  });

  it("asks the driver it is handed how a skill fires, and keeps the bare name without one", () => {
    const extensions = [{ kind: "plugin" as const, dir: plugin(adapter) }];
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
    const extensions = [{ kind: "plugin" as const, dir: plugin(adapter) }];
    const io = kitInputReader(evalKitMachine, {
      name: adapter.name,
      instructionFile: adapter.layout.instructionFile,
      skills: (setup) =>
        found(
          adapter,
          { skillId: (s) => `spelled:${s}` },
          setup.extensions ?? [],
        ),
    });
    // Guards (P0): one eval compared on two harnesses writes one skill name.
    expect(io.skills({ extensions }).map((s) => s.id)).toEqual(["greet"]);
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
