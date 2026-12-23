/**
 * A six-concept eval's DECLARED INPUTS, read off the machine its runs use: a
 * plugin's skills as an install reads them, the skills a whole setup loads,
 * and a file the eval names.
 */
import { seal } from "./core/future.js";
import { resolve } from "node:path";

import type { KitRunMachine } from "./core/eval-kit/machine.js";
import type { InputReader } from "./core/eval-kit/samples.js";
import {
  loadedSkills,
  type FoundSkill,
} from "./core/eval-kit/loaded-skills.js";
import type { SkillsSetup } from "./core/eval-kit/samples.js";
import type { PluginSkills } from "./eval-skill-install.js";
import { KIT_CALLER } from "./eval-kit-tree.js";

/** What the reader asks of the harness its runs use. */
export interface InputHarness {
  readonly name: string;
  readonly instructionFile: string;
  /** The skills a setup installs, or a throw where one of its dirs holds none. */
  readonly skills: (setup: SkillsSetup) => readonly FoundSkill[];
  /** What a plugin dir installs, read from the copy a run loads. */
  readonly plugin: (dir: string) => PluginSkills;
}

/** The declared inputs, read off `machine`, for runs on `harness`. */
export function kitInputReader(
  machine: Pick<KitRunMachine, "readFile">,
  harness: InputHarness,
): InputReader {
  return seal<InputReader>({
    skillNames: (pluginDir) => harness.plugin(pluginDir).skills,
    pluginName: (pluginDir) => harness.plugin(pluginDir).namespace,
    skills: (setup) => loadedSkills(harness.skills(setup), harness.name),
    instructionFile: harness.instructionFile,
    read: (path) => {
      const read = machine.readFile(resolve(path));
      if (read.state === "present") return read.text;
      const why = read.state === "absent" ? "no file" : read.why;
      throw new Error(`${KIT_CALLER}: ${JSON.stringify(path)}: ${why}`);
    },
  });
}
