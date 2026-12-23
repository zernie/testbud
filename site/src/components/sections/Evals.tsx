import { RunExample, type Run } from "@/components/RunExample";
import { Section, SectionLink } from "@/components/Section";
import skillEval from "@/snippets/skill.eval.ts?raw";
import lock from "./__fixtures__/tdd-skill-works.json";

const REPO = "https://github.com/zernie/testbud/blob/main";

const EVAL: Run = {
  code: skillEval,
  cmd: "npx testbud eval tdd.eval.ts",
  // Two lines of the CLI's own print, from the committed lock: the bill and
  // the delta of the one field the snippet scores.
  output: `${lock.usage.billLine}\n${lock.deltaLine}`,
};

/** One arm: its name, its count, and the same share as a bar. */
function Arm({
  name,
  passed,
  runs,
  strong = false,
}: {
  name: string;
  passed: number;
  runs: number;
  strong?: boolean;
}) {
  return (
    <div className="border-t border-black/10 py-5">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-[17px]">{name}</span>
        <span
          className={`text-4xl font-bold tracking-tight tabular-nums sm:text-5xl ${strong ? "text-blue-700" : ""}`}
        >
          {passed} of {runs}
        </span>
      </div>
      <div aria-hidden className="mt-3 h-2 rounded-full bg-black/10">
        <div
          className="h-2 rounded-full bg-blue-700"
          style={{ width: `${String((passed / runs) * 100)}%` }}
        />
      </div>
    </div>
  );
}

/** `#evals`: the real-model tier, one skill measured with and without it. */
export function Evals() {
  return (
    <Section
      id="evals"
      blue
      verb="eval"
      title="measures whether your skill works."
      lead="Run the same tasks on a real model with the skill and without it, and count how often Claude does the right thing. Works for a line in CLAUDE.md too."
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 min-[1000px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] min-[1000px]:gap-16">
        <div className="min-w-0">
          <p className="mb-3 text-sm text-muted-foreground">
            Did Claude write the test before the code?
          </p>
          <Arm name="Without the TDD skill" {...lock.without} />
          <Arm name="With the TDD skill" {...lock.with} strong />
          <p className="border-t border-black/10 pt-5 text-[15px] leading-[1.6] text-muted-foreground">
            A skill can only help when it loads. Here it loaded in{" "}
            {lock.fired.passed} of {lock.fired.runs} runs, and an eval counts
            that too.
          </p>
        </div>
        <div className="min-w-0">
          <p className="mb-3 text-sm text-muted-foreground">
            Example: the TDD skill from superpowers, {lock.usage.runs} runs
          </p>
          <RunExample run={EVAL} />
          <div className="mt-5 flex flex-wrap gap-x-8 gap-y-3">
            <SectionLink href={`${REPO}/docs/evals.md`}>
              How evals work →
            </SectionLink>
            <SectionLink
              href={`${REPO}/examples/evals/tdd-skill-works.eval.ts`}
            >
              The full eval →
            </SectionLink>
          </div>
        </div>
      </div>
    </Section>
  );
}
