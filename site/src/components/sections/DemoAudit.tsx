import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Check, Copy, Link2, Star, Lock } from "lucide-react";
import { band, TEXT, type AuditReport } from "@testbud/report-view";
import { Term } from "@/components/Term";
import { Section, SectionLink } from "@/components/Section";
import { AuditLines, plainText } from "@/components/AuditTerminal";
import { CachedBadge } from "@/components/CachedBadge";
import { normalizeSlug } from "@/lib/deeplink";
import { formatStars } from "@/demo/searchRepos";
import { RepoCombobox } from "./RepoCombobox";
import { track } from "@/lib/track";
import {
  fetchRepo,
  type FetchProgress,
  type FetchOutcome,
} from "@/demo/fetchRepo";
import { runAudit, type Graded } from "@/demo/runAudit";
import { loadShellParser } from "@/lib/module-shim";
import { readGrade, writeGrade, sweepGrades } from "@/demo/gradeCache";
import { cn } from "@/lib/utils";

import { FEATURED } from "@/demo/featured";

const AUDIT_CMD = "npx testbud audit";
const DOCS = "https://github.com/zernie/testbud/blob/main/docs";

/** Progressive, honest loading detail — every field is set by a resolved promise. */
type LoadingState = {
  treeCount: number | null;
  files: { done: number; of: number } | null;
};

/** The one thing on screen. A discriminated union — the frame renders off `k`. */
type View =
  | { k: "featured"; i: number }
  | { k: "loading"; slug: string; detail: LoadingState }
  // `cachedAt` (present iff served from a cache) drives the "graded N ago · re-grade"
  // provenance strip — only the two persistable kinds carry it (see gradeCache).
  | ({ k: "report"; slug: string; cachedAt?: number } & Graded)
  | { k: "empty"; slug: string; cachedAt?: number }
  | { k: "marketplace"; slug: string }
  | { k: "notfound"; slug: string }
  | { k: "ratelimit"; slug: string }
  | { k: "too-large"; slug: string }
  | { k: "error"; slug: string };

/** A terminal (cacheable) view — everything a completed run can settle to. */
type TerminalView = Exclude<View, { k: "featured" } | { k: "loading" }>;

/** The `owner/repo` shown in the frame header for any view. */
function headerSlug(view: View): string {
  return view.k === "featured" ? FEATURED[view.i].slug : view.slug;
}

/**
 * The full-report link. An example opens its baked report (`?example=`), so the
 * page shows what the terminal showed; a graded repo opens by `?repo=`, which the
 * page reads from the grade cache or grades again.
 */
function reportHref(view: View): string {
  const key = view.k === "featured" ? "example" : "repo";
  return `report/?${key}=${encodeURIComponent(headerSlug(view))}`;
}

/** Grade → band color token (matches the report's bands: A passing, B–D warn, F bad). */
/** The grade letter's colour: the report's own score band, as the CLI colours it. */
function gradeTone(score: AuditReport["score"]): string {
  return TEXT[band("overall" in score ? score.overall : null)];
}

// ---------------------------------------------------------------------------

/** The CLI screen a settled frame shows: the typed run's, or a baked chip's. */
function frameScreen(view: View): string {
  return view.k === "report"
    ? view.screen
    : FEATURED[(view as { i: number }).i].screen;
}

/** A quiet inline copy affordance for `npx testbud audit` (edge-state frames). */
function InlineCommand() {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    void navigator.clipboard?.writeText(AUDIT_CMD).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <button
      type="button"
      onClick={copy}
      className="inline-flex items-center gap-1.5 rounded-md border border-[#3f3f46] px-2 py-0.5 align-middle text-[#e4e4e7] transition-colors hover:border-[#a1a1aa]"
    >
      <span className="select-none t-mut">$</span>
      {AUDIT_CMD}
      {copied ? (
        <Check className="h-3.5 w-3.5 text-[#6fbf73]" aria-hidden />
      ) : (
        <Copy className="h-3.5 w-3.5 text-[#a1a1aa]" aria-hidden />
      )}
    </button>
  );
}

