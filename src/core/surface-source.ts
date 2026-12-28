/**
 * How a harness finds and reads its skills, agents and commands when they are
 * not one markdown file per folder entry: `PluginLayout.experimental_sources`.
 *
 * One port shape serves the three kinds: finding is the same question for each
 * (which entries, and which of them load), and only the record differs. Core
 * reads the disk; an adapter names entries and turns text into records.
 */
import type { AgentRole } from "./dialect.js";
import type { PluginLayout } from "./layout.js";

/**
 * What an adapter may read while it looks for surfaces: names and text under
 * the scanned folder, by repo-relative path. An excluded or unreadable path is
 * absent, so an adapter cannot reach past what testbud reads.
 *
 * @beta
 */
export interface SurfaceRepo {
  /** The files under `dir` at any depth, sorted; `[]` when it is no folder. */
  readonly files: (dir: string) => readonly string[];
  /** A file's text, or `null` when there is none to read. */
  readonly read: (path: string) => string | null;
}

/**
 * One place a skill, agent or command is written.
 *
 * @beta
 */
export interface SurfaceEntry {
  /** The file it is in, repo-relative. */
  readonly path: string;
  /** Which one of the file, when one file holds several. */
  readonly id?: string;
}

/**
 * An entry, and what the harness does with it. A minor release may add a kind:
 * pass one you do not know through, as `listed` holds it.
 *
 * @beta
 */
export type FoundSurface =
  | { readonly kind: "loaded"; readonly entry: SurfaceEntry }
  | {
      readonly kind: "not-loaded";
      readonly entry: SurfaceEntry;
      /** Why the harness leaves it, as one clause. */
      readonly why: string;
    };

/**
 * What the harness makes of the fields written beside an entry's text.
 *
 * - `absent`: there are none.
 * - `loaded`: it reads them.
 * - `loaded-lenient`: it reads them, a strict parser of the format refuses.
 * - `dropped`: it ignores every one, so a declared tool list bounds nothing.
 *
 * @beta
 */
export type SurfaceHeader =
  | { readonly kind: "absent" }
  | { readonly kind: "loaded" }
  | { readonly kind: "loaded-lenient"; readonly strictError: string }
  | { readonly kind: "dropped" };

/**
 * What every kind has, whatever format it was written in. A field the author
 * did not write is absent, never filled in: a check tells the two apart.
 *
 * @beta
 */
export interface SurfaceRecord {
  readonly name?: string;
  /** The text the model picks it by. */
  readonly description?: string;
  /** The instructions, without their header. */
  readonly body: string;
  /**
   * How many lines of the file come before `body`, so a finding names the line
   * to open. Leave it out when `body` is not whole lines of the file as they
   * stand (a JSON string): a finding then names the file alone.
   */
  readonly linesBefore?: number;
  /** Default `loaded`. */
  readonly header?: SurfaceHeader;
}

/**
 * One skill.
 *
 * @beta
 */
export interface SkillRecord extends SurfaceRecord {
  /** Only a person starts it. Absent: the model may. */
  readonly userInvoked?: boolean;
  /** Tools it may use without asking. */
  readonly allowedTools?: readonly string[];
  /** Tools it may not use. */
  readonly disallowedTools?: readonly string[];
  /**
   * A strict loader may miss the fields where they stand (a markdown header
   * behind a comment), so nothing in them counts as a limit on the skill.
   * Default false.
   */
  readonly headerMayBeMissed?: boolean;
}

/**
 * One subagent.
 *
 * @beta
 */
export interface AgentRecord extends SurfaceRecord {
  /** The tools it holds. Absent: every tool; `[]`: none. */
  readonly tools?: readonly string[];
  readonly disallowedTools?: readonly string[];
  readonly model?: string;
  readonly color?: string;
  /** Default `subagent`. */
  readonly role?: AgentRole;
}

/**
 * One slash command.
 *
 * @beta
 */
export type CommandRecord = SurfaceRecord;

/**
 * The record of each kind.
 *
 * @beta
 */
export interface SurfaceRecords {
  readonly skill: SkillRecord;
  readonly agent: AgentRecord;
  readonly command: CommandRecord;
}

/**
 * The repository an adapter is asked about. A minor release may add a field.
 *
 * @beta
 */
export interface RepositoryInput {
  readonly repo: SurfaceRepo;
  /** The layout being scanned, which may be a copy of yours with other folders. */
  readonly layout: PluginLayout;
  /**
   * The extra folders the repository's config names for this harness; `.` is
   * the repository's own root.
   */
  readonly roots: readonly string[];
  /**
   * A file outside the layout's own manifests that says `repo` is a plugin: a
   * marketplace above it that lists it, or the vendor-neutral `plugin.json`
   * (agent-plugins.org). Absent: none does.
   */
  readonly pluginBy?: string;
}

/**
 * What {@link SurfaceSource.discover} is given. A minor release may add a field.
 *
 * @beta
 */
export interface DiscoverInput extends RepositoryInput {
  /** The default answer: what the layout's folders and the manifest list. */
  readonly listed: readonly FoundSurface[];
}

/**
 * What {@link SurfaceSource.parse} is given. A minor release may add a field.
 *
 * @beta
 */
export interface ParseInput<R extends SurfaceRecord> {
  readonly entry: SurfaceEntry;
  /** The whole text of the file `entry` is in. */
  readonly text: string;
  /** For a record that needs a second file. */
  readonly repo: SurfaceRepo;
  /** The default answer: `text` read as markdown under a YAML header. */
  readonly asMarkdown: () => R;
}

/**
 * How a harness finds and reads one kind. Both methods get the default answer,
 * so an adapter adds to it instead of writing it again. Every scan goes through
 * here: a source that returns the default answer changes nothing.
 *
 * Both are synchronous on purpose. Core has read the disk already, with its
 * excludes, links and size limits, so an adapter only turns text into records.
 * One that throws does not stop the run: the report says what failed.
 *
 * @beta
 */
export interface SurfaceSource<R extends SurfaceRecord> {
  /**
   * Every entry of this kind. Absent: `listed`.
   *
   * `PluginLayout.experimental_load` answers the same question for every kind
   * in one function: prefer it. A layout with both has this one's answer handed
   * to it as `listed`.
   *
   * TODO(#725): goes once no reader is left on the folder lists.
   */
  readonly discover?: (input: DiscoverInput) => readonly FoundSurface[];
  /** One entry's record. Absent: `asMarkdown()`. */
  readonly parse?: (input: ParseInput<R>) => R;
}

/**
 * The kinds a harness finds or reads itself.
 *
 * @beta
 */
export type SurfaceSources = {
  readonly [K in keyof SurfaceRecords]?: SurfaceSource<SurfaceRecords[K]>;
};
