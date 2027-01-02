/**
 * The one reader of a shell word: what each way of writing a word reads as, and
 * that nobody else can take a word apart. Real bash judges generated words in
 * `shell-syntax-oracle.test.ts`; here are the cases bash cannot be asked about,
 * the second spelling and the words whose value depends on the run.
 */
import { describe, expect, test } from "vitest";

import {
  nodeType,
  parseShell,
  readWord,
  walk,
  type ShWord,
} from "./shell-syntax.js";

/** The words after the program name of a one-command line. */
function wordsOf(command: string): readonly ShWord[] {
  const parsed = parseShell(command);
  const found: ShWord[] = [];
  if (parsed.kind !== "ok") throw new Error(`does not parse: ${command}`);
  walk(parsed.file, (node) => {
    if (nodeType(node) === "CallExpr") found.push(...(node.Args ?? []));
    return true;
  });
  return found.slice(1);
}

const readFirst = (word: string) => readWord(wordsOf(`p ${word}`)[0]);

describe("a word is read once, in two spellings", () => {
  test.each([
    [String.raw`pu\sh`, "push", String.raw`pu\sh`],
    [String.raw`--fo\rce`, "--force", String.raw`--fo\rce`],
    [String.raw`$'\x70ush'`, "push", String.raw`\x70ush`],
    [`$"push"`, "push", "push"],
    [`pu""sh`, "push", "push"],
    [`''`, "", ""],
    // A bare Windows path is a path only as written.
    [
      String.raw`\\SERVER\share\secrets`,
      String.raw`\SERVERsharesecrets`,
      String.raw`\\SERVER\share\secrets`,
    ],
  ])("%s", (word, value, written) => {
    // Guards: an operation is read as bash reads it, a path in both spellings.
    expect(readFirst(word)).toEqual({ kind: "known", value, written });
  });

  test("$HOME reads as ~, quoted or not", () => {
    for (const word of ["$HOME/x", `"$HOME/x"`, `"\${HOME}"/x`, "~/x"])
      // Guards: a path under the home directory has one spelling to match.
      expect(readFirst(word), word).toMatchObject({ value: "~/x" });
  });

  test("a modified $HOME expansion is unknown", () => {
    expect(readFirst("${HOME:+$TOKEN}")).toEqual({
      kind: "unknown",
      prefix: "",
    });
  });

  test("a single-quoted $HOME is the text bash passes on", () => {
    expect(readFirst("'$HOME/x'")).toMatchObject({ value: "$HOME/x" });
  });

  test("a word that depends on the run is unknown, with what stood before it", () => {
    for (const word of ["$X", "$(ls)", '"$X"', "$((1))", "<(ls)"])
      // Guards: a value nobody knows is never reported as one.
      expect(readFirst(word), word).toEqual({ kind: "unknown", prefix: "" });
    expect(readFirst('TOKEN="$X"')).toEqual({
      kind: "unknown",
      prefix: "TOKEN=",
    });
  });

  test("the caller says what a parameter stands for", () => {
    const [word] = wordsOf('p "${DIR}"/x.sh');
    const expand = (name: string) => (name === "DIR" ? "hooks" : null);
    expect(readWord(word, expand)).toMatchObject({ value: "hooks/x.sh" });
    expect(readWord(word, () => null)).toMatchObject({ kind: "unknown" });
  });
});

test("a second reader does not compile: a word has no parts to read", () => {
  const [word] = wordsOf("p a");
  // Guards: every caller goes through readWord; `tsc` fails here if a word's
  // raw parts or text ever become reachable again.
  // @ts-expect-error a word's parts are private to shell-syntax.ts
  expect(word?.Parts).toBeDefined();
  // @ts-expect-error a word's raw text is private to shell-syntax.ts
  expect(word?.Value).toBeUndefined();
});
