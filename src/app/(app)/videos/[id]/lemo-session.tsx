"use client";

import Link from "next/link";
import { useActionState, useCallback, useEffect, useState } from "react";
import type { LemoSessionView } from "@/server/db/lemo-session";
import { Button } from "@/ui/primitives/button";
import { lemoSessionAction, type LemoActionState } from "./lemo-actions";
import { LemoTerminal } from "./lemo-terminal";
import { YouBuildCards } from "./you-build-cards";

const STATUS: Record<string, string> = { running: "Running", stopped: "Stopped", capped: "Stopped at the limit", unpriced: "Stopped: cost unknown", exited: "Ended", none: "Not started" };
const card = "flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad";

/** A reply without the terminal: the words, then Enter as a second request (sent together the terminal would take them as one paste). */
function Reply({ videoId }: { videoId: string }) {
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const post = (data: string) => fetch(`/api/lemo/${videoId}/input`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ data }) }).then((r) => r.ok, () => false);
  const send = async () => {
    setBusy(true);
    const typed = await post(text.replace(/[\r\n]+/g, " ").trim());
    if (typed) await new Promise((r) => setTimeout(r, 300));
    const ok = typed && (await post("\r"));
    setBusy(false);
    setNote(ok ? "Sent." : "Could not send. Open the terminal.");
    if (ok) setText("");
  };
  return (
    <form className="flex max-w-[60ch] flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <label htmlFor="lemo-reply" className="text-body font-medium">Your reply</label>
      <textarea id="lemo-reply" rows={2} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} className="min-h-20 w-full rounded-card border border-control bg-surface p-3 text-body text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text" />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={busy} disabled={!text.trim()}>
          Send reply
        </Button>
        {note ? <span role="status" className="text-small text-muted">{note}</span> : null}
      </div>
    </form>
  );
}

export function LemoSession({ videoId, initial }: { videoId: string; initial: LemoSessionView }) {
  const [view, setView] = useState(initial);
  const [message, action, pending] = useActionState<LemoActionState, FormData>(lemoSessionAction, {});
  const load = useCallback(async () => {
    const r = await fetch(`/api/lemo/${videoId}/state`, { cache: "no-store" }).catch(() => null);
    if (r?.ok) setView((await r.json()) as LemoSessionView);
  }, [videoId]);
  useEffect(() => {
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [load]);
  // After a button worked, look again soon instead of waiting for the next poll.
  useEffect(() => {
    if (!message.ok) return;
    const t = setTimeout(() => void load(), 700);
    return () => clearTimeout(t);
  }, [message, load]);

  const status = view.state?.status ?? null;
  const running = status === "running";
  const unpriced = view.state?.unknownModel;
  const needsMore = !running && !unpriced && (status === "capped" || view.overLimit);
  const activity = running ? view.state?.activity : undefined;
  const asking = activity?.state === "choosing" || (activity?.state === "waiting" && activity.quietS >= 20);
  const [terminal, setTerminal] = useState(false); // hidden unless asked for: the film runs by itself
  const button = (intent: string, label: string, variant?: "secondary") => (
    <Button type="submit" name="intent" value={intent} loading={pending} {...(variant ? { variant } : {})}>
      {label}
    </Button>
  );
  return (
    <div className="flex min-w-0 flex-col gap-layout">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 text-body">
            <span data-testid="lemo-status" className="font-medium">{status ? STATUS[status] : "The Mac helper is not running. Run helper/mac/setup.sh."}</span>
            <span data-testid="lemo-cost" className="ml-3 text-muted tabular-nums">{view.spentInr === null ? "cost unknown" : `₹${view.spentInr.toFixed(0)} of ₹${view.capInr}`}</span>
          </p>
          <form action={action} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="videoId" value={videoId} />
            {status === "none" ? button("start", "Start session") : null}
            {(status === "stopped" || status === "exited") && !unpriced && !needsMore ? button("resume", "Resume") : null}
            {needsMore ? (
              <>
                <label className="flex items-center gap-2 text-body">
                  <input type="checkbox" name="confirm" value="yes" /> Allow another ₹300
                </label>
                {button("more", "Resume")}
              </>
            ) : null}
            {running ? button("stop", "Stop", "secondary") : null}
            {view.hasFinal ? button("done", "Film is done") : null}
          </form>
        </div>
        {unpriced ? (
          <p role="alert" className="m-0 text-body">
            The app has no price for {unpriced}, so the ₹{view.capInr} limit cannot be checked. This film cannot be resumed until that price is added.
          </p>
        ) : null}
        {view.busyWith ? (
          <p className="m-0 text-small text-muted">
            Another lemo film is running: <Link className="underline" href={`/videos/${view.busyWith}?tab=session`}>open it</Link>. Start this one when it ends.
          </p>
        ) : null}
        {message.message ? <p role={message.ok ? "status" : "alert"} className="m-0 text-body text-muted">{message.message}</p> : null}
      </div>
      {activity ? (
        <div className={card} data-testid="lemo-activity">
          <p className="m-0 text-body" role="status">
            <span className="font-medium">{activity.state === "choosing" ? "lemo is waiting for you" : asking ? "lemo is waiting for you" : activity.state === "starting" ? "Starting" : "Working"}</span>
            {activity.step && !asking ? <span className="ml-3 text-muted">{activity.step}</span> : null}
          </p>
          {activity.lastText ? <p data-testid="lemo-said" className="m-0 max-h-48 max-w-[80ch] overflow-auto whitespace-pre-wrap text-body text-muted">{activity.lastText}</p> : null}
          {activity.state === "choosing" ? <p className="m-0 text-body text-muted">It shows a list to choose from: open the terminal.</p> : null}
          {activity.state === "waiting" ? <Reply videoId={videoId} /> : null}
        </div>
      ) : null}
      {view.youBuild ? <YouBuildCards videoId={videoId} view={view.youBuild} running={running} action={action} pending={pending} /> : null}
      {status === "none" && !view.busyWith ? <p className="m-0 text-body text-muted">Not started yet.</p> : null}
      {status && status !== "none" ? (
        <div className="flex min-w-0 flex-col gap-3">
          <Button type="button" variant="secondary" aria-expanded={terminal} onClick={() => setTerminal((v) => !v)} className="w-fit">
            {terminal ? "Hide terminal" : "Show terminal"}
          </Button>
          {terminal ? <LemoTerminal key={running ? "running" : "ended"} videoId={videoId} /> : null}
        </div>
      ) : null}
      {view.hasFinal ? (
        <div className={card}>
          <h3 className="m-0 text-section font-semibold">out/final.mp4</h3>
          <video controls preload="metadata" aria-label="The session's film" src={`/api/lemo/${videoId}/file?path=${encodeURIComponent("out/final.mp4")}`} className="max-h-[480px] w-full" />
        </div>
      ) : null}
      {view.stills.length > 0 ? (
        <div className={card}>
          <h3 className="m-0 text-section font-semibold">Pictures lemo saved</h3>
          <ul data-testid="lemo-stills" className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3 p-0">
            {view.stills.map((p) => (
              <li key={p} className="flex min-w-0 flex-col gap-1">
                <a href={`/api/lemo/${videoId}/file?path=${encodeURIComponent(p)}`} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local file behind the owner's session; the optimiser cannot fetch it */}
                  <img src={`/api/lemo/${videoId}/file?path=${encodeURIComponent(p)}`} alt={p} loading="lazy" className="w-full rounded-control border border-border" />
                </a>
                <span className="truncate text-small text-faint">{p}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
