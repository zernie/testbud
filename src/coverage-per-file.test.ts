/** Coverage of a skill several harnesses reach by different paths (vitest, unit tier). */
import { appendFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { unique } from "remeda";

import { mapNonEmpty } from "./core/harness-evidence.js";
import { materializePrefix } from "./core/layout.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { coveragePerFile } from "./coverage-per-file.js";
import { diskView } from "./host/disk-view.io.js";
import { scanHarnesses } from "./scan-harnesses.js";
import { realFilesOf } from "./same-file.js";
import { findUntestedSurfaces } from "./test-coverage.js";
import { THREE } from "./third-harness.test-support.js";

const skillDirs = unique(
  THREE.flatMap(({ layout }) =>
    layout.legacySurfaces.skill === undefined
      ? []
      : [join(materializePrefix(layout), layout.legacySurfaces.skill)],
  ),
);
const [home = "", ...others] = skillDirs;

let dir = "";
const write = (rel: string, body: string): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), body);
};
const skill = (rel: string): void => {
  write(rel, "---\nname: ship\ndescription: Ships the service.\n---\nShip.\n");
};
const link = (from: string, to: string): void => {
  mkdirSync(dirname(join(dir, from)), { recursive: true });
  symlinkSync(join(dir, to), join(dir, from));
};

/** How the other harnesses reach the one real skill. */
const LINKS = {
  "the skills folder": () => {
    others.forEach((o) => {
      link(o, home);
    });
  },
  "each skill's folder": () => {
    others.forEach((o) => {
      link(join(o, "ship"), join(home, "ship"));
    });
  },
  "the file itself": () => {
    others.forEach((o) => {
      link(join(o, "ship", "SKILL.md"), join(home, "ship", "SKILL.md"));
    });
  },
} as const;

const coverage = () => {
  const view = diskView(dir);
  return coveragePerFile(
    realFilesOf(
      view,
      THREE.map((h) => h.layout),
    ),
    findUntestedSurfaces(view, {
      basePath: dir,
      layout: THREE[0].layout,
      harnesses: THREE.map(({ layout }) => ({ layout, roots: [] })),
    }),
  );
};
const audited = () =>
  scanHarnesses(
    diskView(dir),
    mapNonEmpty(THREE, ({ layout, dialect }) => ({
      layout,
      dialect,
      roots: [],
    })),
  );

beforeEach(() => {
  dir = makeTmpDir("coverage-per-file");
  skill(join(home, "ship", "SKILL.md"));
});
afterEach(() => {
  cleanupTmpDir(dir);
});

describe.each(Object.entries(LINKS))(
  "a skill shared by a link to %s",
  (_, share) => {
    it("is one surface, named by its real file", () => {
      // Guards: lint reporting one linked skill once per harness.
      share();
      const report = coverage();
      expect(report.untested.map((s) => s.path)).toEqual([
        join(home, "ship", "SKILL.md"),
      ]);
      expect(report.total).toBe(1);
      expect(report.harness.untested).toHaveLength(1);
      expect(audited().untested).toBe(1);
    });

    it("is tested by the one test beside its real file", () => {
      // Guards: the suggested test added, and the finding still there.
      share();
      write(join(home, "ship", "ship.harness.mjs"), "export default {};\n");
      const report = coverage();
      expect(report.untested).toEqual([]);
      expect(report.covered).toHaveLength(1);
      expect(report.decisions).toHaveLength(1);
      expect(report.evals.untested).toHaveLength(1);
      expect(audited().untested).toBe(0);
    });
  },
);

it("an identical copy is tested by the test beside either one", () => {
  // Guards: the test a sync tool's copy has asked for again.
  others.forEach((o) => {
    skill(join(o, "ship", "SKILL.md"));
  });
  write(join(home, "ship", "ship.harness.mjs"), "export default {};\n");
  expect(coverage().total).toBe(1);
  expect(coverage().untested).toEqual([]);
  expect(audited().untested).toBe(0);
});

it("counts an edited copy as its own surface", () => {
  // Guards: two texts the agents read differently passing on one test.
  others.forEach((o) => {
    const path = join(o, "ship", "SKILL.md");
    skill(path);
    appendFileSync(join(dir, path), `Ask ${o} first.\n`);
  });
  write(join(home, "ship", "ship.harness.mjs"), "export default {};\n");
  expect(coverage().total).toBe(skillDirs.length);
  expect(coverage().untested).toHaveLength(others.length);
});
