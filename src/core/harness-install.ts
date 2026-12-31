/**
 * What `testbud init` must know about one harness to install for it, as data
 * the adapter owns (`HarnessAdapter.install`). Generic code reads it and names
 * no harness, so an adapter for another agent brings its own.
 */
import type { Download } from "./download.js";

/**
 * testbud's own plugin, as a harness's plugin commands can fetch it.
 *
 * @public
 */
export interface PluginSource {
  /** `<owner>/<name>` on GitHub. */
  readonly repository: string;
  /** The tag of the testbud that runs, or null for a build with no release. */
  readonly tag: string | null;
  /** The folders of the repository that hold the plugin; the rest is source. */
  readonly folders: readonly string[];
}

/**
 * An install for the whole machine through the harness's own plugin commands.
 *
 * @public
 */
export interface PluginInstall {
  /**
   * Shell commands, in order. Each is safe to run again, so a second `init`
   * repairs or upgrades what the first one installed.
   */
  readonly commands: readonly string[];
  /** Printed after the commands ran. */
  readonly successMessage: string;
}

/**
 * What `testbud init` installs for one harness.
 *
 * @public
 */
export interface HarnessInstall {
  /** The npm package of the agent itself, which the CI workflow `init` writes installs. */
  readonly cli: Download;
  /**
   * Does the vendor document that a symlinked skill folder is followed? Only
   * then are testbud's skills linked into the repository: a link the harness
   * skips is a silent absence.
   */
  readonly followsSkillLinks: boolean;
  /**
   * How to install testbud's plugin for this machine when the skills could not
   * be linked. Leave it out when the plugin would bring hooks too: `init`
   * writes those into the repository, and each would run twice.
   */
  readonly installPlugin?: (plugin: PluginSource) => PluginInstall;
}
