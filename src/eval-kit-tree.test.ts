/**
 * The hooks a laid project registers, read off each kit machine the same way.
 */
import { expect, it } from "vitest";
import { join } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";
import type { KitRunMachine } from "./core/eval-kit/machine.js";
import { settingsFiles } from "./core/layout-lists.js";
import { memoryMachine } from "./eval-kit-tree.js";
import { hookDiskOf } from "./core/file-view.js";
import { projectHooks } from "./hook-inventory.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

const HOOKED = {
  hooks: {
    PreToolUse: [
      { matcher: "Bash", hooks: [{ type: "command", command: "jq ." }] },
    ],
  },
};

/** The adapter's settings registering one PreToolUse line, `jq .`. */
const hookedProject = (adapter: HarnessAdapter) => ({
  ...Object.fromEntries(
    settingsFiles(adapter.layout)
      .slice(0, 1)
      .map((file) => [file.path, file.codec.render(HOOKED)]),
  ),
  "notes/a.md": "# not a hook\n",
});

/** What `projectHooks` reads off `machine` once `files` are laid in its tree. */
function declaredOn(
  machine: KitRunMachine,
  adapter: HarnessAdapter,
  files: Readonly<Record<string, string>>,
) {
  const dir = machine.tree();
  Object.entries(files).forEach(([rel, text]) => {
    machine.makeDir(join(dir, rel, ".."));
    machine.writeFile(join(dir, rel), text);
  });
  return projectHooks(machine.view(dir), adapter.layout).declared;
}

sharedSuite(
  "the hooks a laid project registers, on every kit machine",
  (adapter) => {
    const machines = { memory: memoryMachine, disk: () => evalKitMachine };
    for (const [name, machine] of Object.entries(machines)) {
      it(`reads the registered hook off the ${name} machine, and none off an empty project`, () => {
        // Guards: a kit run is checked against the hooks its own project registers.
        expect(declaredOn(machine(), adapter, hookedProject(adapter))).toEqual([
          { event: "PreToolUse", source: "jq ." },
        ]);
        // Guards: a project with no hook registers none, so its runs are never lost as unknown.
        expect(declaredOn(machine(), adapter, { "a.txt": "x" })).toEqual([]);
      });
    }
  },
);

/** What the hook scan's reads see of one laid tree on `machine`. */
function hookViewOn(machine: KitRunMachine) {
  const dir = machine.tree();
  const lay = { "a/b/c.txt": "x", "a/d.txt": "y" };
  Object.entries(lay).forEach(([rel, text]) => {
    machine.makeDir(join(dir, rel, ".."));
    machine.writeFile(join(dir, rel), text);
  });
  const reads = hookDiskOf(machine.view(dir));
  return {
    dirExists: reads.exists(join(dir, "a")),
    missingExists: reads.exists(join(dir, "z")),
    listed: [...reads.list(join(dir, "a"))].sort((x, y) => x.localeCompare(y)),
    text: reads.read(join(dir, "a", "d.txt")),
    missingText: reads.read(join(dir, "z.txt")),
  };
}

it("the memory machine's hook reads see a laid tree as the disk machine's do", () => {
  // Guards: a hook scan on the memory machine finds the directories and names a disk scan finds.
  expect(hookViewOn(memoryMachine())).toEqual(hookViewOn(evalKitMachine));
  expect(hookViewOn(memoryMachine())).toMatchObject({
    dirExists: true,
    missingExists: false,
    listed: ["b", "d.txt"],
  });
});
