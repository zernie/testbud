/**
 * Does `lint` still say the same? Runs two builds over the small repositories of
 * `test/compare-lint/` and lists every difference. By hand, before a large change
 * to the rules is merged:
 *
 *   npm run compare:lint -- <old>/dist/cli.js <new>/dist/cli.js
 *
 * Exit 0: the same everywhere. 1: differences, each listed. 2: some case
 * compared nothing, so a clean list proves nothing. `src/testing/compare-lint.test-support.ts`
 * says what is compared.
 */
import { verdictOf } from "../src/testing/compare-lint.test-support.ts";
import { lintCases, trialsOf } from "../src/testing/lint-cases.test-support.ts";
import { askBoth } from "../src/testing/lint-runs.test-support.ts";

const [old, now, only] = process.argv.slice(2);
if (old === undefined || now === undefined) {
  console.error(
    "usage: npm run compare:lint -- <old>/dist/cli.js <new>/dist/cli.js [rule]",
  );
  process.exit(2);
}

const cases = lintCases().filter(
  ({ rule }) => only === undefined || rule === only,
);
const { lines, exit } = verdictOf(
  await askBoth(cases.flatMap(trialsOf), { old, now }),
);
lines.forEach((line) => {
  console.log(line);
});
process.exitCode = exit;
