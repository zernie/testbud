/**
 * A six-concept eval's DECLARED INPUTS, read off the machine its runs use: a
 * plugin's skills as an install reads them, and a file the eval names.
 */
import { seal } from "./core/future.js";
import { resolve } from "node:path";

import type { KitRunMachine } from "./core/eval-kit/machine.js";
import type { InputReader } from "./core/eval-kit/samples.js";
import type { HarnessLiveDriver } from "./core/live-driver.js";
import { pluginSkills } from "./eval-skill-install.js";
import { KIT_CALLER } from "./eval-kit-tree.js";

/**
 * The declared inputs, read off `machine`: a plugin's skills as an install
 * reads them, each id spelled by `live` as its harness's fires carry it.
 */
export function kitInputReader(
  machine: KitRunMachine,
  live: Pick<HarnessLiveDriver, "skillId">,
): InputReader {
  return seal<InputReader>({
    skillNames: (pluginDir) => pluginSkills(resolve(pluginDir)).skills,
    pluginName: (pluginDir) => pluginSkills(resolve(pluginDir)).namespace,
    skillIds: (pluginDir) => {
      const { namespace, skills } = pluginSkills(resolve(pluginDir));
      return skills.map(
        (skill) => live.skillId?.(skill, { name: namespace }) ?? skill,
      );
    },
    read: (path) => {
      const read = machine.readFile(resolve(path));
      if (read.state === "present") return read.text;
      const why = read.state === "absent" ? "no file" : read.why;
      throw new Error(`${KIT_CALLER}: ${JSON.stringify(path)}: ${why}`);
    },
  });
}
