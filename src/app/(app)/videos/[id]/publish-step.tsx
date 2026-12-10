import { getPool } from "@/server/db/pool";
import { loadSeoTab } from "@/server/db/seo";
import type { GateItem } from "@/server/db/queue-data";
import type { VideoPage } from "@/server/db/video-page";
import { cn } from "@/ui/lib/cn";
import { GateButtons, GateNotes, istInput, Player } from "../../queue/gate-card";
import { PublishChoiceForm } from "../../queue/forms";
import { InstagramTabPanel } from "./instagram-tab";
import { OpeningCheck } from "./opening-check";
import { PublishTabs } from "./publish-tabs";
import { TitlesTabPanel } from "./titles-tab";

const YT_STATE = {
  uploaded: ["positive", "Published"], uploading: ["info", "Uploading"], upload_failed: ["negative", "Failed"], publish_approved: ["info", "Approved, waiting to upload"],
} as const;

/** The Publish step matching Stitch: status bar above sticky Video preview + 3s strip (left), tabbed YouTube/Instagram controls (right). */
export async function PublishStep({ p, gate, rate: _rate, focusInstagram = false }: { p: VideoPage; gate: GateItem | undefined; rate: number; focusInstagram?: boolean }) {
  void _rate;
  const yt = p.uploadStatus ? YT_STATE[p.uploadStatus] : null;
  const ask = gate?.content.kind === "publish" ? gate : null;
  const pubContent = gate?.content.kind === "publish" ? gate.content : null;
  const videoSrc = pubContent?.videoSrc ?? p.videoSrc;
  const long = p.head.format === "long";
  const seo = await loadSeoTab(getPool(), p.head.id);
  const igSummary = seo.body?.instagram ? "Title, caption & hashtags ready" : "Generate copy, download video or post Reel";

  const ytBadge = yt
    ? { label: yt[1], tone: yt[0] }
    : ask
      ? { label: "Waiting", tone: "warning" as const }
      : { label: "Not posted", tone: "neutral" as const };
  const ytMeta = pubContent ? `${pubContent.channelTitle ?? (pubContent.channel || "No channel")} · ${pubContent.visibility}` : null;

  const ytNode = (
    <>
      <TitlesTabPanel p={p} />
      <div className="flex min-w-0 flex-col gap-3 rounded-control border border-border bg-ground/40 p-3">
        {ask && pubContent ? (
          <>
            <PublishChoiceForm
              videoId={ask.videoId}
              visibility={pubContent.visibility}
              publishAtIst={istInput(pubContent.publishAt)}
              channelId={pubContent.channel}
              channels={pubContent.channels}
              publicOpen={pubContent.publicOpen}
              times={pubContent.times}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3">
              <GateNotes item={ask} where="Save channel and details above, then reload." />
              <GateButtons item={ask} pop />
            </div>
          </>
        ) : yt ? null : (
          <p className="m-0 text-small text-muted">Publish approval appears after evidence check.</p>
        )}
      </div>
    </>
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface px-4 py-2.5">
        <div className="flex items-center gap-2 text-body">
          <span aria-hidden className={cn("size-2 rounded-full", ask ? "bg-accent" : yt?.[0] === "positive" ? "bg-positive" : "bg-muted")} />
          <span className="font-medium text-text">
            {ask ? "Ready to publish · Review title, visibility and schedule" : yt ? `YouTube: ${yt[1]}` : videoSrc ? "Video ready · Waiting for publish gate" : "Preparing video"}
          </span>
        </div>
        {!long ? (
          <span className="text-small text-muted">YouTube {yt ? `(${yt[1]})` : ask ? "Waiting" : ""} · Instagram Reel supported</span>
        ) : null}
      </div>

      <div className="grid min-w-0 gap-layout lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-4">
          {videoSrc ? (
            <div className="flex justify-center overflow-hidden rounded-card border border-border bg-raised">
              <Player src={videoSrc} label="Video to publish" long={long} />
            </div>
          ) : (
            <div className={cn("flex items-center justify-center rounded-card border border-dashed border-border bg-surface p-pad text-center text-body text-muted", long ? "aspect-video" : "aspect-[9/16] max-h-[420px]")}>
              No video yet
            </div>
          )}
          {!long ? <OpeningCheck src={p.videoSrc} /> : null}
        </div>

        <PublishTabs
          initialTab={focusInstagram && !long ? "instagram" : "youtube"}
          hasInstagram={!long}
          ytBadge={ytBadge}
          ytMeta={ytMeta}
          igSummary={igSummary}
          ytNode={ytNode}
          igNode={!long ? <InstagramTabPanel p={p} /> : null}
        />
      </div>
    </div>
  );
}
