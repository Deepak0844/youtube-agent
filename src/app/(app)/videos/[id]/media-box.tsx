import type { GateItem } from "@/server/db/queue-data";
import type { VideoPage } from "@/server/db/video-page";
import { GateContentView, Player } from "../../queue/gate-card";
import { Box } from "./box";
import { FilmChat } from "./film-chat";
import { NewObjects } from "./new-objects";

/** The pictures or the video, with what must be seen beside them: caption warnings, the frame check, the downloads. */
export function MediaBox({ p, card, rate, title }: { p: VideoPage; card: GateItem | undefined; rate: number; title: string }) {
  const c = card?.content;
  const long = p.head.format === "long";
  return (
    <Box title={title} testid="media-box" className="vpage-visual">
      {card && (c?.kind === "video" || c?.kind === "film_look") ? (
        <GateContentView c={c} lang={p.head.language} videoId={card.videoId} rate={rate} long={long} fields={{ videoId: card.videoId, gate: card.gate, seenHash: card.hash, seenVersions: card.versions }} />
      ) : c?.kind === "publish" ? (
        <Player src={c.videoSrc} label="Video to publish" long={long} />
      ) : p.videoSrc ? (
        <video controls preload="metadata" src={p.videoSrc} poster={p.posterSrc ?? undefined} aria-label="Final video" className={long ? "aspect-video w-full rounded-card bg-raised" : "mx-auto aspect-[9/16] max-h-[520px] w-auto max-w-full rounded-card bg-raised"} />
      ) : (
        <p className="m-0 rounded-card border border-dashed border-border p-pad text-center text-body text-muted">No video yet</p>
      )}
      <Chat p={p} card={card} />
      {p.frameReviewNote ? <p data-testid="frame-review-note" className={`m-0 text-body ${p.frameReviewNote.warn ? "text-warning" : "text-muted"}`}>{p.frameReviewNote.text}</p> : null}
      {p.film && p.film.objects.length > 0 ? <NewObjects videoId={p.head.id} objects={p.film.objects} /> : null}
      {p.film && p.film.downloads.length > 0 ? (
        <ul aria-label="Film downloads" className="m-0 flex list-none flex-wrap gap-x-4 p-0">
          {p.film.downloads.map((d) => <li key={d.label}><a href={d.href} download className="inline-flex min-h-11 items-center text-body underline sm:min-h-9">{d.label}</a></li>)}
        </ul>
      ) : null}
    </Box>
  );
}

/** The chat about an Anything in 3D film; nothing for other videos. It takes a message only at a stop that can be sent back. */
export function Chat({ p, card }: { p: VideoPage; card: GateItem | undefined }) {
  if (!p.film?.chat) return null;
  const open = card && (card.gate === "look" || card.gate === "video") && card.canSendBack && card.sentBackNote === null && card.blocked === undefined;
  return (
    <FilmChat
      messages={p.film.chat.messages}
      pending={card?.sentBackNote ?? p.film.chat.pending}
      fields={open ? { videoId: card.videoId, gate: card.gate, seenHash: card.hash, seenVersions: card.versions } : undefined}
      money={{ usedInr: p.film.usedInr, limitInr: p.film.limitInr }}
    />
  );
}
