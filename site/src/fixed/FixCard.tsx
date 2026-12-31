import { Star } from "lucide-react";
import { issueUrl, pullUrl, shortDate, shortStars, type Fix } from "./fixes";

const STATE = { merged: "Merged", open: "Open", closed: "Closed" } as const;

/**
 * One fix, led by the project: its name, its stars, what the fix does, then where it stands.
 * The whole card opens the pull request, except the link to a public report. `showCheck` adds how
 * the fix was checked (`/fixed/` only).
 */
export function FixCard({
  fix,
  showCheck = false,
}: {
  fix: Fix;
  showCheck?: boolean;
}) {
  const [owner, name] = fix.repo.split("/");
  const merged = fix.state === "merged";
  return (
    <li className="relative flex flex-col rounded-2xl border bg-white p-6 transition-colors hover:border-zinc-400">
      <p className="text-sm text-muted-foreground">{owner}</p>
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="min-w-0 break-words text-2xl font-bold tracking-tight">
          <a
            href={pullUrl(fix)}
            target="_blank"
            rel="noopener noreferrer"
            className="after:absolute after:inset-0 after:rounded-2xl"
          >
            {fix.name ?? name}
          </a>
        </h3>
        <p className="flex shrink-0 items-center gap-1.5 text-base font-semibold">
          <Star
            aria-hidden="true"
            className="h-4 w-4 fill-amber-400 text-amber-400"
          />
          {shortStars(fix.stars)}
          <span className="sr-only"> GitHub stars</span>
        </p>
      </div>
      <p className="mt-4 text-[15px] leading-relaxed text-foreground/80">
        {fix.what}
      </p>
      {showCheck ? (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Checked: {fix.checked}
        </p>
      ) : null}
      <p className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 pt-5 text-sm">
        <span
          className={`rounded-full px-2.5 py-0.5 font-medium ${merged ? "bg-green-100 text-green-800" : "bg-muted text-muted-foreground"}`}
        >
          {STATE[fix.state]}
        </span>
        <span className="text-muted-foreground">
          {fix.state === "open" ? "sent " : ""}
          {shortDate(fix.date)}
        </span>
        {fix.reported?.issue !== undefined ? (
          <a
            href={issueUrl(fix, fix.reported.issue)}
            target="_blank"
            rel="noopener noreferrer"
            className="relative z-10 underline underline-offset-4 hover:text-foreground"
          >
            The report
          </a>
        ) : null}
        {fix.foundWithTestbud ? (
          <span className="font-medium">Found with testbud</span>
        ) : null}
      </p>
    </li>
  );
}
