/**
 * The empty fixes section may call the structure clean only when the Structure
 * ring names nothing it left unchecked or unscored (#1376).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Report } from "@testbud/report-view";
import { FEATURED } from "@/demo/featured";

afterEach(cleanup);

/** A top-score report with no fixes, its Structure ring noting `notes`. */
function textOf(notes: readonly string[]): string {
  const [featured] = FEATURED;
  if (featured === undefined) throw new Error("no featured report");
  const { report } = featured;
  const { score } = report;
  if (score.grade === null) throw new Error("the featured report has no grade");
  const { container } = render(
    <Report
      data={{
        ...report,
        recommendations: [],
        verdict: { ...report.verdict, lead: null },
        score: {
          ...score,
          overall: 100,
          categories: score.categories.map((c) =>
            c.key === "Structure"
              ? { ...c, findings: [...notes], advisoryFindings: [...notes] }
              : { ...c, findings: [], advisoryFindings: [] },
          ),
        },
      }}
    />,
  );
  return container.textContent ?? "";
}

describe("the empty fixes section", () => {
  it("does not call the structure clean beside an unchecked note", () => {
    // Guards: a green "structure is clean" over lines the audit never read.
    expect(textOf(["2 hand-written hook lines not checked"])).not.toContain(
      "structure is clean",
    );
    cleanup();
    // Guards: the all-clear lost for a report with nothing to note.
    expect(textOf([])).toContain("structure is clean");
  });
});
