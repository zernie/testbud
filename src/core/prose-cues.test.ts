/**
 * `proseCue` — each class of prose that says a path is not a pointer to an
 * existing file fires on its words, and its clean twin, the same path in a
 * plain sentence, stays a pointer.
 */
import { describe, it, expect } from "vitest";

import {
  introducesIllustration,
  proseCue,
  proseWords,
  sentenceWords,
  type ProseContext,
} from "./prose-cues.js";

/** A context for a reference at the end of `before`, in a block of `before` + `after`. */
function at(before: string, after = "", lead = ""): ProseContext {
  const b = proseWords(before);
  return {
    block: [...b, ...proseWords(after)],
    before: b,
    lead: proseWords(lead),
  };
}

describe("proseWords", () => {
  it("lowercases, keeps e.g and hyphenated words, drops punctuation", () => {
    // Guards: the tokenizer the word lists are written against.
    expect(proseWords("Examples (e.g., a root-level): don't")).toEqual([
      "examples",
      "e.g",
      "a",
      "root-level",
      "don't",
    ]);
  });
});

describe("sentenceWords", () => {
  it("marks each sentence end with an empty word, an abbreviation's dot aside", () => {
    // Guards: the sentence boundary the foreign cue is scoped by.
    expect(sentenceWords("It ends. Next, e.g. this one! Last")).toEqual([
      "it",
      "ends",
      "",
      "next",
      "e.g",
      "this",
      "one",
      "",
      "last",
    ]);
  });
});

describe("proseCue — fires", () => {
  const cases: readonly (readonly [string, ProseContext, string])[] = [
    [
      "example word in the block",
      at("- **Examples**: ", " for financial schemas"),
      "example",
    ],
    ["e.g. in the block", at("In your file (e.g., ", ")"), "example"],
    ["such as, a phrase", at("a config file such as ", ""), "example"],
    [
      "an example lead-in over a list",
      at(
        "2. A ",
        " script would help",
        "Example: when building a skill, the analysis shows:",
      ),
      "example",
    ],
    [
      "deleted, anywhere in the block",
      at("", " and the ledger are both deleted"),
      "gone",
    ],
    ["no longer", at("an older ", " directory; it no longer exists"), "gone"],
    ["gone", at("old advice about ", ". It is gone;"), "gone"],
    ["if present", at("", ", if present"), "conditional"],
    [
      "when that file exists",
      at("defaults to the tag in ", " when that file exists"),
      "conditional",
    ],
    ["coming soon", at("being formalized in ", " (coming soon)"), "future"],
    ["never commit", at("Never commit the plan or ", ""), "uncommitted"],
    ["add as the direct verb", at("Then add ", " and/or more"), "to-create"],
    [
      "add over a modifier",
      at("add a root-level ", " with tables"),
      "to-create",
    ],
  ];
  it.each(cases)("%s", (_, ctx, cue) => {
    // Guards: each word list is wired to its own class.
    expect(proseCue(ctx, "code")).toBe(cue);
  });
});

describe("proseCue — stays silent", () => {
  const plain: readonly (readonly [string, ProseContext])[] = [
    ["a plain pointer", at("Read the guide in ", " before you start.")],
    ["add with the file as the container", at("Add a row to ", ".")],
    [
      "add too far before the span",
      at("add the id when it is offered. Read the list from ", ""),
    ],
    [
      "when present without if",
      at("enforces that the field, when present, is set in ", ""),
    ],
    ["a lead-in that is no example", at("1. Run ", "", "Steps:")],
    ["such alone, as alone", at("such a file lives in ", " as configured")],
  ];
  it.each(plain)("%s", (_, ctx) => {
    // Guards: the twin of each class — a real pointer keeps its finding.
    expect(proseCue(ctx, "code")).toBeNull();
  });

  it("an example word does not silence a link", () => {
    // Guards: a link is the author's explicit pointer even inside an example.
    expect(proseCue(at("for example the ", " skill"), "link")).toBeNull();
  });

  it("a gone word silences a link too", () => {
    expect(proseCue(at("the old ", " was removed"), "link")).toBe("gone");
  });
});

/** A context whose sentence is `before` + `after`, the reference between, `before` standing right next to it. */
function said(before: string, after = ""): ProseContext {
  const ctx = at(before, after);
  return { ...ctx, sentence: ctx.block, adjacent: before };
}

describe("proseCue — another project's tree", () => {
  const foreign: readonly (readonly [string, ProseContext])[] = [
    ["a name's possessive right before", said("cursor offset: Formatly's ")],
    [
      "inside the installed package",
      said("Read ", " inside that installed package first"),
    ],
    ["in the <x> package", said("Read ", " in the kitbox package")],
    [
      "in the `x` package",
      {
        ...said("Read "),
        sentence: ["read", "`", "in", "the", "`", "package"],
      },
    ],
    ["upstream", said("The schema mirrors upstream ", "")],
    ["node_modules", said("Under node_modules/x, read ", "")],
    [
      "another repository",
      said("which live in the deploy_tools repository under ", ""),
    ],
    [
      "another repo, after the span",
      said("documented in ", " (widget/core repo)"),
    ],
    ["a name's repo", said("See Formatly's repo: ", "")],
    ["a name's source", said("In Formatly's source, ", " does it")],
  ];
  it.each(foreign)("%s", (_, ctx) => {
    // Guards: each cue word of another project's tree silences its code span.
    expect(proseCue(ctx, "code")).toBe("foreign");
  });
});

describe("proseCue — this project's own tree", () => {
  const own: readonly (readonly [string, ProseContext])[] = [
    ["a code span's possessive (a folder here)", said("from `apps/fmt`'s ")],
    ["a lowercase possessive", said("update the provider's ", "")],
    ["this repository", said("In this repository, see ", "")],
    ["the repo root", said("At the repo root, edit ", "")],
    ["this repo's own", said("This repo's ", " holds it")],
    ["the project's source", said("The project's source is in ", "")],
    ["in the same package", said("Read ", " in the same package")],
    ["the package alone", said("The package ships ", "")],
    ["in the package", said("files included in the package build: ", "")],
  ];
  it.each(own)("the clean twin: %s", (_, ctx) => {
    // Guards: a sentence about this project keeps its pointer.
    expect(proseCue(ctx, "code")).toBeNull();
  });

  it("a cue in another sentence of the block silences nothing", () => {
    // Guards: the foreign cue reads the sentence, not the paragraph ("comes from upstream. See `x`").
    const ctx = { ...at("comes from upstream. See ", ""), sentence: ["see"] };
    expect(proseCue(ctx, "code")).toBeNull();
  });

  it("a link keeps its pointer in a foreign sentence", () => {
    // Guards: a link is the author's explicit pointer into this repository.
    expect(proseCue(said("Formatly's "), "link")).toBeNull();
  });
});

describe("introducesIllustration", () => {
  it("a create verb, an example word or a look-like before a drawing", () => {
    // Guards: each class that makes a tree drawing illustrative.
    expect(
      [
        "Create the following structure:",
        "For example, a package might hold:",
        "The result looks like:",
        "The old layout, now removed:",
      ].map((t) => introducesIllustration(proseWords(t))),
    ).toEqual([true, true, true, true]);
  });

  it("the clean twin: a plain lead-in describes this repository", () => {
    // Guards: a drawing introduced as the layout is read.
    expect(introducesIllustration(proseWords("The layout of src/:"))).toBe(
      false,
    );
  });
});
