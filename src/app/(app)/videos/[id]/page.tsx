import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/require-owner";
import { currentStep, parseStep, SEVERITY_WORDS, stepsFor, type StepId } from "@/server/core/video-page-view";
import { getPool } from "@/server/db/pool";
import { loadQueue } from "@/server/db/queue-data";
import { loadInrRate } from "@/server/db/system-settings";
import { loadVideoPage, type VideoPage } from "@/server/db/video-page";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { Pill } from "@/ui/primitives/pill";
import { jobCheckers } from "../../queue/job-checkers";
import { Box } from "./box";
import { EvidenceTabPanel } from "./evidence-tab";
import { History } from "./history";
import { Chat, MediaBox } from "./media-box";
import { PageHead } from "./page-head";
import { PublishStep } from "./publish-step";
import { Stepper } from "./stepper";
import { Script } from "./script-views";
import { TodoStrip } from "./todo-strip";

export const metadata = { title: "Video" };

// The video page (Doc 4 /videos/[id]): what to do now at the top, then one step at a time (?tab=): Script, Pictures, Video, Publish. History is a button in the header. Read only except the
// buttons: Run again, Cancel, the gate and decision buttons (all owner-only server actions) and the free scene checks.
export default function VideoPage({ params, searchParams }: PageProps<"/videos/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton variant="detail" />}>
      <Owned params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Owned({ params, searchParams }: { params: PageProps<"/videos/[id]">["params"]; searchParams: PageProps<"/videos/[id]">["searchParams"] }) {
  await requireOwner();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return <Missing />;
  const asked = (await searchParams).tab;
  const db = getPool();
  const p = await loadVideoPage(db, id.data);
  if (!p) return <Missing />;
  const live = p.head.status === "active" || p.head.status === "waiting";
  // The gate or parked-decision card is the /queue card for this one video: same buttons, same checks.
  const q = live && (p.openGate || p.stages.some((s) => s.state === "needs_you")) ? await loadQueue(db, new Set(Object.keys(jobCheckers())), { videoId: id.data }) : null;
  const card = q?.items[0];
  const gate = card?.kind === "gate" ? card : undefined;
  const rate = await loadInrRate(db);
  const steps = stepsFor({ stages: p.stages, hasVideo: !!p.videoSrc, scriptApproved: !!p.script?.approved, filmRunning: p.film?.running?.label === "Make the film", upload: p.uploadStatus, uploadPct: p.uploadPct, openGate: p.openGate });
  const tab = parseStep(asked, currentStep(steps));

  return (
    <div className="vpage flex min-w-0 flex-col gap-3">
      <PageHead p={p} cancel={live && card?.kind !== "decision"} />
      <Stepper videoId={p.head.id} steps={steps} at={tab === "history" ? null : tab} />
      <TodoStrip p={p} card={card} step={tab} />
      <section aria-label={tab === "history" ? "History" : steps.find((x) => x.id === tab)!.label} data-testid="tab-panel" data-tab={tab} className="vpage-content flex min-w-0 flex-col gap-3">
        <Panel tab={tab} rawTab={typeof asked === "string" ? asked : undefined} p={p} gate={gate} rate={rate} />
      </section>
    </div>
  );
}

// A bad or unknown id still renders a page with its own heading (not a bare 404).
function Missing() {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h1 className="m-0 text-page-title font-semibold tracking-tight">Video not found</h1>
      <p className="m-0 text-body text-muted">There is no video with this address.</p>
      <Link href="/videos" className="text-small text-muted underline">Library</Link>
    </div>
  );
}

function Panel({ tab, rawTab, p, gate, rate }: { tab: StepId; rawTab?: string; p: VideoPage; gate: Parameters<typeof Script>[0]["card"]; rate: number }) {
  switch (tab) {
    case "script":
      return <Script p={p} card={gate} rate={rate} />;
    case "pictures":
      // The test pictures of a film are only there to look at while they wait for you; after that show available stills or a clear message.
      return gate?.content.kind === "film_look"
        ? <MediaBox p={p} card={gate} rate={rate} title="Pictures" />
        : (
          <div className="flex min-w-0 flex-col gap-4">
            {p.qa && p.qa.stills.length > 0 ? (
              <section aria-label="Pictures" className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="m-0 text-section font-semibold">Storyboard &amp; frame stills ({p.qa.stills.length})</h2>
                  <span className="text-small text-muted">Approved · rendered into video</span>
                </div>
                <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-4">
                  {p.qa.stills.map((src, i) => (
                    <li key={i} className="flex flex-col gap-1">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={src} alt={`Frame ${i + 1}`} width={180} height={320} loading="lazy" className="aspect-[9/16] w-full rounded-control border border-border bg-raised object-cover" />
                      <span className="text-small text-muted tabular-nums">Frame {i + 1}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : (
              <p data-testid="empty" className="m-0 rounded-card border border-dashed border-border p-pad text-body text-muted">{p.videoSrc ? "The pictures are done and the video is made from them." : "The test pictures show here when they are drawn and waiting for you."}</p>
            )}
            {p.film?.chat && (p.film.chat.messages.length > 0 || p.film.chat.pending !== null) ? <Chat p={p} card={undefined} /> : null}
          </div>
        );
    case "video":
      return (
        <div className="vpage-cols">
          <MediaBox p={p} card={gate} rate={rate} title="Video" />
          <div className="flex min-w-0 flex-col gap-4">
            <Box title="Quality check" testid="qa-box"><Quality p={p} /></Box>
            <Box title="Evidence" testid="evidence-box"><EvidenceTabPanel p={p} /></Box>
          </div>
        </div>
      );
    case "publish":
      return <PublishStep p={p} gate={gate} rate={rate} focusInstagram={rawTab === "instagram"} />;
    case "history":
      return <History p={p} />;
  }
}

function Quality({ p }: { p: VideoPage }) {
  if (!p.qa) return <p data-testid="empty" className="m-0 rounded-card border border-dashed border-border p-pad text-body text-muted">No quality check yet. It runs after the video is rendered.</p>;
  return (
    <>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {p.qa.findings.map((f) => (
          <li key={f.id} className="flex min-w-0 flex-wrap items-baseline gap-2 text-body"><Pill tone={SEVERITY_WORDS[f.severity].tone}>{SEVERITY_WORDS[f.severity].label}</Pill><span className="min-w-0 [overflow-wrap:anywhere]">{f.text}</span></li>
        ))}
        {p.qa.findings.length === 0 ? <li className="text-body text-muted">The check recorded no findings.</li> : null}
      </ul>
      {p.qa.stills.length > 0 ? (
        <ul className="m-0 flex list-none flex-wrap gap-3 p-0">
          {p.qa.stills.map((src, i) => <li key={i}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={`Review still ${i + 1}`} width={108} height={192} loading="lazy" className="h-48 w-auto rounded-card bg-raised" /></li>)}
        </ul>
      ) : <p className="m-0 text-body text-muted">No review stills are available.</p>}
    </>
  );
}
