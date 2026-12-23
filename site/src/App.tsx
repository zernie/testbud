import { Hero } from "@/components/sections/Hero";
import { DemoAudit } from "@/components/sections/DemoAudit";
import { Lint } from "@/components/sections/Lint";
import { Tests } from "@/components/sections/Tests";
import { Evals } from "@/components/sections/Evals";
import { Start } from "@/components/sections/Start";
import { Footer } from "@/components/Footer";

/**
 * The landing page, top to bottom: six sections in one pattern (the `Section`
 * component), each section headed by its command (test, eval, lint, audit), on
 * bands that alternate white and zinc-50; Evals alone is pale blue.
 *
 *   Hero       — three things: the headline, one sentence, `npx testbud audit`.
 *                Wide screens add, on the right, the real terminal output the
 *                command prints on a small broken setup; a phone goes straight on.
 *   Tests      — `#tests`: a deterministic hook test and its real failure.
 *   Evals      — `#evals`: one skill measured with and without it on a real
 *                model, the committed result, on the page's one blue band (blue = a real model runs here).
 *   Lint       — `#lint`: a rule your linter disabled, and a CLAUDE.md that grows.
 *   DemoAudit  — `#try`, last before Start: grade a public repo in the browser with the same
 *                engine; the input shows from the start, the featured repos are
 *                baked real reports, and one line points at `testbud lint` in CI.
 *   Start      — `#start`: the hero's command again, one sentence for your
 *                agent, and the questions people ask before running it.
 *
 * The footer is the one sitemap (guides by feature and by problem); no guide
 * list sits mid-page. Every command output on the page is captured from the
 * real CLI or read from a committed fixture; none is typed by hand.
 */
export function App() {
  return (
    <>
      <main className="min-h-screen">
        <Hero />
        <Tests />
        <Evals />
        <Lint />
        <DemoAudit />
        <Start />
      </main>
      <Footer />
    </>
  );
}
