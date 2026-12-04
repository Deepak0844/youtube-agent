import type { GateContent } from "@/server/db/queue-data";
import { cn, focusRing } from "@/ui/lib/cn";

// A 3D film's test pictures on their approval card. A picture opens full size in a new tab.

type Look = Extract<GateContent, { kind: "film_look" }>;

export function FilmLook({ c }: { c: Look }) {
  return (
    <div data-testid="film-look" className="flex min-w-0 flex-col gap-3">
      {c.pictures.length === 0 ? (
        <p className="m-0 text-body text-muted">The pictures cannot be shown right now (the media key is locked or the files have no path). Reload, or check Settings, Keys.</p>
      ) : (
        <ul aria-label="Test pictures" className="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3">
          {c.pictures.map((src, i) => (
            <li key={src} className="min-w-0">
              <a href={src} target="_blank" rel="noreferrer" aria-label={`Open test picture ${i + 1} full size`} className={cn("block rounded-card", focusRing)}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a signed, private media link: not for the image optimiser */}
                <img src={src} alt={`Test picture ${i + 1}`} className="aspect-[9/16] w-full rounded-card bg-raised object-contain" />
              </a>
            </li>
          ))}
        </ul>
      )}
      {c.objects.length > 0 ? <p data-testid="film-new-objects" className="m-0 text-body [overflow-wrap:anywhere]">New in this film: {c.objects.join(", ")}</p> : null}
      {c.memory ? <p data-testid="film-memory" className="m-0 max-w-[68ch] text-small text-muted">{c.memory}</p> : null}
      <p className="m-0 text-small text-muted tabular-nums">₹{c.usedInr} of ₹{c.limitInr} used so far (list price; your subscription, nothing is billed).</p>
    </div>
  );
}
