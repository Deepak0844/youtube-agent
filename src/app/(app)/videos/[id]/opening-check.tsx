// A swiping viewer decides in the first seconds, so the owner sees them before posting. The browser seeks the film
// itself (#t=), so nothing is rendered or stored. 0.01, not 0: at 0 some browsers show an empty box.
const AT = [["0.01", "0 seconds"], ["1", "1 second"], ["2", "2 seconds"]] as const;

export function OpeningCheck({ src }: { src: string | null }) {
  return (
    <section aria-label="First 3 seconds" data-testid="opening-check" className="flex min-w-0 flex-col gap-2">
      {src ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            {AT.map(([t, label]) => (
              <div key={t} className="relative overflow-hidden rounded-control border border-border bg-surface">
                <video src={`${src}#t=${t}`} muted playsInline preload="metadata" aria-label={`Film at ${label}`} className="block aspect-[9/16] w-full bg-raised object-cover" />
                <span className="sr-only">{label}</span>
              </div>
            ))}
          </div>
          <p className="m-0 text-small text-faint">First 3s: clear with sound off, moving, and an opening surprise?</p>
        </>
      ) : <p className="m-0 rounded-control border border-dashed border-border px-3 py-2 text-small text-muted">There is no finished film file to show yet.</p>}
    </section>
  );
}
