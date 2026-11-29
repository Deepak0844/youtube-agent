import type { YouBuildView } from "@/server/db/you-build";
import { cn, focusRing } from "@/ui/lib/cn";
import { Button } from "@/ui/primitives/button";

// The two things the owner approves in a You build film. The words and the sources are written by an agent: shown as plain text only.
const card = "flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad";
const title = "m-0 text-section font-semibold";

interface Props {
  videoId: string;
  view: YouBuildView;
  running: boolean;
  action: (form: FormData) => void;
  pending: boolean;
}

export function YouBuildCards({ videoId, view, running, action, pending }: Props) {
  const press = (intent: string, label: string, o: { seen?: string; disabled?: boolean; variant?: "secondary" } = {}) => (
    <form action={action} className="m-0 w-fit">
      <input type="hidden" name="videoId" value={videoId} />
      <input type="hidden" name="intent" value={intent} />
      {o.seen ? <input type="hidden" name="seen" value={o.seen} /> : null}
      <Button type="submit" loading={pending} disabled={o.disabled} {...(o.variant ? { variant: o.variant } : {})}>
        {label}
      </Button>
    </form>
  );
  const approved = <p className="m-0 text-body font-medium">Approved</p>;
  const script = view.script;
  return (
    <>
      <section aria-labelledby="yb-script-h" className={card}>
        <h3 id="yb-script-h" className={title}>Script</h3>
        {script ? (
          <>
            <ol className="m-0 flex max-w-[70ch] list-decimal flex-col gap-2 pl-6 text-body">
              {script.value.lines.map((l) => (
                <li key={l.id} className="break-words">{l.text}</li>
              ))}
            </ol>
            <h4 className="m-0 text-body font-semibold">Sources</h4>
            <ul className="m-0 flex list-none flex-col gap-2 p-0 text-body">
              {script.value.sources.map((s, i) => (
                <li key={i} className="flex min-w-0 flex-col break-words">
                  <span>{s.claim} <span className="text-muted">(confidence: {s.confidence})</span></span>
                  <a href={s.url} target="_blank" rel="noreferrer" className={cn("break-all text-small text-muted underline", focusRing)}>{s.url}</a>
                </li>
              ))}
            </ul>
            {script.value.invented.length > 0 ? (
              <>
                <h4 className="m-0 text-body font-semibold">Invented for the pictures</h4>
                <ul className="m-0 flex list-disc flex-col gap-1 pl-6 text-body">
                  {script.value.invented.map((t, i) => (
                    <li key={i} className="break-words">{t}</li>
                  ))}
                </ul>
              </>
            ) : null}
            {view.scriptApproved ? approved : (
              <>
                <p className="m-0 text-small text-muted">To ask for changes, send a reply while lemo is waiting.</p>
                {press("approve_script", "Approve script", { seen: script.sha256 })}
              </>
            )}
          </>
        ) : (
          <p className="m-0 text-body text-muted">{view.scriptUnreadable ? "The script is not readable yet." : "No script yet."}</p>
        )}
        {view.says.length > 0 ? (
          <>
            <h4 className="m-0 text-body font-semibold">Spoken differently from the script</h4>
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-body">
              {view.says.map((s) => (
                <li key={`${s.id} ${s.say}`} className="break-words">{`${s.id}: "${s.text}" is spoken as "${s.say}"`}</li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
      {view.still ? (
        <section aria-labelledby="yb-still-h" className={card}>
          <h3 id="yb-still-h" className={title}>Sample picture</h3>
          {/* eslint-disable-next-line @next/next/no-img-element -- a local file behind the owner's session; the optimiser cannot fetch it */}
          <img src={`/api/lemo/${videoId}/file?path=${encodeURIComponent("youbuild/still.png")}&v=${view.still.sha256}`} alt="Sample picture" className="max-h-[640px] w-fit max-w-full rounded-control border border-border" />
          {view.stillApproved ? approved : (
            <>
              <p className="m-0 text-small text-muted">{view.scriptApproved ? "To ask for changes, send a reply while lemo is waiting." : "Approve the script first."}</p>
              {press("approve_still", "Approve picture", { seen: view.still.sha256, disabled: !view.scriptApproved })}
            </>
          )}
        </section>
      ) : null}
      {view.scriptApproved && running ? (
        <div className="flex flex-wrap items-center gap-3">
          {press("tell_approved", "Tell lemo to continue", { variant: "secondary" })}
          <span className="text-small text-faint">Use this if lemo is still waiting after your approval, for example after Resume.</span>
        </div>
      ) : null}
    </>
  );
}
