/**
 * The refusals of a run on a repo workspace (`./eval-workspace.ts`), decided
 * from what the workspace host answers: no git and no disk here.
 */
import { join } from "node:path";
import { expect, it } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import {
  refuseForeignTop,
  refuseLowDisk,
  refuseOutsideLinks,
} from "./eval-workspace.js";

const TOP = "/repo";
const TEMPLATE = { root: "/tmp/template", sha: "s", tree: "t" };
const NAMES = ADAPTERS.map((a) => a.name);

/** Refuse or accept a work tree whose `.testbudrc.json` is `config`. */
const topOf = (
  config: string | undefined,
  driven: string,
  tmpRoot = "/tmp",
): (() => void) => {
  const host = {
    showFile: (_top: string, _sha: string, path: string) =>
      path === ".testbudrc.json" ? config : undefined,
    tmpRoot: () => tmpRoot,
  };
  return () => {
    refuseForeignTop(host, TOP, { sha: "s", driven });
  };
};

const declaring = (names: readonly string[]): string =>
  JSON.stringify({
    harnesses: Object.fromEntries(names.map((n) => [n, {}])),
  });

it.each(NAMES)(
  "%s: runs a repo that declares it, and refuses one that declares only others",
  (driven) => {
    const others = NAMES.filter((n) => n !== driven);
    // Guards: a repo that never set this harness up is not measured on it.
    expect(topOf(declaring(others), driven)).toThrow(
      new RegExp(`declares ${others.join(", ")} .*drives ${driven} only`),
    );
    // Guards: declaring a second harness beside it refuses nothing.
    expect(topOf(declaring(NAMES), driven)).not.toThrow();
  },
);

it.each([
  ["no config file", undefined],
  ["a config that does not parse", "{"],
  ["a config that declares no harnesses", '{"rules":{}}'],
  ["a config that is not an object", "null"],
])("runs a repo with %s", (_what, config) => {
  // Guards: a declaration nobody made never reads as a foreign one.
  expect(topOf(config, NAMES[0] ?? "")).not.toThrow();
});

it("refuses a temp folder inside the repo: a trial would sit in the world it copies", () => {
  expect(topOf(undefined, "", join(TOP, "tmp"))).toThrow(
    "is inside the workspace repository",
  );
});

it("refuses a link that leaves the world, naming it", () => {
  const links = (outside: readonly string[]) => () => {
    refuseOutsideLinks({ linksOutside: () => outside }, TEMPLATE, {
      top: TOP,
      installs: [],
    });
  };
  // Guards: a trial that writes through a link never reaches the checkout.
  expect(links(["node_modules/x"])).toThrow("node_modules/x");
  expect(links([])).not.toThrow();
});

it("refuses a disk that cannot hold every trial in flight twice, installs included", () => {
  const sizes: Readonly<Record<string, number>> = {
    [TEMPLATE.root]: 1_000_000,
    [`${TOP}/node_modules`]: 4_000_000,
  };
  const onDisk = (freeBytes: number) => () => {
    refuseLowDisk(
      {
        host: {
          treeBytes: (path) => sizes[path] ?? 0,
          freeBytes: () => freeBytes,
        },
        concurrency: 3,
      },
      TEMPLATE,
      { top: TOP, installs: ["node_modules"] },
    );
  };
  // Guards: the need counts the installs, every trial in flight and the room
  // the agent writes in, so a run never dies half way on a full disk.
  expect(onDisk(29_999_999)).toThrow("not enough disk");
  expect(onDisk(30_000_000)).not.toThrow();
});
