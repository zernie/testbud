/**
 * How the CI workflow `testbud init` writes installs the repo's dependencies
 * (#753): the repo's own package manager, frozen to its lockfile, so CI
 * installs what the lockfile pins instead of what a fresh resolve would pick.
 * Without a lockfile to commit there is nothing to freeze to, and the frozen
 * form (`npm ci`, `--frozen-lockfile`) would fail, so the plain install stays.
 *
 * The install COMMAND is nypm's (`installDependenciesCommand`), passed in by
 * the caller, so the frozen-lockfile flag of each manager has one owner. What
 * nypm does not cover is the CI SETUP before it (pnpm and Yarn need corepack,
 * bun needs its own action) and the flag that skips install scripts. Yarn 1
 * gets nypm's `--immutable`, which Yarn 1 ignores: the install still works, it
 * is just not frozen.
 *
 * Pure: the manager is read by the host (`src/host/package-manager.io.ts`,
 * through nypm: the `packageManager` field wins over a lockfile, which wins
 * over nothing) and arrives here as `ManagerFacts`.
 */
import { COREPACK, installCommand } from "./download.js";
import { yarnMajor, type ManagerFacts } from "./package-install.js";

/** The managers the workflow sets up; every other name installs with npm. */
export type CiManager = "npm" | "pnpm" | "yarn" | "bun";

/** The install itself: its command, and the flag that skips install scripts. */
interface InstallCommand {
  readonly command: string;
  readonly skipScripts: string;
}

/** What the workflow runs to install, by the setup it needs first. */
export type CiInstall = InstallCommand & {
  readonly kind: "npm" | "corepack" | "bun";
};

/** What the install is decided from, besides the manager. */
export interface CiInstallInputs {
  /** This manager's lockfile exists and can be committed. */
  readonly locked: boolean;
  /** nypm's install command, frozen or plain. */
  readonly command: (name: CiManager, frozen: boolean) => string;
}

/** The manager the workflow installs with, and the setup it needs. */
const MANAGERS = {
  pnpm: { name: "pnpm", kind: "corepack" },
  yarn: { name: "yarn", kind: "corepack" },
  bun: { name: "bun", kind: "bun" },
} as const;

/** The flag that skips install scripts; Yarn 2+ has no `--ignore-scripts`. */
const skipFlag = (facts: ManagerFacts): string =>
  (yarnMajor(facts) ?? 1) > 1 ? "--mode=skip-build" : "--ignore-scripts";

/** The workflow's install for these facts. */
export function ciInstall(
  facts: ManagerFacts,
  { locked, command }: CiInstallInputs,
): CiInstall {
  const skipScripts = skipFlag(facts);
  switch (facts.name) {
    case "pnpm":
    case "yarn":
    case "bun": {
      const { name, kind } = MANAGERS[facts.name];
      return { kind, command: command(name, locked), skipScripts };
    }
    default: {
      // Another manager's lockfile (deno.lock) is not one `npm ci` can read.
      const frozen = locked && facts.name === "npm";
      return { kind: "npm", command: command("npm", frozen), skipScripts };
    }
  }
}

/** The steps a manager needs before its install, in order. */
const SETUP: Readonly<Record<CiInstall["kind"], readonly string[]>> = {
  npm: [],
  corepack: [`- run: ${installCommand([COREPACK])} && corepack enable`],
  bun: ["- uses: oven-sh/setup-bun@v2"],
};

/**
 * The workflow steps that install dependencies, one per line, indented by
 * `indent`. `skip` is for a job whose token can write: no package's install
 * script runs there.
 */
export function ciInstallYaml(
  ci: CiInstall,
  indent: string,
  scripts: "run" | "skip",
): string {
  const command =
    scripts === "skip" ? `${ci.command} ${ci.skipScripts}` : ci.command;
  return [...SETUP[ci.kind], `- run: ${command}`]
    .map((line) => `${indent}${line}`)
    .join("\n");
}
