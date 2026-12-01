import { cn, focusRing } from "@/ui/lib/cn";

/** One column of the video page. On a laptop its body scrolls inside itself, so the page does not. */
export function Box({ title, head, testid, children, className }: { title: string; head?: React.ReactNode; testid?: string; children: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} data-testid={testid} className={cn("pane flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad", className)}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-section font-semibold">{title}</h2>
        {head}
      </div>
      <div role="group" aria-label={`${title} content`} tabIndex={0} className={cn("pane-body flex min-w-0 flex-col gap-3", focusRing)}>{children}</div>
    </section>
  );
}
