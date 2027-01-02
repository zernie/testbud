/**
 * What writing a compiled file would replace: nothing, testbud's own output, or
 * text a person wrote (#1763). Pure: the caller reads the disk.
 *
 * The stamp decides. Text under a stamp that verifies is what some compile
 * wrote, so replacing it loses nothing; so does replacing the same lines, which
 * is what the first compile of an adopted file meets. Everything else is a
 * person's, and the writer has no way to replace it without keeping a copy.
 */
import { stampIntegrity, type StampCheck } from "./compiled-stamp.js";
import { assertNever } from "./assert-never.js";
import {
  findIntegrityHeader,
  findLegacyIntegrityHeader,
} from "./integrity-header.js";

export type Replaced =
  | { readonly kind: "nothing" }
  | { readonly kind: "own-output" }
  | {
      readonly kind: "hand-text";
      readonly text: string;
      /** `unstamped`: never compiled. `edited`: compiled, then changed by hand. */
      readonly why: "unstamped" | "edited";
    };

/** The lines that say something: no stamp, no blank lines, no line-end spaces. */
const saidLines = (text: string): string =>
  (findIntegrityHeader(text)?.withoutHeader ?? text)
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line !== "")
    .join("\n");

/** Output of a release published as `vigiles`, unedited. It reads as unstamped elsewhere. */
function isOldOutput(text: string, hashOf: StampCheck["hashOf"]): boolean {
  const found = findLegacyIntegrityHeader(text);
  return found !== null && hashOf(found.withoutHeader) === found.hash;
}

/** What is at the target now, before `next` is written there. */
export function readReplaced(
  onDisk: string | undefined,
  next: string,
  hashOf: StampCheck["hashOf"],
): Replaced {
  if (onDisk === undefined) return { kind: "nothing" };
  const said = saidLines(onDisk);
  if (said === "" || said === saidLines(next)) return { kind: "own-output" };
  const stamp = stampIntegrity(onDisk, hashOf);
  switch (stamp.kind) {
    case "intact":
      return { kind: "own-output" };
    case "tampered":
      return { kind: "hand-text", text: onDisk, why: "edited" };
    case "unstamped":
      return isOldOutput(onDisk, hashOf)
        ? { kind: "own-output" }
        : { kind: "hand-text", text: onDisk, why: "unstamped" };
    default:
      return assertNever(stamp);
  }
}
