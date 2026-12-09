import type { GateItem } from "@/server/db/queue-data";
import type { VideoPage } from "@/server/db/video-page";
import { Pill } from "@/ui/primitives/pill";
import { GateButtons, GateContentView, GateNotes } from "../../queue/gate-card";
import { Box } from "./box";
import { InstagramTabPanel } from "./instagram-tab";
import { OpeningCheck } from "./opening-check";
import { TitlesTabPanel } from "./titles-tab";

const YT_STATE = {
  uploaded: ["positive", "Published"], uploading: ["info", "Uploading"], upload_failed: ["negative", "Failed"], publish_approved: ["info", "Approved, waiting to upload"],
} as const;

/** The Publish step: YouTube and Instagram side by side. Each is its own place with its own status; one can go out while the other waits. */
export function PublishStep({ p, gate, rate }: { p: VideoPage; gate: GateItem | undefined; rate: number }) {
  const yt = p.uploadStatus ? YT_STATE[p.uploadStatus] : null;
  const ask = gate?.content.kind === "publish" ? gate : null;
  return (
    <div className="vpage-cols">
      <div data-testid="publish-youtube" className="flex min-h-0 min-w-0 flex-col gap-3 overflow-auto [&>*]:shrink-0">
        {p.head.format === "short" ? <OpeningCheck src={p.videoSrc} /> : null}
        <section aria-label="YouTube" className="flex min-w-0 flex-col gap-3 rounded-card border border-border border-t-[3px] border-t-negative bg-surface p-pad">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <h2 className="m-0 text-section font-semibold">YouTube</h2>
            <Pill tone={yt ? yt[0] : "neutral"}>{yt ? yt[1] : ask ? "Waiting for you" : "Not posted"}</Pill>
          </div>
          {ask ? (
            <>
              <GateContentView c={ask.content} lang={p.head.language} videoId={ask.videoId} rate={rate} long={ask.format === "long"} fields={{ videoId: ask.videoId, gate: ask.gate, seenHash: ask.hash, seenVersions: ask.versions }} />
              <GateNotes item={ask} where="Fill the details below, then reload this page." />
              <GateButtons item={ask} />
            </>
          ) : <p className="m-0 text-small text-muted">{yt ? "Posting is handled in the queue; its status shows here." : "The publish approval appears here once the evidence is checked."}</p>}
        </section>
        <TitlesTabPanel p={p} />
      </div>
      {p.head.format === "short" ? (
        <div className="flex min-h-0 min-w-0 flex-col gap-3 overflow-auto [&>*]:shrink-0">
          <Box title="Instagram Reel" testid="instagram"><InstagramTabPanel p={p} /></Box>
        </div>
      ) : null}
    </div>
  );
}
