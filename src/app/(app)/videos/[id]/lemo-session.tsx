"use client";

import Link from "next/link";
import { useActionState, useCallback, useEffect, useState } from "react";
import type { LemoSessionView } from "@/server/db/lemo-session";
import { Button } from "@/ui/primitives/button";
import { lemoSessionAction, type LemoActionState } from "./lemo-actions";
import { LemoTerminal } from "./lemo-terminal";

const STATUS: Record<string, string> = { running: "Running", stopped: "Stopped", capped: "Stopped at the limit", exited: "Ended", none: "Not started" };
const card = "flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad";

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
            {status === "stopped" || status === "exited" ? button("resume", "Resume") : null}
            {status === "capped" ? (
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
        {view.busyWith ? (
          <p className="m-0 text-small text-muted">
            Another lemo film is running: <Link className="underline" href={`/videos/${view.busyWith}?tab=session`}>open it</Link>. Start this one when it ends.
          </p>
        ) : null}
        {message.message ? <p role={message.ok ? "status" : "alert"} className="m-0 text-body text-muted">{message.message}</p> : null}
      </div>
      {status && status !== "none" ? <LemoTerminal key={running ? "running" : "ended"} videoId={videoId} /> : null}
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
