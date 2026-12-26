/**
 * What a repository's setups are: the project itself, and each other folder
 * something says an agent uses. One real folder is one setup, however many
 * things name it.
 */
import { groupBy, isDeepEqual, map, pipe, unique, uniqueWith } from "remeda";

import { frameAt, type RepoPath } from "./core/frame.js";
import type { NonEmpty } from "./core/harness-evidence.js";

/** Why a folder is a setup. */
export type SetupOrigin =
  /** A marketplace file of the repository publishes it as a plugin. */
  | { readonly kind: "listed"; readonly by: string }
  /** The repository's committed settings switch it on as the plugin `id`. */
  | { readonly kind: "enabled"; readonly by: string; readonly id: string }
  /** It is a folder with agent files of its own. */
  | { readonly kind: "nested" };

/** A setup beside the project's own. */
export interface OtherSetup {
  readonly dir: RepoPath;
  readonly origins: NonEmpty<SetupOrigin>;
  readonly harnesses: NonEmpty<string>;
}

/** Why a plugin the repository names is not one of its folders. */
export type UnresolvedReason =
  /** It comes from another repository, a package or a URL. */
  | "remote-source"
  /** Its path leads out of the repository. */
  | "outside-repository"
  /** Nothing in the repository says where its marketplace is. */
  | "unknown-marketplace"
  /** Its marketplace was read and does not list it. */
  | "no-such-plugin"
  /** There is no folder at its path. */
  | "folder-missing";

/** A plugin the repository names and testbud cannot read here. */
export interface UnresolvedPlugin {
  readonly id: string;
  /** The file that names it. */
  readonly by: string;
  readonly why: UnresolvedReason;
}

/** Every setup of one repository. */
export interface RepoSetups {
  /** The project itself; `listed` when a marketplace publishes its root. */
  readonly project: {
    readonly dir: RepoPath;
    readonly origins: readonly SetupOrigin[];
  };
  readonly others: readonly OtherSetup[];
  readonly unresolved: readonly UnresolvedPlugin[];
}

/** One thing that makes a folder a setup. */
export interface Mention {
  /** The folder, by the path that names it and by its real one. */
  readonly abs: string;
  readonly real: string;
  readonly origin: SetupOrigin;
  readonly harness: string;
}

export const originsOf = <T extends readonly Mention[]>(mentions: T) =>
  uniqueWith(
    map(mentions, (m) => m.origin),
    isDeepEqual,
  );

/** One setup per real folder, by the first path that names it. */
export const setupsOf = (
  root: string,
  mentions: readonly Mention[],
): readonly OtherSetup[] =>
  pipe(
    groupBy(mentions, (m) => m.real),
    (byFolder) => Object.values(byFolder),
    map((all) => ({
      dir: frameAt(root).repo(all[0].abs),
      origins: originsOf(all),
      harnesses: unique(map(all, (m) => m.harness)),
    })),
  );
