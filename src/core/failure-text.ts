/**
 * What the CLI prints for an error nobody caught. A message testbud wrote is
 * printed as it is. An error the JavaScript engine raised (a plain `TypeError`,
 * `SyntaxError`, ...) is a defect of testbud, and says so.
 */

/** The classes the engine throws on its own. A subclass is somebody's own error. */
const ENGINE_ERRORS: ReadonlySet<unknown> = new Set([
  TypeError,
  ReferenceError,
  RangeError,
  SyntaxError,
]);

const ISSUES = "https://github.com/zernie/testbud/issues";

/** The one line for `e`, without the leading mark. */
export function failureText(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  return ENGINE_ERRORS.has(e.constructor)
    ? `this is a bug in testbud, not in your repository (${e.name}: ${e.message}). Run it again with TESTBUD_DEBUG=1 for the stack and report it: ${ISSUES}`
    : e.message;
}
