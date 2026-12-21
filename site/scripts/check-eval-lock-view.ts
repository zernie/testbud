/**
 * The page's reader of a committed eval lock (`eval-lock-view.ts`) holds its
 * contract on the checked-in new-shape test lock, and refuses what it must.
 *
 * Guards: the recorded report's numbers reach the view unchanged; a lock in the
 * older report shape and a statistic that measured nothing are refused, not
 * shown as zero. The test lock is `__fixtures__/eval-locks/`, derived from the
 * recorded envelope of `.testbud/eval-locks/orphan-process-host.lock.json`.
 *
 * Runs site-side (`pretest:browser`), like `check-copy.ts`, because the root CI
 * filter skips root suites on a site-only diff.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { triggerLockView } from "./eval-lock-view";
import { triggerRateText } from "../src/components/sections/triggerRateText";

const NAME = "superpowers-tdd-trigger-rate";
const DIR = fileURLToPath(
  new URL("./__fixtures__/eval-locks", import.meta.url),
);
const failures: string[] = [];
const expect = (what: string, ok: boolean): void => {
  if (!ok) failures.push(what);
};

const view = triggerLockView(DIR, NAME);
const fired = view.report.perPrompt.map((p) => p.fired).join(",");
expect(
  "rate is the recorded 25 of 30",
  view.report.n === 30 && Math.abs(view.report.rate - 25 / 30) < 1e-9,
);
expect("one row per prompt with its fires", fired === "3,3,0,3,3,3,3,1,3,3");
expect(
  "the bill reaches the view as the CLI prints it",
  view.usage.runs === 30 &&
    view.usage.totalCostUsd > 1.6 &&
    /^30 run\(s\) · \$1\.6589 · \d+s$/.test(view.usage.billLine),
);
expect(
  "one other skill was installed",
  view.report.competitors === 1 && view.report.namespace === "superpowers",
);
expect(
  "the text opens with the rate",
  triggerRateText(view.report).startsWith(
    "trigger-rate: 83% (30 runs)\n  1.00  Add an",
  ),
);

/** The test lock with `edit` applied to its parsed JSON, in a new directory. */
function variant(edit: (lock: Record<string, any>) => void): string {
  const lock = JSON.parse(
    readFileSync(join(DIR, `${NAME}.lock.json`), "utf-8"),
  );
  edit(lock);
  const dir = mkdtempSync(join(tmpdir(), "eval-lock-view-"));
  writeFileSync(join(dir, `${NAME}.lock.json`), JSON.stringify(lock));
  return dir;
}
const refused = (what: string, dir: string): void => {
  try {
    triggerLockView(dir, NAME);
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
    l.report = { rate: 0.5, n: 2, perPrompt: [], competitors: 0, usage: {} };
  }),
);
refused(
  "unmeasured rate",
  variant((l) => {
    l.report.record.report.rate.$$stat.result = {
      state: "unmeasured",
      why: "no run scored",
    };
  }),
);

if (failures.length > 0) {
  console.error(
    `check-eval-lock-view: ${String(failures.length)} failure(s)\n${failures.map((f) => `  - ${f}`).join("\n")}`,
  );
  process.exit(1);
}
console.log("check-eval-lock-view: ok");
