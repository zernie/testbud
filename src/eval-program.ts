/**
 * The program `testbud eval` spawns for each eval file. It is the process EDGE
 * of {@link main} in `./eval-run.js`: it reads the file from `argv`, the trial
 * override from `TESTBUD_TRIALS`, and exits with the code `main` answers.
 *
 * `eval-run.ts` must start nothing when it is imported — `paid_runEval` and
 * the tests import it — and an ES module has no `require.main` to tell
 * "imported" from "run as the program". So the program is this separate file.
 *
 * It is a COMPOSITION ROOT (listed in `CLI_ROOT`, eslint.config.mjs): it wires
 * the machine adapter that copies a repository and scores a regression case,
 * so `experimental_workspace` and `experimental_regressionCases` work from an
 * eval file the same way they do through `paid_runEval`, and the harness a
 * cases/task/score/report eval runs on: the one `testbud eval` resolved for
 * the repository (`TESTBUD_EVAL_HARNESS`); without one that form is refused.
 */
import { trialsOverride } from "./eval-entry.js";
import { main } from "./eval-run.js";
import { evalLockName } from "./eval-selection-lock.js";
import { evalHost } from "./host/workspace-host.io.js";
import { diskView } from "./host/disk-view.io.js";
import { lockTrackingFor } from "./host/eval-tracked.io.js";
import { terminalPaint } from "./term-colour.js";
import { getAdapter } from "./adapter-registry.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { processFacts } from "./host/process-facts.io.js";
import { terminalPrinter } from "./host/terminal.io.js";
import { annotationsOf } from "./core/github-actions.js";
import { evalProcessOf } from "./eval-process.js";

const file = process.argv.at(2);
if (file === undefined) {
  console.error(
    "testbud: eval-entry expects one eval file. Run `testbud eval <file>`.",
  );
  process.exit(2);
}
const harness = process.env["TESTBUD_EVAL_HARNESS"];
const adapter = harness === undefined ? undefined : getAdapter(harness);
if (harness !== undefined && adapter === undefined) {
  console.error(
    `testbud: eval-entry was told to drive the harness "${harness ?? ""}", which no adapter registers.`,
  );
  process.exit(2);
}
process.exit(
  await main(file, {
    print: terminalPrinter(annotationsOf(processFacts().env)),
    readProcess: () => evalProcessOf(processFacts()),
    ...(adapter === undefined ? {} : { adapter }),
    machine: evalKitMachine,
    trials: trialsOverride(process.env["TESTBUD_TRIALS"]),
    host: evalHost,
    viewOf: diskView,
    lockName: evalLockName(process.cwd(), file),
    tracking: lockTrackingFor,
    paint: terminalPaint(process.stdout.isTTY, process.env),
  }),
);