/** The honest step log — three lines, each backed by a real awaited request. */
function StepLog({ detail }: { detail: LoadingState }) {
  const { treeCount, files } = detail;
  const filesDone = files !== null && files.done >= files.of;
  return (
    <div>
      <div className="t-ok">
        {treeCount === null ? (
          <span className="t-mut">→ fetching repo tree…</span>
        ) : (
          `✓ repo tree: ${treeCount} files`
        )}
      </div>
      {files !== null && (
        <>
          <div className={filesDone ? "t-ok" : "t-mut"}>
            {filesDone
              ? `✓ read ${files.of} harness file${files.of === 1 ? "" : "s"}`
              : `→ reading harness files (${files.done} of ${files.of})…`}
          </div>
          {files.of > 0 && (
            <div
              className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[#3f3f46]"
              role="progressbar"
              aria-valuenow={files.done}
              aria-valuemin={0}
              aria-valuemax={files.of}
            >
              <div
                className="h-full rounded-full bg-[#6fbf73] transition-[width] duration-300 ease-out"
                style={{
                  width: `${Math.round((files.done / files.of) * 100)}%`,
                }}
              />
            </div>
          )}
        </>
      )}
      {filesDone && (
        <div className="t-mut">→ running deterministic checks…</div>
      )}
    </div>
  );
}

/** One in-frame edge state — same frame + header, terminal-toned body, own CTA. */
function EdgeState({ view }: { view: TerminalView }) {
  const slug = <span className="text-[#e4e4e7]">{view.slug}</span>;
  let body: ReactNode = null;
  if (view.k === "empty") {
    body = (
      <>
        <p>
          <strong>{slug} has no Claude Code setup.</strong> It has no CLAUDE.md
          or .claude/ folder, so the browser demo has nothing to grade.
        </p>
        <p className="mt-3">
          The browser demo reads Claude Code files only. For Codex (AGENTS.md or
          .codex/), run the CLI in the repo: <InlineCommand />
        </p>
        <p className="mt-3">
          Or pick one of the graded examples, such as{" "}
          <span className="text-[#e4e4e7]">obra/superpowers</span>.
        </p>
      </>
    );
  } else if (view.k === "marketplace") {
    body = (
      <>
        <p>
          <strong>{slug} is a plugin marketplace.</strong> It lists many
          plugins, and the browser demo grades one plugin at a time.
        </p>
        <p className="mt-3">
          The CLI grades every plugin in a marketplace and ranks them:{" "}
          <InlineCommand />
        </p>
        <p className="mt-3">
          Or pick one of the graded examples, such as{" "}
          <span className="text-[#e4e4e7]">obra/superpowers</span>.
        </p>
      </>
    );
  } else if (view.k === "notfound") {
    body = (
      <p>
        <strong>Couldn&apos;t read {slug}.</strong> It does not exist or is
        private, and the browser demo can only fetch public repos. The CLI reads
        your local copy instead, and your files stay on your machine:{" "}
        <InlineCommand />
      </p>
    );
  } else if (view.k === "ratelimit") {
    body = (
      <p>
        <strong>GitHub&apos;s limit for anonymous requests is reached.</strong>{" "}
        GitHub allows 60 requests an hour per IP address. The example reports
        still work, and the CLI reads your disk without the API:{" "}
        <InlineCommand />
      </p>
    );
  } else if (view.k === "too-large") {
    body = (
      <p>
        <strong>{slug} is too large for the browser demo.</strong> GitHub cuts
        the file list short for very big repos, so a grade here could miss
        files. The CLI reads your local copy in full: <InlineCommand />
      </p>
    );
  } else {
    body = (
      <p>
        <strong>Couldn&apos;t reach GitHub</strong> for {slug}. Check your
        connection and try again, or run it on your machine: <InlineCommand />
      </p>
    );
  }
  return (
    <div className="t-mut [&_strong]:font-normal [&_strong]:text-[#e4e4e7]">
      {body}
    </div>
  );
}

// ---------------------------------------------------------------------------

/**
 * `#try`, the page's second section: the repo input, the featured examples, and
 * the result terminal. First paint is instant and makes no request: the default
 * view is a baked featured grade, and the input looks nothing up until typed in.
 */
export function DemoAudit() {
  const [view, setView] = useState<View>({ k: "featured", i: 0 });
  const [loadingVisible, setLoadingVisible] = useState(false);
  // The repo input waits behind one opt-in click; a shared `?repo=` link opens
  // it on mount (below), since that visitor came to grade a repo.
  const [ownRepo, setOwnRepo] = useState<"closed" | "linked" | "clicked">(
    "closed",
  );
  // L1 — session cache: a repo audited once re-shows instantly (no re-fetch). Holds
  // all stable outcomes; `gradedAt` lets even a memory hit show honest age. The
  // persistent L2 (gradeCache, idb-keyval) sits under it for cross-reload/deep-link.
  const cache = useRef(
    new Map<string, { view: TerminalView; gradedAt: number }>(),
  );
  // Ignore stale async: only the latest run may commit.
  const runId = useRef(0);
  // The last frame with real content — kept on screen during the <200ms
  // loading-suppression window so a fast run never flashes a skeleton.
  const prevFrame = useRef<View>({ k: "featured", i: 0 });
  const abort = useRef<AbortController | null>(null);
  const suppressTimer = useRef<number | null>(null);

  const run = useCallback((slug: string, opts?: { force?: boolean }): void => {
    // Analytics carries the OUTCOME kind only — never the typed slug: the demo
    // promises nothing leaves the browser but GitHub requests, and a typed slug
    // would leak a private/sensitive repo name (which resolves to 404) to Plausible.
    track(opts?.force ? "demo_regrade" : "demo_typed_submit");
    const id = ++runId.current;
    abort.current?.abort();

    const showCached = (
      view: TerminalView,
      gradedAt: number,
      via: "memory" | "persistent",
    ): void => {
      const v = withCachedAt(view, gradedAt);
      prevFrame.current = v;
      setView(v);
      syncUrl(v);
      track(`demo_run_${runKind(view)}`, { cached: via });
    };

    // L1 (memory) — sync, instant. `force` skips both cache layers.
    if (!opts?.force) {
      const hit = cache.current.get(slug);
      if (hit) {
        showCached(hit.view, hit.gradedAt, "memory");
        return;
      }
    }

    const controller = new AbortController();
    abort.current = controller;
    setView({ k: "loading", slug, detail: { treeCount: null, files: null } });
    // Suppress the step log for ~200ms so a tiny/cached repo goes straight to
    // the report with no skeleton flash (an L2 read resolves well inside it).
    setLoadingVisible(false);
    if (suppressTimer.current) window.clearTimeout(suppressTimer.current);
    suppressTimer.current = window.setTimeout(() => {
      if (runId.current === id) setLoadingVisible(true);
    }, 200);

    const onProgress = (p: FetchProgress): void => {
      if (runId.current !== id) return;
      setView((v) =>
        v.k === "loading"
          ? {
              ...v,
              detail:
                p.phase === "tree"
                  ? {
                      treeCount: p.treeCount,
                      files: { done: 0, of: p.harnessCount },
                    }
                  : { ...v.detail, files: { done: p.done, of: p.of } },
            }
          : v,
      );
    };

    const fetchAndGrade = (): void => {
      // The shell parser compiles while the repo downloads; the engine needs it
      // before it grades (site/src/lib/module-shim.ts).
      void Promise.all([
        fetchRepo(slug, onProgress, controller.signal),
        loadShellParser().then(
          () => true,
          () => false,
        ),
      ]).then(([outcome, parserReady]) => {
        if (runId.current !== id) return;
        const settled: TerminalView =
          parserReady || outcome.kind !== "ok"
            ? settleOutcome(outcome, slug)
            : { k: "error", slug };
        const gradedAt = Date.now();
        // Cache only STABLE outcomes in L1 — a transient error/rate-limit must be
        // able to retry on the next submit, so the frame's "try again" works.
        if (isCacheable(settled))
          cache.current.set(slug, { view: settled, gradedAt });
        // Persist only the expensive, shareable, stable report/empty to L2 — never
        // notfound (a private repo name on disk) or a flippable/transient state.
        if (settled.k === "report") {
          void writeGrade({
            k: "report",
            slug,
            audit: settled.audit,
            screen: settled.screen,
          });
        } else if (settled.k === "empty") {
          void writeGrade({ k: "empty", slug });
        }
        prevFrame.current = settled;
        setView(settled);
        syncUrl(settled);
        track(`demo_run_${runKind(settled)}`);
      });
    };

    // L2 (persistent) — async, checked BEFORE the network. A hit renders with zero
    // GitHub requests. `force` bypasses it.
    if (opts?.force) {
      fetchAndGrade();
      return;
    }
    void readGrade(slug).then((hit) => {
      if (runId.current !== id) return; // a chip / newer submit superseded us
      if (hit) {
        cache.current.set(slug, { view: hit.view, gradedAt: hit.gradedAt }); // promote to L1
        if (suppressTimer.current) window.clearTimeout(suppressTimer.current);
        showCached(hit.view, hit.gradedAt, "persistent");
        return;
      }
      fetchAndGrade();
    });
  }, []);

  // Deep-link: on load with ?repo=owner/repo, open the input and auto-run it
  // (L1→L2→network). In an effect, never while rendering: the page is prerendered
  // without a query string, and the first render must match that markup. Also
  // sweep expired / old-namespace persistent entries once per mount.
  useEffect(() => {
    void sweepGrades();
    const param = new URLSearchParams(window.location.search).get("repo");
    if (param !== null) setOwnRepo("linked");
    const slug = param ? normalizeSlug(param) : null;
    if (slug) run(slug);
    // run is stable (useCallback []) — mount-only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickChip = (i: number): void => {
    // Instant baked report — no loading, leaves input text in place.
    ++runId.current;
    abort.current?.abort();
    setLoadingVisible(false);
    const v: View = { k: "featured", i };
    setView(v);
    prevFrame.current = v;
    track("demo_chip", { slug: FEATURED[i].slug });
  };

  // What to render in the frame: during the suppression window keep the prior
  // frame; otherwise render the current view.
  const frameView: View =
    view.k === "loading" && !loadingVisible ? prevFrame.current : view;
  const isEdge =
    frameView.k === "empty" ||
    frameView.k === "marketplace" ||
    frameView.k === "notfound" ||
    frameView.k === "ratelimit" ||
    frameView.k === "too-large" ||
    frameView.k === "error";
  // Share only a REAL fetched report — never a baked featured chip. A share link
  // can only carry a `?repo=` slug that RE-FETCHES on open, so it can't reproduce a
  // baked example (and some featured slugs aren't a fetchable owner/repo, e.g.
  // `oh-my-claudecode`, or are too large to grade in-browser). A typed/opened report
  // always came from a live fetch, so its share link reproduces faithfully.
  const canShare = frameView.k === "report";

  const screen =
    isEdge || frameView.k === "loading" ? null : frameScreen(frameView);
  const label =
    frameView.k === "featured"
      ? "example"
      : frameView.k === "report"
        ? "your repo"
        : "";
  // The label leads: a phone truncates the end of the title, and "example"
  // versus "your repo" is the part that must never be cut.
  const title = label
    ? `${label} · ${headerSlug(frameView)}`
    : headerSlug(frameView);

  const intro = (
    <div className="min-w-0 [grid-area:intro]">
      {ownRepo === "closed" ? (
        <button
          type="button"
          onClick={() => setOwnRepo("clicked")}
          className="text-[15px] font-medium text-foreground underline decoration-zinc-300 underline-offset-4 transition-colors hover:decoration-zinc-900"
        >
          Grade your own public repo →
        </button>
      ) : (
        <RepoCombobox onSubmit={run} autoFocus={ownRepo === "clicked"} />
      )}
    </div>
  );

  const examples = (
    <div className="min-w-0 [grid-area:examples]">
      <p className="mb-3 text-[15px] font-medium text-foreground/80">
        Or try an example:
      </p>
      <ul className="text-[15px]">
        {FEATURED.map((f, i) => {
          const active = frameView.k === "featured" && frameView.i === i;
          // A featured repo with nothing testbud checks has no letter.
          const grade = f.report.score.grade ?? "—";
          const starCount = f.stars;
          return (
            <li key={f.slug}>
              <button
                type="button"
                onClick={() => pickChip(i)}
                aria-pressed={active}
                className={cn(
                  "-ml-3 flex w-[calc(100%+0.75rem)] items-center gap-3 border-l-2 border-transparent py-2.5 pl-2.5 text-left text-foreground/75 transition-colors hover:text-foreground",
                  active && "border-foreground bg-white text-foreground",
                )}
              >
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate font-mono text-[14.5px]",
                    active && "font-medium",
                  )}
                >
                  <span title={f.slug}>{f.slug}</span>
                </span>
                {starCount !== undefined && (
                  <span
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground"
                    aria-label={`${String(starCount.stars)} GitHub stars on ${starCount.at}`}
                    title={`GitHub stars on ${starCount.at}`}
                  >
                    <Star className="h-3 w-3" aria-hidden />
                    {formatStars(starCount.stars)}
                  </span>
                )}
                <span
                  className={cn(
                    "w-5 text-right font-display text-lg font-bold",
                    gradeTone(f.report.score),
                  )}
                  aria-label={`grade ${grade}`}
                >
                  {grade}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );

  // What the browser cannot grade, and where the same checks run instead.
  const notes = (
    <div className="min-w-0 space-y-3 text-[15px] leading-[1.6] text-foreground/75 [grid-area:notes]">
      <p>
        <Lock className="mr-1.5 inline h-3.5 w-3.5 align-[-2px]" aria-hidden />
        For a private repo, run{" "}
        <code className="font-mono text-foreground">npx testbud audit</code> in
        its folder.
      </p>
      <p>
        The same checks fail CI:{" "}
        <code className="font-mono text-foreground">npx testbud lint</code>.{" "}
        <SectionLink href={`${DOCS}/github-action.md`}>
          Add it to CI →
        </SectionLink>
      </p>
    </div>
  );

  const result = (
    <div className="min-w-0 [grid-area:result]" data-report-frame>
      <Term
        title={title}
        copyText={screen !== null ? plainText(screen) : AUDIT_CMD}
        // Wide: as tall as the tallest example, so switching examples never
        // moves the page. A phone needs no floor: the result sits under the
        // examples, so only what is below it moves, and a floor is an empty card.
        className={cn(
          "min-[1000px]:min-h-[54rem]",
          screen !== null && "term-cli",
        )}
      >
        {frameView.k === "loading" ? (
          <StepLog detail={frameView.detail} />
        ) : isEdge ? (
          <EdgeState view={frameView as TerminalView} />
        ) : (
          screen !== null && <AuditLines screen={screen} />
        )}
      </Term>
      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
        {screen !== null && (
          <a
            href={reportHref(frameView)}
            className="text-[15px] font-medium text-foreground underline decoration-zinc-300 underline-offset-4 transition-colors hover:decoration-zinc-900"
          >
            Open the full report →
          </a>
        )}
        {cachedAtOf(frameView) !== undefined && (
          <CachedBadge
            gradedAt={cachedAtOf(frameView) as number}
            onRegrade={() => run(headerSlug(frameView), { force: true })}
          />
        )}
      </div>
      {canShare && <ShareRow slug={headerSlug(frameView)} />}
    </div>
  );

  return (
    <Section
      id="try"
      tint
      verb="audit"
      title="finds what is already broken."
      lead="The same checks as the CLI, run in your browser. Pick an example, or grade your own public repo."
    >
      {/* Phone: input, examples, the result right under them, then the notes.
          Wide: input, examples and notes on the left, the result beside them. */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 [grid-template-areas:'intro'_'examples'_'result'_'notes'] min-[1000px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] min-[1000px]:grid-rows-[auto_auto_1fr] min-[1000px]:gap-x-16 min-[1000px]:gap-y-8 min-[1000px]:[grid-template-areas:'intro_result'_'examples_result'_'notes_result']">
        {intro}
        {examples}
        {result}
        {notes}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------

/** A stable outcome worth caching — a transient failure must stay retryable. */
function isCacheable(v: TerminalView): boolean {
  return v.k !== "error" && v.k !== "ratelimit";
}

/** Map a fetch outcome to the terminal view it settles to (the live grade compute
 *  happens here for the ok case — the one real "running checks" step). */
function settleOutcome(outcome: FetchOutcome, slug: string): TerminalView {
  switch (outcome.kind) {
    case "ok":
      return { k: "report", slug, ...runAudit(outcome.files, slug) };
    case "no-harness":
      return { k: "empty", slug };
    case "marketplace":
      return { k: "marketplace", slug };
    case "not-found":
      return { k: "notfound", slug };
    case "rate-limit":
      return { k: "ratelimit", slug };
    case "too-large":
      return { k: "too-large", slug };
    case "error":
      return { k: "error", slug };
  }
}

/** Stamp cache provenance on the two kinds that carry it; pass others through. */
function withCachedAt(v: TerminalView, gradedAt: number): TerminalView {
  return v.k === "report" || v.k === "empty" ? { ...v, cachedAt: gradedAt } : v;
}

/** The `cachedAt` on the frame's report/empty view, if any (drives the badge). */
function cachedAtOf(v: View): number | undefined {
  return v.k === "report" || v.k === "empty" ? v.cachedAt : undefined;
}

/** The viral loop — a graded result is a shareable PUBLIC link
 *  (testbud.dev/?repo=owner/repo, which auto-runs on load). Make sharing a one-tap
 *  action: the native share sheet on mobile, copy-to-clipboard elsewhere. This is
 *  how a grade spreads — people share a repo's report, not a landing page. */
function ShareRow({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);
  const share = (): void => {
    const url = `${window.location.origin}${window.location.pathname}?repo=${encodeURIComponent(
      slug,
    )}#try`;
    const done = (): void => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    };
    const copy = (): void =>
      void navigator.clipboard?.writeText(url).then(done, () => undefined);
    const nav = navigator as Navigator & {
      share?: (d: { title?: string; url?: string }) => Promise<void>;
    };
    if (typeof nav.share === "function") {
      void nav.share({ title: `testbud grade: ${slug}`, url }).then(
        () => undefined,
        copy, // share cancelled/failed → fall back to copy
      );
    } else {
      copy();
    }
  };
  return (
    <div className="mt-6 flex flex-col items-center gap-2.5 text-center">
      <p className="text-sm text-muted-foreground">
        The link runs the audit again for whoever opens it, so they see the
        grade as it is that day.
      </p>
      <button
        type="button"
        onClick={share}
        className="inline-flex items-center gap-2 rounded-full border border-accent/40 bg-accent/5 px-5 py-2 text-sm font-medium text-foreground transition-colors hover:border-accent/70 hover:bg-accent/10"
      >
        {copied ? (
          <>
            <Check className="h-4 w-4 text-good" aria-hidden />
            <span className="text-good">Link copied</span>
          </>
        ) : (
          <>
            <Link2 className="h-4 w-4 text-accent" aria-hidden /> Share this
            grade
          </>
        )}
      </button>
    </div>
  );
}

/** The instrument suffix for a settled run. */
function runKind(
  v: TerminalView,
):
  | "ok"
  | "empty"
  | "marketplace"
  | "notfound"
  | "ratelimit"
  | "too-large"
  | "error" {
  switch (v.k) {
    case "report":
      return "ok";
    case "empty":
      return "empty";
    case "marketplace":
      return "marketplace";
    case "notfound":
      return "notfound";
    case "ratelimit":
      return "ratelimit";
    case "too-large":
      return "too-large";
    case "error":
      return "error";
  }
}

/** Reflect a successfully-read repo in the URL (?repo=) so the result is shareable. */
function syncUrl(v: TerminalView): void {
  if (v.k !== "report" && v.k !== "empty") return;
  const url = new URL(window.location.href);
  url.searchParams.set("repo", v.slug);
  window.history.replaceState(null, "", url.toString());
}
