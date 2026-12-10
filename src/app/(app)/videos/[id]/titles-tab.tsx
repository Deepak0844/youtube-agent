import type { Check } from "@/server/core/seo";
import { getPool } from "@/server/db/pool";
import { loadSeoTab } from "@/server/db/seo";
import { loadThumbnailTab } from "@/server/db/thumbnail";
import { loadChapterLines, loadUploadDetails } from "@/server/db/upload-details";
import type { VideoPage } from "@/server/db/video-page";
import { Pill } from "@/ui/primitives/pill";
import { ApproveThumbnailForm, MakeThumbnailForm } from "./thumbnail-forms";
import { Box } from "./box";
import { CopyField, WriteTitlesForm, YoutubeComposer } from "./titles-forms";

const H = ({ children }: { children: React.ReactNode }) => <h3 className="m-0 text-section font-medium">{children}</h3>;

function Marks({ checks }: { checks: Check[] }) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
      {checks.map((c) => <li key={c.id}><Pill tone={c.ok ? "positive" : "warning"}>{c.ok ? "OK" : "Check"}: {c.label}</Pill></li>)}
    </ul>
  );
}

// The YouTube tab (id "titles"): three title options, the description, tags, pinned comment and upload details composer.
export async function TitlesTabPanel({ p }: { p: VideoPage }) {
  const t = await loadSeoTab(getPool(), p.head.id);
  const details = await loadUploadDetails(getPool(), p.head.id);
  const chapterLines = await loadChapterLines(getPool(), p.head.id);
  const thumb = p.head.format === "long" ? await loadThumbnailTab(getPool(), p.head.id) : null;
  const lang = p.head.language;
  const b = t.body;
  const seoRest = b ? (
    <details className="rounded-control border border-border bg-ground/40 px-3 py-2">
      <summary className="cursor-pointer text-small font-medium text-muted">Copy raw SEO &amp; pinned comment ({b.tags.length} tags · {b.tags.join(",").length}/450 chars)</summary>
      <div className="flex min-w-0 flex-col gap-2.5 pt-2.5">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <H>Description</H>
            <CopyField value={b.description} label="Copy description" />
          </div>
          <p lang={lang} className="m-0 max-w-[68ch] whitespace-pre-wrap text-small text-muted [overflow-wrap:anywhere]">{b.description}</p>
          <Marks checks={b.descriptionChecks} />
        </div>
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <H>Tags</H>
            <CopyField value={b.tags.join(", ")} label="Copy tags" />
          </div>
          <p lang={lang} className="m-0 max-w-[68ch] text-small text-muted [overflow-wrap:anywhere]">{b.tags.join(", ")}</p>
        </div>
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <H>Pinned comment</H>
            <CopyField value={b.pinnedComment} label="Copy pinned comment" />
          </div>
          <p lang={lang} className="m-0 max-w-[68ch] text-small text-muted [overflow-wrap:anywhere]">{b.pinnedComment}</p>
        </div>
      </div>
    </details>
  ) : null;

  return (
    <>
      <div data-testid="youtube-text" className="flex min-w-0 flex-col gap-3">
        <YoutubeComposer
          videoId={p.head.id}
          lang={lang}
          options={b?.options ?? []}
          headAction={<WriteTitlesForm videoId={p.head.id} again={b !== null} disabled={!t.canWrite || t.busy} />}
          seoRest={seoRest}
          details={details ? { value: details.saved ?? details.draft, saved: details.saved !== null } : null}
          channelTitle={details?.channelTitle ?? null}
          chapterLines={chapterLines}
        />
        {!t.canWrite && b === null ? <p className="m-0 text-small text-muted">Approve the script first to generate titles.</p> : null}
        {t.busy ? <p className="m-0 text-small text-muted">Writing titles now…</p> : null}
        {!t.busy && p.runStatus.seo === "failed" ? <p role="alert" className="m-0 text-small text-pill-negative-ink">Last run failed (see History). Regenerate to retry.</p> : null}
        {t.stale ? <p data-testid="titles-stale" className="m-0 text-small text-pill-negative-ink">Script changed. Regenerate to match.</p> : null}
        {b === null ? <p data-testid="empty" className="m-0 rounded-control border border-dashed border-border p-pad text-body text-muted">No titles yet.</p> : null}
      </div>
      {thumb ? (
        <Box title="Thumbnail" testid="thumbnail">
          {thumb.busy ? <p className="m-0 text-small text-muted">Drawing thumbnail…</p> : null}
          {!thumb.busy && thumb.failed ? <p role="alert" className="m-0 text-small text-pill-negative-ink">Last run failed (see History). Remake to retry.</p> : null}
          {thumb.src ? (
            // eslint-disable-next-line @next/next/no-img-element -- a signed media address of our own picture; next/image would need the host allow-listed
            <img data-testid="thumbnail-image" src={thumb.src} alt="The thumbnail card" width={640} height={360} className="h-auto max-w-full rounded-card bg-raised" />
          ) : thumb.hasCard ? <p className="m-0 text-small text-muted">Preview unavailable (media key locked).</p> : null}
          {thumb.hasCard && thumb.seenHash ? (thumb.approved ? <p data-testid="thumbnail-approved" className="m-0 text-body text-pill-positive-ink">Thumbnail approved.</p> : <ApproveThumbnailForm key={thumb.seenHash} videoId={p.head.id} seenHash={thumb.seenHash} />) : null}
          <MakeThumbnailForm videoId={p.head.id} again={thumb.hasCard} disabled={thumb.busy} pictures={thumb.pictures} />
        </Box>
      ) : null}
    </>
  );
}
