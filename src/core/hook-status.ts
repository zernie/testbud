/**
 * Does a hook a repository declares run, as far as its committed files say?
 *
 * Harnesses switch hooks off at three reaches, all seen on the real programs:
 * every hook at once, one file's hooks, or one hook by name. An adapter reads
 * ONE file and names the switches in it; which file wins and which hooks a
 * switch reaches is decided here, once, for audit, lint and eval.
 *
 * No answer here is "it runs": a user's own settings, an administrator's and a
 * folder nobody trusted can all still stop a hook, and none of them is in the
 * repository.
 */
import type {
  HookSwitch,
  HookSwitchesReader,
  HookSwitchFile,
} from "./hook-switches.js";
import type { FolderScope } from "./layout-files.js";

/** The setting that switches hooks off, and the file it is in. */
export interface HookSwitchedOff {
  readonly file: string;
  readonly key: string;
}

/** A switch and the file that sets it. */
export interface FoundSwitch {
  readonly file: string;
  readonly set: HookSwitch;
}

/** What a repository says of one hook. */
export type HookSwitchState =
  | { readonly kind: "off"; readonly by: HookSwitchedOff }
  | { readonly kind: "not-switched-off" }
  | {
      readonly kind: "unknown";
      /**
       * `not-modelled`: the adapter names no switches. `installer`: a plugin's
       * hook, which the settings of whoever installs it decide.
       */
      readonly why: "not-modelled" | "installer";
    };

/** A hook as a switch may reach it. */
export interface HookIdentity {
  /** The file it is declared in. */
  readonly file: string;
  /** Whose hook it is: the project's own, or the plugin's this repository is. */
  readonly declaredBy: FolderScope;
  /** What a switch may call it: its name, its command. */
  readonly names: readonly string[];
}

/** Every switch `read` finds, the files highest precedence first. */
export const switchesIn = (
  files: readonly HookSwitchFile[],
  read: HookSwitchesReader,
): readonly FoundSwitch[] =>
  files.flatMap((file) => read(file).map((set) => ({ file: file.path, set })));

/** The switch that stops every hook: the first file that says anything decides. */
export function allHooksOff(
  found: readonly FoundSwitch[],
): HookSwitchedOff | undefined {
  const [decides] = found.flatMap(({ file, set }) =>
    set.reach === "all" ? [{ file, key: set.key, off: set.off }] : [],
  );
  return decides?.off ? { file: decides.file, key: decides.key } : undefined;
}

/** Whether a switch narrower than "every hook" stops `hook`. */
function reaches({ file, set }: FoundSwitch, hook: HookIdentity): boolean {
  switch (set.reach) {
    case "all":
      return false;
    case "file":
      return file === hook.file;
    case "hook":
      return hook.names.includes(set.hook);
  }
}

/** What stops `hook`, of every switch that may reach it. */
function stoppedBy(
  hook: HookIdentity,
  found: readonly FoundSwitch[],
): HookSwitchedOff | undefined {
  const narrow = found.find((f) => reaches(f, hook));
  return (
    allHooksOff(found) ??
    (narrow === undefined
      ? undefined
      : { file: narrow.file, key: narrow.set.key })
  );
}

/**
 * The status of `hook`, from every switch its repository sets; `found` is
 * `undefined` where the adapter names no switches. A plugin's hook is reached
 * only by the file it is in: this repository's settings are its developer's,
 * not those of whoever installs the plugin.
 */
export function hookSwitchState(
  hook: HookIdentity,
  found: readonly FoundSwitch[] | undefined,
): HookSwitchState {
  if (found === undefined) return { kind: "unknown", why: "not-modelled" };
  const ownFile = found.filter((f) => f.file === hook.file);
  const isPlugin = hook.declaredBy === "plugin";
  const by = stoppedBy(hook, isPlugin ? ownFile : found);
  if (by !== undefined) return { kind: "off", by };
  return isPlugin
    ? { kind: "unknown", why: "installer" }
    : { kind: "not-switched-off" };
}
