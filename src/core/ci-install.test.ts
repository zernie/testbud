/**
 * The CI install step per package manager (#753), from the facts the host reads.
 * The frozen install command itself is nypm's and is passed in; these tests
 * stub it to see which manager asked for it.
 */
import { describe, expect, test } from "vitest";
import {
  ciInstall,
  ciInstallYaml,
  type CiInstall,
  type CiManager,
} from "./ci-install.js";
import { COREPACK, installCommand } from "./download.js";
import type { ManagerFacts } from "./package-install.js";

function facts(over: Partial<ManagerFacts>): ManagerFacts {
  return {
    name: "npm",
    yarnrcYml: null,
    pnpmWorkspace: false,
    workspacesField: false,
    ...over,
  };
}

const command = (name: CiManager, frozen: boolean): string =>
  `${frozen ? "frozen" : "plain"}-${name}`;

const SKIP = "--ignore-scripts";

describe("ciInstall", () => {
  test.each<[Partial<ManagerFacts>, CiInstall["kind"], string]>([
    [{ name: "npm" }, "npm", "frozen-npm"],
    [{ name: "pnpm" }, "corepack", "frozen-pnpm"],
    [{ name: "yarn" }, "corepack", "frozen-yarn"],
    [{ name: "bun" }, "bun", "frozen-bun"],
    // A manager the workflow has no setup for installs with npm, which cannot
    // read that manager's lockfile, so it is never frozen.
    [{ name: "deno" }, "npm", "plain-npm"],
  ])("%j with a lockfile: %s, `%s`", (over, kind, frozen) => {
    expect(ciInstall(facts(over), { locked: true, command })).toEqual({
      kind,
      command: frozen,
      skipScripts: SKIP,
    });
  });

  test("Yarn 2+ skips build scripts with its own flag", () => {
    const berry = facts({ name: "yarn", majorVersion: "4" });
    // Guards: `--ignore-scripts`, which Yarn 2+ refuses as unknown.
    expect(ciInstall(berry, { locked: true, command }).skipScripts).toBe(
      "--mode=skip-build",
    );
  });

  test.each(["npm", "pnpm", "yarn", "bun"])(
    "%s without a lockfile is not frozen",
    (name) => {
      // Guards: `npm ci` in a repo with no lockfile, which always fails.
      const ci = ciInstall(facts({ name }), { locked: false, command });
      expect(ci.command).toBe(`plain-${name}`);
    },
  );
});

describe("ciInstallYaml", () => {
  test("npm needs no setup step", () => {
    expect(
      ciInstallYaml(
        { kind: "npm", command: "npm ci", skipScripts: SKIP },
        "      ",
        "run",
      ),
    ).toBe("      - run: npm ci");
  });

  test("corepack managers enable corepack, then run the given command", () => {
    // Guards: pnpm and Yarn need corepack on a runner whose Node may not bundle it.
    expect(
      ciInstallYaml(
        { kind: "corepack", command: "pnpm i --x", skipScripts: SKIP },
        "  ",
        "run",
      ),
    ).toBe(
      `  - run: ${installCommand([COREPACK])} && corepack enable\n  - run: pnpm i --x`,
    );
  });

  test("bun gets its setup action, then the given command without scripts", () => {
    expect(
      ciInstallYaml(
        { kind: "bun", command: "bun i --x", skipScripts: SKIP },
        "",
        "skip",
      ),
    ).toBe("- uses: oven-sh/setup-bun@v2\n- run: bun i --x --ignore-scripts");
  });
});
