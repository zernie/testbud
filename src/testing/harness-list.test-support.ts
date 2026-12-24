/**
 * Test support: the `.testbudrc.json` of a fixture that runs `lint`, which
 * needs the repository's harnesses written down. Names come from the registry,
 * never spelled (`local/no-harness-names`).
 */
import type { HarnessAdapter } from "../core/adapter.js";
import { readerOf } from "../third-harness.test-support.js";

/** The config that lists `harnesses`, with `rest` beside the list. */
export const declaring = (
  harnesses: readonly HarnessAdapter[],
  rest: object = {},
): string =>
  JSON.stringify({
    harnesses: Object.fromEntries(harnesses.map((a) => [a.name, {}])),
    ...rest,
  });

/** {@link declaring} for a repository of the harness that reads `CLAUDE.md`. */
export const declaringMd = (rest: object = {}): string =>
  declaring([readerOf("CLAUDE.md")], rest);
