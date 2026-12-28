/**
 * The vocabulary of `PluginLayout.experimental_hookSwitches`: how an adapter
 * says which settings switch a project's hooks off. What a set of switches
 * comes to is `./hook-status.ts`.
 */

/**
 * One settings or hook file, parsed by its codec.
 *
 * @public
 */
export interface HookSwitchFile {
  /** Repo-relative. */
  readonly path: string;
  readonly settings: Readonly<Record<string, unknown>>;
}

/**
 * One switch a file sets, by what it reaches:
 *
 * - `all`: every hook the project declares. `off: false` is said too, since a
 *   file that wins may switch back on what another switched off.
 * - `file`: the hooks of the file it is written in.
 * - `hook`: the hook whose name or command is `hook`, whichever file declares it.
 *
 * `key` is the setting as the user finds it in the file, e.g. `features.hooks`.
 *
 * @public
 */
export type HookSwitch =
  | { readonly reach: "all"; readonly off: boolean; readonly key: string }
  | { readonly reach: "file"; readonly key: string }
  | { readonly reach: "hook"; readonly hook: string; readonly key: string };

/**
 * The switches one file sets; none when it says nothing about hooks. It is
 * asked about every settings and hook file of the harness, each by its path.
 * Pure; it never throws, whatever the file holds.
 *
 * @public
 */
export type HookSwitchesReader = (
  file: HookSwitchFile,
) => readonly HookSwitch[];
