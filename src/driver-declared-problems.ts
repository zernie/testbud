/**
 * What driver conformance (`./driver-conformance.ts`) checks without a run: the
 * versions a testable adapter reads and the extension kinds it names.
 */
import type { HarnessAdapter } from "./core/adapter.js";

/** An adapter with a harness-test driver. */
export type Testable = Extract<
  HarnessAdapter,
  { readonly harnessTesting: true }
>;

/** `versionCheck` reads a plain triple and refuses text with none. */
export function versionProblems(adapter: Testable): readonly string[] {
  const none = adapter.runtime.versionCheck("no version here");
  const high = adapter.runtime.versionCheck("999.0.0");
  return [
    ...(none.kind === "unparsable"
      ? []
      : [
          `runtime.versionCheck read a version out of text with none (${none.kind})`,
        ]),
    ...(high.kind === "supported"
      ? []
      : [`runtime.versionCheck refused 999.0.0 (${high.kind})`]),
  ];
}

/** Each extension kind is a non-empty name, listed once. */
export function capsProblems(adapter: Testable): readonly string[] {
  const kinds = adapter.harnessTest.extensionKinds;
  return kinds.every((k) => k.length > 0) &&
    new Set(kinds).size === kinds.length
    ? []
    : [
        `harnessTest.extensionKinds must be distinct non-empty names: [${kinds.join(", ")}]`,
      ];
}
