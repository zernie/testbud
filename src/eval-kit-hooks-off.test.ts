/**
 * A project that turns every hook off, in an eval with `interceptTools`
 * (`./eval-kit-hooks-off.ts`): refused when the port begins, naming the file,
 * wherever the project comes from; no run starts, no model.
 */
import { afterEach, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import { settingsByPrecedence } from "./core/layout-lists.js";
import { liveOf, portOf, silent } from "./eval-kit-live.test-support.js";
import { committedRepo } from "./eval-kit-workspace.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { kitWorkspaceHost } from "./host/kit-workspace.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

const drops: (() => void)[] = [];
afterEach(() => {
  drops.splice(0).forEach((drop) => {
    drop();
  });
});

type Files = Readonly<Record<string, string>>;

/** A repository whose commit holds `files`; removed after the test. */
function repository(files: Files): string {
  const { dir, drop } = committedRepo(files);
  drops.push(drop);
  return dir;
}

/** What switches hooks on, with every switch the other way: what switches them off. */
const flipped = (on: Readonly<Record<string, unknown>>): unknown =>
  JSON.parse(JSON.stringify(on), (_key, v: unknown) =>
    typeof v === "boolean" ? !v : v,
  );

/** Every place a run's project comes from. */
const PLACES: readonly (readonly [
  string,
  (files: Files) => Partial<RunRequest>,
])[] = [
  ["project.files", (files) => ({ project: { files } })],
  ["project.dir", (files) => ({ project: { dir: repository(files) } })],
  [
    "experimental_workspace",
    (files) => ({ experimental_workspace: { dir: repository(files) } }),
  ],
];

/** Begin an eval of one request over `from`, with or without a denied tool. */
async function begin(
  adapter: HarnessAdapter,
  from: Partial<RunRequest>,
  denies = true,
): Promise<void> {
  const port = await portOf(adapter, silent, {
    settingsFiles: settingsByPrecedence(adapter.layout),
    machine: { ...evalKitMachine, workspace: kitWorkspaceHost },
  });
  const interceptTools = [{ tool: "Bash" }];
  await port.begin?.(1, [
    { prompt: "p", ...from, ...(denies ? { interceptTools } : {}) },
  ]);
}

sharedSuite("interceptTools over a project that turns hooks off", (adapter) => {
  /** The settings files, and what each holds to switch hooks on; none where no hook denies. */
  const facts = async () => {
    const how = (await liveOf(adapter)).runDefaults
      ?.experimental_interceptTools;
    const paths = settingsByPrecedence(adapter.layout).map((f) => f.path);
    return how?.kind === "settings-hook"
      ? { on: how.hooksOn, off: flipped(how.hooksOn), paths }
      : undefined;
  };

  it.each(PLACES)("refuses it from %s, naming the file", async (_, from) => {
    const f = await facts();
    if (f === undefined) return;
    for (const path of f.paths) {
      const off = from({ [path]: JSON.stringify(f.off) });
      // Guards (#1367): the deny hook would run in a setup the project never has.
      await expect(begin(adapter, off)).rejects.toThrow(
        `${path} switches every hook off`,
      );
      // Guards: nothing is refused in an eval that denies no tool.
      await expect(begin(adapter, off, false)).resolves.toBeUndefined();
    }
  });

  it("reads the files as the harness does: the first that names the setting decides", async () => {
    const f = await facts();
    const [first, last] = [f?.paths[0], f?.paths.at(-1)];
    if (f === undefined || first === undefined || last === undefined) return;
    const over = {
      project: {
        files: { [first]: JSON.stringify(f.on), [last]: JSON.stringify(f.off) },
      },
    };
    // Guards: a project whose own file turns hooks back on is not refused.
    await expect(begin(adapter, over)).resolves.toBeUndefined();
    const broken = { [first]: "{", [last]: "[]" };
    await expect(
      begin(adapter, { project: { files: broken } }),
    ).resolves.toBeUndefined();
  });
});
