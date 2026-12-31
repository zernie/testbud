/**
 * The public table of what testbud covers has a row for every surface an
 * adapter can declare, and a column for every harness testbud ships.
 *
 * Each harness's Test column is held to real runs beside its adapter
 * (`src/adapters/<harness>/surface-delivery.real-agent.test.ts`).
 */
import { expect, test } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import {
  LAYOUT_ROWS,
  SURFACE_ROWS,
  surfaceTable,
} from "./testing/surface-matrix.test-support.js";

const slug = (title: string): string =>
  title.toLowerCase().replaceAll(" ", "-");

// Guards: a surface with a row in the code and none in the doc, or the reverse.
test("the table has exactly the rows the code names", () => {
  const [, ...body] = surfaceTable();
  const labels = Object.values(SURFACE_ROWS);
  const unknown = body.filter(
    (cells) => !labels.some((label) => cells[0]?.startsWith(label)),
  );
  const missing = labels.filter(
    (label) => !body.some((cells) => cells[0]?.startsWith(label)),
  );
  expect({ unknown, missing }).toEqual({ unknown: [], missing: [] });
});

// Guards: a third harness shipped with no column.
test("every registered harness has a Test and an Eval column", () => {
  const header = (surfaceTable()[0] ?? []).map(slug);
  for (const { name } of ADAPTERS)
    expect(header).toEqual(
      expect.arrayContaining([`${name}:-test`, `${name}:-eval`]),
    );
});

// Guards: an adapter that declares a surface its own layout map calls no row.
test("every field an adapter sets is mapped", () => {
  for (const { layout } of ADAPTERS)
    expect(Object.keys(LAYOUT_ROWS)).toEqual(
      expect.arrayContaining(Object.keys(layout)),
    );
});
