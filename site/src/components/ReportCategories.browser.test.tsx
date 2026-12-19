/**
 * The caption under each category ring. A category with no score carries the
 * reason it has none, not findings: the terminal prints `n/a` beside that
 * reason, so the report must not count it as a finding.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { Report, SAMPLE, type AuditReport } from "@testbud/report-view";
import { printedLabelOf } from "@engine/score-core";

afterEach(cleanup);

/** The graded ring holding Truthfulness, Structure and Triggering, by its printed name. */
const INTEGRITY = printedLabelOf("Truthfulness");

type Ring = AuditReport["score"]["categories"][number];

/** SAMPLE with the Integrity ring's three rings set to `patch` by key. */
function withIntegrity(
  patch: Partial<Record<Ring["key"], Partial<Ring>>>,
): AuditReport {
  return {
    ...SAMPLE,
    score: {
      ...SAMPLE.score,
      categories: SAMPLE.score.categories.map((c) => ({
        ...c,
        ...patch[c.key],
      })),
    },
  };
}

const clean = { score: 100, findings: [] };

/** The ring item labelled `name` (its name sits under the ring). */
function ring(name: string): HTMLElement {
  const label = screen
    .getAllByText(name, { exact: true })
    .find((el) => el.closest("li"));
  const li = label?.closest("li");
  if (!(li instanceof HTMLElement)) throw new Error(`no ring for ${name}`);
  return li;
}

describe("the graded rings are the printed rings", () => {
  it("Integrity's number is 100 minus what its rings charge", () => {
    render(
      <Report
        data={withIntegrity({
          Truthfulness: { score: 92, findings: ["a"] },
          Structure: { score: 90, findings: ["b"] },
          Triggering: clean,
        })}
      />,
    );
    // Guards: the report grouping rings another way than the terminal, whose
    // Integrity row is the summed charge (R3), never an average or a minimum.
    expect(within(ring(INTEGRITY)).getByText("82")).toBeTruthy();
    expect(within(ring(INTEGRITY)).getByText("2 findings")).toBeTruthy();
    // Guards: a member ring drawn as a graded ring of its own.
    expect(screen.queryByText("Truthfulness", { exact: true })).toBeNull();
  });

  it("a printed ring none of whose rings has a score is not scored", () => {
    const none = {
      score: null,
      findings: ["no skill read — nothing whose triggering could be scored"],
    };
    render(
      <Report
        data={withIntegrity({
          Truthfulness: none,
          Structure: none,
          Triggering: none,
        })}
      />,
    );
    // Guards: the reason for n/a counted as "1 finding" while the terminal
    // printed it as a note beside n/a.
    expect(within(ring(INTEGRITY)).getByText("not scored")).toBeTruthy();
    expect(within(ring(INTEGRITY)).queryByText(/finding/)).toBeNull();
  });
});

describe("What was flagged keeps a ring's reason for n/a apart", () => {
  it("a not-scored ring's line says it does not change the grade", () => {
    const why = "the reason this ring has no number";
    render(
      <Report
        data={withIntegrity({
          Truthfulness: { score: 92, findings: ["a graded finding"] },
          Structure: clean,
          Triggering: { score: null, findings: [why] },
        })}
      />,
    );
    const list = screen.getByText("What was flagged").parentElement;
    if (list === null) throw new Error("no flagged list");
    const item = within(list).getByText(why).closest("li");
    if (item === null) throw new Error("no item for the n/a reason");
    // Guards: the reason a ring is not scored listed as a flag that costs
    // points, beside the ring's real findings.
    expect(within(item).getByText(/doesn't change your grade/)).toBeTruthy();
    const graded = within(list).getByText("a graded finding").closest("li");
    if (graded === null) throw new Error("no item for the graded finding");
    expect(within(graded).queryByText(/doesn't change your grade/)).toBeNull();
  });
});

describe("What was flagged keeps every category", () => {
  it("a ring whose findings all sit under Do these first still has a row", () => {
    const safety = SAMPLE.score.categories.find((c) => c.key === "Safety");
    if (safety === undefined) throw new Error("SAMPLE has no Safety ring");
    const data: AuditReport = {
      ...SAMPLE,
      score: {
        ...SAMPLE.score,
        categories: SAMPLE.score.categories.map((c) =>
          c.key === "Safety"
            ? { ...c, score: 86, findings: ["2 of 15 units can run commands"] }
            : c,
        ),
      },
    };
    render(<Report data={data} />);
    const list = screen.getByText("What was flagged").parentElement;
    if (list === null) throw new Error("no flagged list");
    // Guards: #1094, the Safety row vanishing once its findings moved to the to-do list.
    expect(within(list).getByText("Safety")).toBeTruthy();
    expect(
      within(list).getByText(/Listed under “Do these first”/),
    ).toBeTruthy();
  });
});
