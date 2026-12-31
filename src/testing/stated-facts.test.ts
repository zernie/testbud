import { keys } from "remeda";
import { expect, it } from "vitest";

import { STATED_FACTS } from "./stated-facts.test-support.js";
import { sharedAgentSuite } from "./harnesses.test-support.js";

sharedAgentSuite("the facts its dialect states", ({ name, dialect }) => {
  // Guards: a fact claimed and not stated, or a closed hole still listed as open.
  it("are the ones the table calls stated", () => {
    const stated = keys(STATED_FACTS).filter(
      (fact) => dialect[fact] !== undefined,
    );
    expect(
      keys(STATED_FACTS).filter(
        (fact) => STATED_FACTS[fact][name] === "stated",
      ),
    ).toEqual(stated);
  });
});
