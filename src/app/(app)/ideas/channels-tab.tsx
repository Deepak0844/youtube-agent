import { RETENTION_DAYS } from "@/server/core/research";
import type { ResearchView } from "@/server/db/research";
import { AddChannelForm, DecideButtons, FindButtons, FindWinners, RemoveWatch } from "./channel-forms";

// "Channels I learn from". Everything from YouTube is untrusted text: shown through React's escaping and never acted on.
const card = "flex min-w-0 flex-col gap-4 rounded-card border border-border bg-surface p-pad";
const n = (v: number) => v.toLocaleString("en-US");
const SHOWN = 8; // suggestions listed before "Show more"

function Suggestion({ channel, s }: { channel: string; s: ResearchView["suggestions"][number] }) {
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-rule pb-3 last:border-0 last:pb-0" data-testid="suggestion-row">
      <span className="min-w-0 flex-1 basis-64 text-body">
        <a href={`https://www.youtube.com/channel/${s.competitorId}`} target="_blank" rel="noopener noreferrer" className="break-words font-medium underline">{s.title || s.competitorId}</a>{" "}
        <span className="text-muted">score {s.score}</span>
        <br />
        <span className="text-small text-muted">{s.reason}</span>
      </span>
      <DecideButtons channel={channel} competitor={s.competitorId} title={s.title || s.competitorId} />
    </li>
  );
}

export function ChannelsTab({ channel, v }: { channel: { id: string; channelId: string; title: string } | null; v: ResearchView }) {
  if (!channel) return <p className="m-0 text-body text-muted">Connect and confirm a YouTube channel in Settings, Channels to learn from other channels.</p>;
  return (
    // Keyed by channel, so results and messages of one channel are not left on screen for another.
    <div key={channel.id} className="grid min-w-0 gap-layout xl:grid-cols-2 xl:items-start">
      <section aria-labelledby="learn-h" className={`${card} xl:col-span-2`}>
        <h2 id="learn-h" className="text-title font-semibold">{channel.title}</h2>
        <p className="m-0 text-body text-muted">Studies breakout videos on watched channels (public metrics retained {RETENTION_DAYS} days).</p>
        <FindButtons row={channel.id} />
      </section>

      <section aria-labelledby="watch-h" className={card}>
        <h2 id="watch-h" className="text-title font-semibold">Watching</h2>
        {v.watching.length === 0 ? (
          <p className="text-body text-muted">You are not watching any channel yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {v.watching.map((w) => (
              <li key={w.competitorId} className="flex min-w-0 flex-wrap items-center justify-between gap-3 text-body" data-testid="watch-row">
                <span className="min-w-0">
                  <span className="font-medium">{w.title || w.competitorId}</span>
                  <span className="text-muted"> · {w.videos} videos · refreshed {w.refreshedAtIst} IST</span>
                </span>
                <RemoveWatch row={channel.id} competitor={w.competitorId} title={w.title || w.competitorId} />
              </li>
            ))}
          </ul>
        )}
        <AddChannelForm row={channel.id} />
      </section>

      <section aria-labelledby="sug-h" className={card}>
        <h2 id="sug-h" className="text-title font-semibold">Suggested channels</h2>
        {v.suggestions.length === 0 ? (
          <p className="text-body text-muted">No suggestions yet. Press Find competitors.</p>
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {v.suggestions.slice(0, SHOWN).map((s) => <Suggestion key={s.competitorId} channel={channel.channelId} s={s} />)}
            </ul>
            {v.suggestions.length > SHOWN ? (
              <details>
                <summary className="cursor-pointer text-body text-muted">Show {v.suggestions.length - SHOWN} more</summary>
                <ul className="mt-3 flex flex-col gap-3">
                  {v.suggestions.slice(SHOWN).map((s) => <Suggestion key={s.competitorId} channel={channel.channelId} s={s} />)}
                </ul>
              </details>
            ) : null}
          </>
        )}
      </section>

      <section aria-labelledby="out-h" className={`${card} xl:col-span-2`}>
        <h2 id="out-h" className="text-title font-semibold">Breakout videos</h2>
        <p className="text-small text-muted">Videos from watched channels with at least 3 times that channel&apos;s median views, published in the last 14 days.</p>
        {v.outliers.length === 0 ? (
          <p className="text-body text-muted">None right now. Watch a few channels, then press Refresh watched videos.</p>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-body">
              <thead>
                <tr className="border-b border-rule text-small text-muted">
                  <th className="py-2 pr-4 font-medium">Video</th>
                  <th className="py-2 pr-4 font-medium">Channel</th>
                  <th className="py-2 pr-4 text-right font-medium">Views</th>
                  <th className="py-2 pr-4 text-right font-medium">Times median</th>
                  <th className="py-2 text-right font-medium">Age</th>
                </tr>
              </thead>
              <tbody>
                {v.outliers.map((o) => (
                  <tr key={o.videoId} data-testid="outlier-row" className="border-b border-rule last:border-0">
                    <td className="max-w-xs py-2 pr-4 break-words"><a href={`https://youtu.be/${o.videoId}`} target="_blank" rel="noopener noreferrer" className="underline">{o.title || o.videoId}</a></td>
                    <td className="py-2 pr-4">{o.channel}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{n(o.views)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{o.xMedian}x</td>
                    <td className="py-2 text-right tabular-nums">{o.ageDays} day{o.ageDays === 1 ? "" : "s"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="win-h" className={`${card} xl:col-span-2`}>
        <h2 id="win-h" className="text-title font-semibold">Find winners</h2>
        <p className="m-0 max-w-prose text-body text-muted">Shorts on a topic that got far more views than their channel&apos;s size would predict. Study the pattern; do not copy the video.</p>
        <FindWinners row={channel.id} />
      </section>
    </div>
  );
}
