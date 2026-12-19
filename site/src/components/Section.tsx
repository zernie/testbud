import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * One landing section, the only pattern the page uses: a full-width band
 * (white, or zinc-50 when `tint`, alternating down the page, no border lines),
 * a 1180px column, one H2 stated as a sentence, a lead of at most two lines,
 * then the section's content.
 */
export function Section({
  id,
  tint = false,
  blue = false,
  verb,
  title,
  lead,
  children,
}: {
  id: string;
  tint?: boolean;
  /** The real-model band: only the Evals section, so blue means "a model runs here". */
  blue?: boolean;
  /** The command this section is about, shown in mono before the title, as the hero once listed it. */
  verb?: string;
  title: string;
  lead?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className={cn(
        "scroll-mt-4",
        blue ? "band-blue" : tint ? "bg-[#f6f3ee]" : "bg-white",
      )}
    >
      <div className="mx-auto w-full max-w-[1180px] px-6 py-16 sm:py-24">
        <h2 className="section-title">
          {verb === undefined ? null : (
            <span className="mr-[0.4em] font-mono font-normal text-muted-foreground">
              {verb}
            </span>
          )}
          {title}
        </h2>
        {lead === undefined ? null : (
          <p
            className={cn(
              "mt-4 max-w-[42rem] text-[17px] leading-[1.6] sm:text-lg",
              // On the blue band the lead matches the band's muted text (6.0:1).
              blue ? "text-muted-foreground" : "text-foreground/80",
            )}
          >
            {lead}
          </p>
        )}
        <div className="mt-10 sm:mt-12">{children}</div>
      </div>
    </section>
  );
}

/** The section's one "→" link, under its example. */
export function SectionLink({
  href,
  children,
}: {
  href: string;
  children: string;
}) {
  const external = href.startsWith("http");
  return (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      className="inline-block text-[15px] font-medium text-foreground underline decoration-zinc-300 underline-offset-4 transition-colors hover:decoration-zinc-900"
    >
      {children}
    </a>
  );
}
