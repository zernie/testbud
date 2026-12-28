/**
 * What an adapter's hook switches get wrong, as the conformance kits report
 * it. The port reads settings of repositories nobody checked, so a file that
 * says nothing must set nothing; and what an eval lays down to switch hooks on
 * must read back, through the same port, as hooks that are on.
 */
import { allHooksOff, switchesIn } from "./hook-status.js";
import type { HookFile } from "./layout-files.js";
import type { PluginLayout } from "./layout.js";
import type { RunDefaults } from "./live-driver.js";

type Json = Readonly<Record<string, unknown>>;

/** A path the hook entry stands for; a folder's is one it could hold. */
const examplePath = (entry: HookFile): string =>
  entry.kind === "file" ? entry.path : `${entry.dir}/x${entry.suffix}`;

/** Every path the port may be asked about. */
const askedPaths = ({
  settings,
  hookFiles,
}: PluginLayout): readonly string[] => [
  ...(settings?.repo ?? []).map(({ path }) => path),
  ...(hookFiles ?? []).map(examplePath),
];

/** A switch found in a file that sets nothing. */
export function hookSwitchProblems(layout: PluginLayout): readonly string[] {
  const read = layout.experimental_hookSwitches;
  if (read === undefined) return [];
  return askedPaths(layout)
    .filter((path) => read({ path, settings: {} }).length > 0)
    .map(
      (path) =>
        `layout.experimental_hookSwitches finds a switch in an empty ${path}`,
    );
}

/** What is wrong with `hooksOn`, read back through the layout's own switches. */
function hooksOnProblem(
  hooksOn: Json,
  layout: PluginLayout,
): string | undefined {
  const read = layout.experimental_hookSwitches;
  if (read === undefined)
    return "runDefaults intercepts with a settings-hook, but the layout has no experimental_hookSwitches: an eval cannot tell that a project switched its hooks off";
  const files = askedPaths(layout).map((path) => ({ path, settings: hooksOn }));
  const found = switchesIn(files, read);
  return found.some(({ set }) => set.reach === "all") &&
    allHooksOff(found) === undefined
    ? undefined
    : `runDefaults hooksOn ${JSON.stringify(hooksOn)} does not read as "every hook on" through layout.experimental_hookSwitches`;
}

/** A `hooksOn` an eval lays down that the same adapter's layout does not honour. */
export function hooksOnProblems(
  defaults: RunDefaults | undefined,
  layout: PluginLayout,
): readonly string[] {
  const how = defaults?.experimental_interceptTools;
  if (how?.kind !== "settings-hook") return [];
  const problem = hooksOnProblem(how.hooksOn, layout);
  return problem === undefined ? [] : [problem];
}
