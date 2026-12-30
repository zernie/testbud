/**
 * What a list of sources refuses. Each `@ts-expect-error` is a mistake `tsc` stops, and
 * `tsc` also fails when one of them stops being an error.
 */
import { describe, expect, it } from "vitest";

import { sourcesOf } from "./agent-facts.test-support.js";
import { answerFrom } from "./mcp-tool-names.test-support.js";
import { skillAnswer } from "./skill-load-probe.test-support.js";

const ours = { kind: "judgement", why: "a test" } as const;
const asked = { kind: "observed", probe: "mcp-tool-names" } as const;
const sources = sourcesOf({ name: "x", old: 1, fact: 2 });

describe("the sources of an object's facts", () => {
  it("are one for each fact, or its name on the old list", () => {
    const whole = {
      grandfathered: ["old"],
      evidence: { fact: asked },
    } as const;
    expect(sources(whole)).toBe(whole);
  });

  it("do not compile otherwise", () => {
    const typed: { readonly fact?: number } = {};
    expect([
      // @ts-expect-error a fact with no source
      sources({ grandfathered: ["old"], evidence: {} }),
      // @ts-expect-error a proven fact still on the old list
      sources({ grandfathered: ["old", "fact"], evidence: { fact: asked } }),
      // @ts-expect-error a name on the old list that is no fact
      sources({ grandfathered: ["old", "gone"], evidence: { fact: ours } }),
      sources({
        grandfathered: ["old"],
        // @ts-expect-error a probe that does not exist
        evidence: { fact: { kind: "observed", probe: "no-such" } },
      }),
      sources({
        grandfathered: ["old"],
        // @ts-expect-error evidence with no reason
        evidence: { fact: { kind: "judgement" } },
      }),
      // @ts-expect-error an object typed so that a fact's absence goes unseen
      sourcesOf(typed),
    ]).toHaveLength(6);
  });
});

// Guards: a crashed or slow agent recorded as one that offers nothing.
describe("an answer", () => {
  it("is refused from a session where the user's own server did not show", () => {
    expect(() => answerFrom(["mcp__good__project0"])).toThrow(
      "answers nothing",
    );
  });

  it("is refused from a session where the whole skill did not show", () => {
    expect(() => skillAnswer(["no-header"])).toThrow("answers nothing");
  });
});
