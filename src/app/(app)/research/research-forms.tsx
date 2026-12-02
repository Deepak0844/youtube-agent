"use client";

import { useActionState } from "react";
import { cn, control, fade, focusRing } from "@/ui/lib/cn";
import { Button } from "@/ui/primitives/button";
import { Label } from "@/ui/primitives/label";
import { SUBS_CEILINGS, WINNER_LANGS } from "@/server/core/winners";
import { addChannelAction, decideAction, findCompetitorsAction, findWinnersAction, refreshTrendsAction, refreshWatchedAction, useTrendsAction, type ResearchState, type WinnersState } from "./actions";

const field = cn("w-full min-w-0 rounded-control border border-control bg-surface px-3 text-body text-text placeholder:text-faint", control, fade, focusRing);

function Msg({ s, id }: { s: ResearchState; id: string }) {
  if (!s.message) return null;
  return (
    <p role={s.ok ? "status" : "alert"} data-testid={id} className={s.ok ? "text-body text-pill-positive-ink" : "text-body text-pill-negative-ink"}>
      {s.message}
    </p>
  );
}

export function ChannelPicker({ channels, selected }: { channels: Array<{ channelId: string; title: string }>; selected: string }) {
  return (
    <form method="get" className="flex flex-wrap items-end gap-4">
      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor="r-channel">Channel</Label>
        <select id="r-channel" name="c" defaultValue={selected} className={field}>
          {channels.map((c) => <option key={c.channelId} value={c.channelId}>{c.title}</option>)}
        </select>
      </div>
      <Button type="submit" variant="secondary">Show</Button>
    </form>
  );
}

export function FindButtons({ row }: { row: string }) {
  const [found, find, finding] = useActionState<ResearchState, FormData>(findCompetitorsAction, {});
  const [mined, mine, mining] = useActionState<ResearchState, FormData>(refreshWatchedAction, {});
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <form action={find}>
          <input type="hidden" name="row" value={row} />
          <Button type="submit" loading={finding}>{finding ? "Looking…" : "Find competitors"}</Button>
        </form>
        <form action={mine}>
          <input type="hidden" name="row" value={row} />
          <Button type="submit" variant="secondary" disabled={mining}>{mining ? "Refreshing…" : "Refresh watched videos"}</Button>
        </form>
      </div>
      <Msg s={found} id="find-msg" />
      <Msg s={mined} id="mine-msg" />
    </div>
  );
}

export function TrendsButton() {
  const [state, action, pending] = useActionState<ResearchState, FormData>(() => refreshTrendsAction(), {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="secondary" loading={pending}>{pending ? "Reading…" : "Refresh trends"}</Button>
      <Msg s={state} id="trends-msg" />
    </form>
  );
}

export function TrendsSwitch({ row, on }: { row: string; on: boolean }) {
  const [state, action, pending] = useActionState<ResearchState, FormData>(useTrendsAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="row" value={row} />
      <input type="hidden" name="on" value={String(!on)} />
      <Button type="submit" variant="secondary" loading={pending}>{on ? "Stop using general trends" : "Use general trends"}</Button>
      <Msg s={state} id="use-trends-msg" />
    </form>
  );
}

export function DecideButtons({ channel, competitor, title }: { channel: string; competitor: string; title: string }) {
  const [state, action, pending] = useActionState<ResearchState, FormData>(decideAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="channel" value={channel} />
      <input type="hidden" name="competitor" value={competitor} />
      <Button type="submit" name="decision" value="watch" loading={pending} aria-label={`Watch ${title}`}>Watch</Button>
      <Button type="submit" name="decision" value="reject" variant="ghost" loading={pending} aria-label={`Not relevant: ${title}`}>Not relevant</Button>
      {state.message ? <span role="alert" className="text-small text-pill-negative-ink">{state.message}</span> : null}
    </form>
  );
}

export function AddChannelForm({ row }: { row: string }) {
  const [state, action, pending] = useActionState<ResearchState, FormData>(addChannelAction, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-4">
      <input type="hidden" name="row" value={row} />
      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor="r-ref">Channel handle or id</Label>
        <input id="r-ref" name="ref" type="text" required maxLength={80} placeholder="@handle or UC…" className={field} />
      </div>
      <Button type="submit" loading={pending}>Add channel</Button>
      <Msg s={state} id="add-msg" />
    </form>
  );
}

const LANG_LABELS: Record<string, string> = { en: "English", ta: "Tamil", hi: "Hindi", te: "Telugu", ml: "Malayalam", kn: "Kannada" };
const num = (v: number) => v.toLocaleString("en-US");
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Search a topic for Shorts that beat their channel's size. Read only; nothing found is stored. */
export function FindWinners({ row }: { row: string }) {
  const [state, run, pending] = useActionState<WinnersState, FormData>(findWinnersAction, {});
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <form action={run} className="flex flex-wrap items-end gap-4">
        <input type="hidden" name="row" value={row} />
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-2">
          <Label htmlFor="w-keyword">Topic</Label>
          <input id="w-keyword" name="keyword" required minLength={3} maxLength={80} defaultValue={state.keyword} autoComplete="off" placeholder="how a lock works" className={field} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="w-lang">Language</Label>
          <select id="w-lang" name="lang" defaultValue="en" className={field}>
            {WINNER_LANGS.map((l) => <option key={l} value={l}>{LANG_LABELS[l]}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="w-subs">Channel size</Label>
          <select id="w-subs" name="subsMax" defaultValue="50000" className={field}>
            {SUBS_CEILINGS.map((n) => <option key={n} value={n}>Under {num(n)} subscribers</option>)}
          </select>
        </div>
        <Button type="submit" loading={pending}>{pending ? "Searching…" : "Find winners"}</Button>
      </form>
      <p className="m-0 text-small text-muted">Shorts from the last 90 days. Uses one of today&apos;s searches. Results are shown here and not saved.</p>
      {state.message ? <p role={state.ok ? "status" : "alert"} data-testid="winners-msg" className={state.ok ? "text-body text-pill-positive-ink" : "text-body text-pill-negative-ink"}>{state.message}</p> : null}
      {state.winners && state.winners.length > 0 ? (
        <div className="min-w-0 overflow-x-auto">
          <table data-testid="winners-table" className="w-full min-w-[40rem] text-left text-body">
            <thead>
              <tr className="border-b border-border text-small text-muted">
                <th className="py-2 pr-3 font-medium">Short</th><th className="py-2 pr-3 font-medium">Channel</th>
                <th className="py-2 pr-3 text-right font-medium">Subscribers</th><th className="py-2 pr-3 text-right font-medium">Views</th>
                <th className="py-2 pr-3 text-right font-medium">Views per subscriber</th><th className="py-2 pr-3 text-right font-medium">Length</th><th className="py-2 text-right font-medium">Age</th>
              </tr>
            </thead>
            <tbody>
              {state.winners.map((w) => (
                <tr key={w.videoId} className="border-b border-rule align-top">
                  <td className="max-w-[22rem] py-2 pr-3 [overflow-wrap:anywhere]"><a href={`https://www.youtube.com/shorts/${w.videoId}`} target="_blank" rel="noopener noreferrer" className="underline">{w.title || w.videoId}</a></td>
                  <td className="py-2 pr-3 [overflow-wrap:anywhere]">{w.channelTitle}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{num(w.subs)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{num(w.views)}</td>
                  <td className="py-2 pr-3 text-right font-medium tabular-nums">{w.ratio}x</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{mmss(w.durationS)}</td>
                  <td className="py-2 text-right tabular-nums">{w.ageDays} d</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
