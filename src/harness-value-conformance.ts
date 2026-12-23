/**
 * The conformance check of an adapter's own function, the one a user
 * calls to choose its harness (`claudeCode`, `codex`, or a third party's, all
 * made with `harnessOf`): it makes a harness of THIS adapter, its options
 * reach the value, and it offers no option its runs cannot act on.
 *
 * `harnessOf` guarantees most of it by construction. What is asked here is what
 * it cannot see: a function wrapped around the one it returned, and an option
 * offered beside a capability record that denies it.
 *
 * Pure.
 */
import type { TestableAdapter } from "./core/harness-test-spec.js";
import {
  harnessParts,
  type Harness,
  type HarnessParts,
} from "./core/harness-value.js";

/** The function with any options, right or wrong ones. */
type AnyOptions = (options?: unknown) => Harness;

/** An option no harness has: a function that takes it drops what it is given. */
const NO_SUCH_OPTION = "testbudConformance";

/** Whether calling `make` throws. */
function throws(make: () => unknown): boolean {
  try {
    make();
    return false;
  } catch {
    return true;
  }
}

/** Whether a scripted test on `harness({ tools: [] })` is refused, now or before the run. */
function refusesToolsInATest(harness: AnyOptions): boolean {
  try {
    const { refusal } = harnessParts(harness({ tools: [] }));
    return refusal({ level: "test" }) !== undefined;
  } catch {
    return true;
  }
}

/** An option offered against what the adapter declares of itself. */
function offerProblems(
  adapter: TestableAdapter,
  harness: AnyOptions,
  offers: readonly string[],
): readonly string[] {
  const tools =
    offers.includes("tools") &&
    !adapter.harnessTest.toolSelection &&
    !refusesToolsInATest(harness);
  const style =
    offers.includes("outputStyle") && adapter.layout.outputStyles === undefined;
  return [
    ...(tools
      ? [
          'offers tools, but harnessTest.toolSelection is false: refuse tools at level "test", or declare the capability',
        ]
      : []),
    ...(style
      ? [
          "offers outputStyle, but the layout has no outputStyles to read one with",
        ]
      : []),
  ];
}

/** Options the function sets by itself, or lets through unread. */
function passThroughProblems(
  harness: AnyOptions,
  options: HarnessParts["options"],
): readonly string[] {
  const set = Object.keys(options);
  return [
    ...(set.length > 0
      ? [
          `sets ${set.join(", ")} when it is given no options: leave a default to the adapter's liveDriver().runDefaults, which every run reads`,
        ]
      : []),
    ...(throws(() => harness({ [NO_SUCH_OPTION]: true }))
      ? []
      : [
          `ignores the option "${NO_SUCH_OPTION}", which no harness has: pass the options on as they were given, so a misspelled one is refused`,
        ]),
  ];
}

/** What is wrong with a function that made `parts` from no options. */
function problemsOf(
  adapter: TestableAdapter,
  harness: AnyOptions,
  { adapter: { name }, options, offers }: HarnessParts,
): readonly string[] {
  if (name !== adapter.name)
    return [`runs on "${name}", and the adapter is "${adapter.name}"`];
  return [
    ...passThroughProblems(harness, options),
    ...offerProblems(adapter, harness, offers),
  ];
}

/** What is wrong with `harness` as the function that chooses `adapter`; empty when it holds. */
function harnessProblems(
  adapter: TestableAdapter,
  harness: AnyOptions,
): readonly string[] {
  try {
    const parts = harnessParts(harness(), "its result");
    return problemsOf(adapter, harness, parts).map((p) => `it ${p}`);
  } catch (e) {
    return [e instanceof Error ? e.message : String(e)];
  }
}

/**
 * Checks the function your users call to choose your harness, made with
 * `harnessOf`. Throws, listing every problem, unless it returns a harness of
 * `adapter`, refuses an option it does not have, and offers none that
 * `adapter` says it cannot act on. Call it in your adapter's test, beside
 * `conformance.assert`. Does no IO.
 *
 * ```ts
 * assertHarness(acmeAdapter, acme);
 * ```
 *
 * @param adapter - the adapter the function is for
 * @param harness - the function itself, not the harness it makes
 *
 * @public
 */
export function assertHarness(
  adapter: TestableAdapter,
  harness: () => Harness,
): void {
  const problems = harnessProblems(adapter, harness);
  if (problems.length === 0) return;
  throw new Error(
    `The function that chooses "${adapter.name}" failed conformance:\n  - ${problems.join("\n  - ")}`,
  );
}
