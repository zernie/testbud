/**
 * A program testbud downloads, or writes a download of into a user's CI.
 *
 * The version is part of the value and must be exact, so an install that takes
 * whatever is newest cannot be written: `latest`, `^2.1.0` and a missing
 * version do not type-check. Every such command is built here, from the value.
 *
 * Imports nothing, so a script can load it before a build.
 */

/**
 * One exact version: three numbers, no range, no tag.
 *
 * @public
 */
export type ExactVersion = `${number}.${number}.${number}`;

/**
 * One npm package at one exact version.
 *
 * @public
 */
export interface Download {
  readonly name: string;
  readonly version: ExactVersion;
}

/** Corepack, which ships with Node only up to 24. */
export const COREPACK: Download = { name: "corepack", version: "0.37.0" };

/** The command that installs exactly these programs for the whole machine. */
export const installCommand = (
  downloads: readonly [Download, ...Download[]],
): string =>
  ["npm install -g", ...downloads.map((d) => `${d.name}@${d.version}`)].join(
    " ",
  );
