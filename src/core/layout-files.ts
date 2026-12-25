/**
 * The entries a `PluginLayout` lists its files and folders with.
 *
 * One order for EVERY list here: highest precedence first. A reader that needs
 * the opposite order reverses it; the adapter never does.
 */
import type { NonEmpty } from "./harness-evidence.js";
import type { SettingsCodec } from "./settings-codec.js";

/**
 * Who a folder or a hook file belongs to: the project a session runs in, or
 * the root of a plugin the harness installs.
 *
 * @public
 */
export type FolderScope = "project" | "plugin";

/**
 * One folder a harness reads a surface from.
 *
 * @public
 */
export interface SurfaceFolder {
  /** Repo-relative and complete, e.g. `.claude/skills`; never `""`. */
  readonly dir: string;
  readonly scope: FolderScope;
}

/**
 * A {@link SurfaceFolder} whose entries are files, not folders.
 *
 * @public
 */
export interface FileFolder extends SurfaceFolder {
  /**
   * What the name of a file the harness reads may end with; `[".md"]` when
   * absent. A name loses the longest one it ends with, whatever their order, so
   * `x.agent.md` is `x` in a folder that lists both `.md` and `.agent.md`.
   */
  readonly suffixes?: NonEmpty<string>;
}

/**
 * Where a harness reads each kind of model surface. A kind it does not have is
 * an absent key.
 *
 * @public
 */
export interface SurfaceFolders {
  readonly skill?: NonEmpty<SurfaceFolder>;
  readonly agent?: NonEmpty<FileFolder>;
  readonly command?: NonEmpty<FileFolder>;
}

/**
 * One config file and how it is written: the file and its format are one
 * value, so a harness may keep one file in TOML and the next in JSON.
 *
 * @public
 */
export interface ConfigFile {
  /** Repo-relative, e.g. `.claude/settings.json`. */
  readonly path: string;
  readonly codec: SettingsCodec;
}

/**
 * The settings files of a project.
 *
 * @public
 */
export interface SettingsFiles {
  /** The committed files. The first is the one testbud writes. */
  readonly repo: NonEmpty<ConfigFile>;
  /** The files of one machine, kept out of git. Never scored. */
  readonly local?: NonEmpty<ConfigFile>;
}

/**
 * Where a harness reads hook registrations from beside its settings and its
 * manifest: one file, or every file of a folder.
 *
 * @public
 */
export type HookFile =
  | {
      readonly kind: "file";
      /** Repo-relative, e.g. `hooks/hooks.json`. */
      readonly path: string;
      readonly scope: FolderScope;
    }
  | {
      readonly kind: "folder";
      /** Repo-relative, e.g. `.github/hooks`. */
      readonly dir: string;
      /** What the name of a hook file ends with, e.g. `.json`. */
      readonly suffix: string;
      readonly scope: FolderScope;
    };

/**
 * A file that declares MCP servers, and where in it.
 *
 * @public
 */
export interface McpFile extends ConfigFile {
  /** The path of keys down to the servers, e.g. `["mcpServers"]`. */
  readonly key: NonEmpty<string>;
}
