/**
 * The page's reader of a committed A/B eval lock (`eval-lock-view.ts`) holds its
 * contract on a checked-in sample lock, and refuses what it must.
 *
 * Guards: the recorded numbers reach the view unchanged and in the right arm; a
 * lock in the older report shape and a statistic that measured nothing are
 * refused, not shown as zero. The sample is a copy of a recorded lock, so
 * recording the real one again never changes what this expects.
 *
 * Runs site-side (`pretest:browser`), like `check-copy.ts`, because the root CI
 * filter skips root suites on a site-only diff.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { abLockView } from "./eval-lock-view";

const NAME = "ab-sample";
const DIR = fileURLToPath(
  new URL("./__fixtures__/eval-locks", import.meta.url),
);
const failures: string[] = [];
const expect = (what: string, ok: boolean): void => {
  if (!ok) failures.push(what);
};

const view = abLockView(DIR, NAME, "testFirst");
expect(
  "each arm keeps its own count",
  view.without.passed === 0 &&
    view.without.runs === 10 &&
    view.with.passed === 8 &&
    view.with.runs === 10,
);
expect(
  "the delta is the line the CLI prints",
  view.deltaLine === "  deltas   testFirst better, +0.800 (p = 0.002)",
);
expect(
  "the fires are the `with` arm's",
  view.fired.passed === 8 && view.fired.runs === 10,
);
expect(
  "the bill reaches the view as the CLI prints it",
  view.usage.runs === 20 &&
    view.usage.billLine === "20 run(s) · $1.1027 · 182s",
);

/** The sample lock with `edit` applied to its parsed JSON, in a new directory. */
function variant(edit: (lock: Record<string, any>) => void): string {
  const lock = JSON.parse(
    readFileSync(join(DIR, `${NAME}.lock.json`), "utf-8"),
  );
  edit(lock);
  const dir = mkdtempSync(join(tmpdir(), "eval-lock-view-"));
  writeFileSync(join(dir, `${NAME}.lock.json`), JSON.stringify(lock));
  return dir;
}
const refused = (what: string, dir: string, field = "testFirst"): void => {
  try {
    abLockView(dir, NAME, field);
    failures.push(`${what}: read, must be refused`);
  } catch (e) {
    expect(
      `${what}: refusal names the fix`,
      e instanceof Error && /record it again/.test(e.message),
    );
  }
};

refused(
  "older report shape",
  variant((l) => {
    l.version = 1;
    l.report = { arms: {}, deltas: {}, usage: {} };
  }),
);
refused(
  "unmeasured arm",
  variant((l) => {
    l.report.record.report.arms.with.testFirst.$$stat.result = {
      state: "unmeasured",
      why: "no run scored",
    };
  }),
);
refused("a field the eval never scored", DIR, "noSuchField");

if (failures.length > 0) {
  console.error(
    `check-eval-lock-view: ${String(failures.length)} failure(s)\n${failures.map((f) => `  - ${f}`).join("\n")}`,
  );
  process.exit(1);
}
console.log("check-eval-lock-view: ok");
