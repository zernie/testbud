/**
 * One skill copied into two harnesses' folders, through the built CLI on a real
 * disk: what the user said about one copy, or what is wrong with one copy, must
 * not be decided by the other. Each case was silent or misleading once. Harness
 * names and paths come from the registry (`local/no-harness-names`).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import { RULES } from "./rules/index.js";
import { readerOf } from "./third-harness.test-support.js";
import { projectHome } from "./core/layout-lists.js";

const homeOf = ({ name, layout }: HarnessAdapter): string => {
  const home = projectHome(layout, "skill");
  if (home === null) throw new Error(`${name} reads no skills folder`);
  return home;
};
const READERS = [readerOf("CLAUDE.md"), readerOf("AGENTS.md")] as const;
const HOMES = [homeOf(READERS[0]), homeOf(READERS[1])] as const;
const UNREAD =
  RULES.find((r) => r.detector === "unclaimedSurfaceFindings")?.id ?? "";
const UNTESTED =
  RULES.find(
    (r) =>
      r.detector === "findUntestedSurfaces" &&
      r.surface.some((s) => s === "skill"),
  )?.id ?? "";
const RESOURCE =
  RULES.find((r) => r.detector === "skillResourceIssues")?.id ?? "";
/** A folder a tool copies from, which no registered harness reads. */
const SOURCE = ".source/skills";

let dir = "";
const write = (rel: string, text: string): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
const configure = (more: Readonly<Record<string, unknown>> = {}): void => {
  write(
    ".testbudrc.json",
    JSON.stringify({
      harnesses: Object.fromEntries(READERS.map((r) => [r.name, {}])),
      ...more,
    }),
  );
};
const skill = (home: string, body = "Do it.", head = ""): void => {
  write(
    `${home}/invoice/SKILL.md`,
    `---\nname: invoice\ndescription: Use when the user wants an invoice written for a finished order.\n${head}---\n\n# Invoice\n\n${body}\n`,
  );
};
const lint = () => runCliInProcess(["lint"], { cwd: dir });
const linesWith = async (text: string): Promise<readonly string[]> =>
  (await lint()).stdout.split("\n").filter((l) => l.includes(text));

beforeEach(() => {
  dir = makeTmpDir("copied-skills");
  write("CLAUDE.md", "# Rules\n\nBe brief.\n");
  write("AGENTS.md", "# Rules\n\nBe brief.\n");
  configure();
});
afterEach(() => {
  cleanupTmpDir(dir);
});

describe("a rule turned off for one harness's folder", () => {
  const gate = (...off: readonly string[]): void => {
    configure({
      rules: { [UNTESTED]: "error" },
      overrides: [
        {
          files: off.map((home) => `${home}/**`),
          rules: { [UNTESTED]: false },
        },
      ],
    });
  };
  beforeEach(() => {
    HOMES.forEach((home) => {
      skill(home);
    });
  });

  it.each(HOMES)("%s: still fails on the copy in the other", async (home) => {
    gate(home);
    // Guards: a gate that opens because the skill was also copied elsewhere.
    expect((await lint()).exitCode).not.toBe(0);
  });

  it("is quiet once it is off for both", async () => {
    gate(...HOMES);
    expect((await lint()).exitCode).toBe(0);
  });
});

describe("two copies whose scripts differ", () => {
  it.each(HOMES)("the finding names the broken copy: %s", async (broken) => {
    configure({ rules: { [RESOURCE]: "warn" } });
    HOMES.forEach((home) => {
      skill(home, "Run [the script](scripts/run.sh).");
    });
    const healthy = HOMES.find((home) => home !== broken) ?? "";
    write(`${healthy}/invoice/scripts/run.sh`, "echo hi\n");
    const missing = (await linesWith("run.sh")).join("\n");
    // Guards: the reader sent to the copy that has the script.
    expect(missing).toContain(broken);
    expect(missing).not.toContain(healthy);
  });

  it("a test beside one is not a test of the other", async () => {
    HOMES.forEach((home, i) => {
      skill(home, "Run `scripts/run.sh`.");
      write(`${home}/invoice/scripts/run.sh`, `echo ${String(i)}\n`);
    });
    write(`${HOMES[0]}/invoice/invoice.harness.mjs`, "export default {};\n");
    const asked = (await linesWith("add e.g.")).join("\n");
    // Guards: a script nothing tests reported as tested.
    expect(asked).toContain(HOMES[1]);
    expect(asked).not.toContain(HOMES[0]);
  });
});

describe("a source folder no agent reads", () => {
  it("is quiet when the copies differ from it only in frontmatter", async () => {
    skill(SOURCE, "Do it.", "targets: all\n");
    HOMES.forEach((home) => {
      skill(home);
    });
    // Guards: advice to move the files a tool writes the others from.
    expect(await linesWith(`[${UNREAD}]`)).toEqual([]);
  });

  it("is named when the loaded skill of that name says something else", async () => {
    skill(SOURCE, "Do it, and sign it.");
    HOMES.forEach((home) => {
      skill(home);
    });
    // Guards: an edit that never reached the agents hidden by a shared name.
    expect(await linesWith(`[${UNREAD}]`)).toHaveLength(1);
  });

  it("with no copies written yet, is told to run the tool first", async () => {
    skill(SOURCE);
    const [line = ""] = await linesWith(`[${UNREAD}]`);
    // Guards: a fresh clone told to move the source before trying the sync.
    expect(line.indexOf("run that tool first")).toBeGreaterThan(0);
    expect(line.indexOf("run that tool first")).toBeLessThan(
      line.indexOf("move"),
    );
  });
});

it("a skill in two copies says where its test survives; one copy does not", async () => {
  const [first, second] = HOMES;
  skill(first);
  expect(await linesWith("several copies")).toEqual([]);
  skill(second);
  // Guards: the advised test deleted by the next sync without a warning.
  expect(await linesWith("several copies")).toHaveLength(1);
});
