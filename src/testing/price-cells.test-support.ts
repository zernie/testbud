/**
 * Test support: what one agent's audit and program say of one kind of finding
 * that costs points. `../planted-problems.real-agent.test.ts` is the table.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import { unique } from "remeda";
import { expect, it } from "vitest";

import type { TestableAdapter } from "../core/harness-test-spec.js";
import type { RuleSpec } from "../core/rule.js";
import { cleanupTmpDir } from "../core/test-utils.js";
import type { Weights } from "../core/weight-by-kind.js";
import { RULES, type ChargedKinds } from "../rules/index.js";
import type { PriceId } from "../rules/prices.js";
import { testOnAgent } from "./binaries.test-support.js";
import { reportDeductions } from "./graded.test-support.js";
import { healthyRepo, PLANTS } from "./planted-problems.test-support.js";
import type { Change, Proof } from "./price-proofs.test-support.js";
import type { Files } from "./setup-files.test-support.js";
import {
  readBy,
  repoOnDisk,
  scanUnder,
  type RepoOnDisk,
} from "./shared-repo.test-support.js";

/** One kind of one rule's findings, and the price its table gives it. */
export interface Charge {
  readonly rule: string;
  readonly kind: string;
  readonly price: PriceId;
}

/** What one agent's audit and program say of one charge. */
export type Cell = (charge: Charge) => (adapter: TestableAdapter) => void;

/** One row: a `suite` with a cell for every agent. */
export type Row = (charge: Charge) => void;

/** A row for every kind that may cost points: a new one does not compile without. */
type Rows = {
  readonly [R in keyof ChargedKinds]: {
    readonly [K in ChargedKinds[R]]: Row;
  };
};

const weightsOf = (rule: string): Weights<PriceId> =>
  RULES.find((r) => r.id === rule)?.weights ?? "free";

function chargeOf(rule: string, kind: string): Charge {
  const weights = weightsOf(rule);
  const price = weights === "free" ? undefined : weights[kind]?.price;
  if (price === undefined) throw new Error(`${rule} does not charge ${kind}`);
  return { rule, kind, price };
}

/** The body that runs every row, with the price its rule's table gives the kind. */
export const eachChargedKind = (rows: Rows) => (): void => {
  const table: Readonly<Record<string, Readonly<Record<string, Row>>>> = rows;
  for (const [rule, kinds] of Object.entries(table))
    for (const [kind, row] of Object.entries(kinds)) row(chargeOf(rule, kind));
};

/** The kinds that cost points in a scan, as `<rule> <kind>`. */
const kindsIn = (scan: ReturnType<typeof scanUnder>): readonly string[] =>
  unique(
    RULES.flatMap((rule: RuleSpec) =>
      rule.runs !== "per-plugin"
        ? []
        : rule.findings(scan, undefined).flatMap((f) => {
            const kind = f.kind === "finding" ? (f.weighedAs ?? "") : "";
            return rule.weights !== "free" &&
              rule.weights[kind]?.price !== undefined
              ? [`${rule.id} ${kind}`]
              : [];
          }),
    ),
  );

/** What the audit charges for a repository: its prices, and the kinds behind them. */
function charged(adapter: TestableAdapter, repo: RepoOnDisk) {
  const dir = repoOnDisk(repo);
  try {
    const scan = scanUnder(dir, [readBy(adapter)]);
    return {
      prices: reportDeductions(scan).map((d) => d.id),
      kinds: kindsIn(scan),
    };
  } finally {
    cleanupTmpDir(dir);
  }
}

const NOTHING = { prices: [], kinds: [] };
const asCharged = ({ rule, kind, price }: Charge) => ({
  prices: [price],
  kinds: [`${rule} ${kind}`],
});

/** The repository the grid plants for this price, in another shape when given. */
function plantedRepo(
  price: PriceId,
  adapter: TestableAdapter,
  from: Change = (repo) => repo,
): Files {
  return from({ ...healthyRepo(adapter), ...PLANTS[price](adapter) }, adapter);
}

/** Several programs start at once, on a machine that may be busy. */
const PATIENTLY = { timeout: 90_000 };

/** One proof: the audit tells the two repositories apart, and so does the program. */
function proveOne(
  charge: Charge,
  adapter: TestableAdapter,
  { shape, links = {}, fix, ask, broken = "does nothing" }: Proof,
): void {
  const title = shape?.title ?? "the planted file";
  const wrong = plantedRepo(charge.price, adapter, shape?.from);
  const right = fix(wrong, adapter);
  it(`${title} is charged, and not once corrected`, () => {
    // Guards: another kind of the same price charged in place of this one.
    expect(charged(adapter, { files: wrong, links })).toEqual(
      asCharged(charge),
    );
    expect(charged(adapter, { files: right })).toEqual(NOTHING);
  });
  const run = testOnAgent(adapter.runtime);
  run(`${title} ${broken}`, PATIENTLY, async () => {
    expect(await ask(adapter, wrong, links)).toBe(broken);
  });
  // Guards: a session where nothing ever works, which proves any charge.
  run(`${title} works once corrected`, PATIENTLY, async () => {
    expect(await ask(adapter, right)).toBe("works");
  });
}

/** Run here. */
export const proven =
  (...proofs: readonly [Proof, ...(readonly Proof[])]): Cell =>
  (charge) =>
  (adapter) => {
    for (const proof of proofs) proveOne(charge, adapter, proof);
  };

/** Held by another file, which runs the program on this mistake and on a control. */
export const heldBy =
  (file: string, from?: Change): Cell =>
  (charge) =>
  (adapter) => {
    it(`is charged, and ${file} holds it`, () => {
      const files = plantedRepo(charge.price, adapter, from);
      expect(charged(adapter, { files })).toEqual(asCharged(charge));
      expect(existsSync(join(import.meta.dirname, "..", file))).toBe(true);
    });
  };

/** The same, for a file in the agent's own folder. */
export const heldByItsOwn =
  (name: string, from?: Change): Cell =>
  (charge) =>
  (adapter) => {
    const file = `adapters/${adapter.name}/${name}.real-agent.test.ts`;
    heldBy(file, from)(charge)(adapter);
  };

/** The audit takes no points here for this kind, so there is nothing to prove. */
export const notCharged =
  (from?: Change): Cell =>
  ({ rule, kind, price }) =>
  (adapter) => {
    it("costs nothing, so it needs no proof", () => {
      const files = plantedRepo(price, adapter, from);
      expect(charged(adapter, { files }).kinds).not.toContain(
        `${rule} ${kind}`,
      );
    });
  };
