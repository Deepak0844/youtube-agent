// A swiping viewer decides in the first seconds, so the owner sees them before posting. The browser seeks the film
// itself (#t=), so nothing is rendered or stored. 0.01, not 0: at 0 some browsers show an empty box.
const AT = [["0.01", "0 seconds"], ["1", "1 second"], ["2", "2 seconds"]] as const;

export function OpeningCheck({ src }: { src: string | null }) {
  return (
    <section aria-label="First 3 seconds" data-testid="opening-check" className="flex min-w-0 flex-col gap-2 rounded-card border border-border bg-surface p-pad">
      <h2 className="m-0 text-section font-semibold">First 3 seconds</h2>
      {src ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            {AT.map(([t, label]) => <video key={t} src={`${src}#t=${t}`} muted playsInline preload="metadata" aria-label={`Film at ${label}`} className="aspect-[9/16] w-full rounded-card bg-raised" />)}
          </div>
          <p className="m-0 text-small text-muted">Before you post: Can you tell what this is with sound off? Is something moving? Does the opening line surprise you?</p>
        </>
      ) : <p className="m-0 text-small text-muted">There is no finished film file to show yet.</p>}
    </section>
  );
}
