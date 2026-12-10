import { existsSync } from "node:fs";
import path from "node:path";
import { instagramFull } from "@/server/core/seo";
import { listAccounts } from "@/server/db/instagram-accounts";
import { listPostsForVideo, REEL_COVER_PATH } from "@/server/db/instagram-posts";
import { storageRoot } from "@/server/storage/paths";
import { loadPostingTimes } from "@/server/db/posting-times";
import { getPool } from "@/server/db/pool";
import { loadSeoTab } from "@/server/db/seo";
import type { VideoPage } from "@/server/db/video-page";
import { InstagramPostPanel } from "./instagram-post-panel";
import { InstagramTextForm } from "./instagram-text-form";
import { ReelCover } from "./reel-cover";
import { CopyField, WriteTitlesForm } from "./titles-forms";

const SUB = ({ children }: { children: React.ReactNode }) => <h3 className="m-0 text-small font-semibold text-text">{children}</h3>;

// The Instagram tab (Shorts only): post or schedule the Reel to a connected account, or download it and copy the text.
// No YouTube text is shown here.
export async function InstagramTabPanel({ p }: { p: VideoPage }) {
  const pool = getPool();
  const [t, accounts, posts, times] = await Promise.all([loadSeoTab(pool, p.head.id), listAccounts(pool), listPostsForVideo(pool, p.head.id), loadPostingTimes(pool)]);
  const ig = t.body?.instagram;
  const lang = p.head.language;
  const hasCover = existsSync(path.join(storageRoot(), REEL_COVER_PATH(p.head.id)));
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h3 className="m-0 text-section font-semibold text-text">Instagram copy &amp; Reel</h3>
          <p className="m-0 text-small text-muted">Or post it yourself: download the video and copy the text.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {p.videoSrc ? (
            <a href={p.videoSrc} download={`reel-${p.head.id}.mp4`} className="inline-flex min-h-11 items-center rounded-control border border-control bg-page px-3 text-small font-medium text-text hover:bg-raised sm:min-h-8">
              Download video
            </a>
          ) : null}
          <WriteTitlesForm videoId={p.head.id} again={t.body !== null} disabled={!t.canWrite || t.busy} both />
        </div>
      </div>

      {!p.videoSrc ? <p className="m-0 text-small text-muted">No video yet. It can be downloaded after the video is made.</p> : null}
      {!t.canWrite && !ig ? <p className="m-0 text-small text-muted">Approve the script first to generate copy.</p> : null}
      {t.busy ? <p className="m-0 text-small text-muted">Writing copy now…</p> : null}
      {!t.busy && p.runStatus.seo === "failed" ? <p role="alert" className="m-0 text-small text-pill-negative-ink">Last run failed (see History). Regenerate to retry.</p> : null}
      {t.stale ? <p className="m-0 text-small text-pill-negative-ink">Script changed. Regenerate to match.</p> : null}

      {!ig ? (
        <p data-testid="empty" className="m-0 rounded-control border border-dashed border-border p-pad text-body text-muted">No Instagram text yet. Write titles or Regenerate to make it.</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-3 rounded-control border border-border bg-ground/40 p-3.5">
          <div data-testid="instagram-title" className="flex min-w-0 flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-small font-medium text-muted">Title · <span className="tabular-nums">{[...ig.title].length} chars</span> (first line of caption)</span>
              <CopyField value={ig.title} label="Copy Instagram title" />
            </div>
            <p lang={lang} className="m-0 rounded-control border border-border bg-page px-3 py-2 text-body font-medium text-text [overflow-wrap:anywhere]">{ig.title}</p>
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-small font-medium text-muted">Caption &amp; hashtags</span>
              <CopyField value={instagramFull(ig)} label="Copy Instagram caption" text="Copy all" />
            </div>
            <p data-testid="instagram-caption" lang={lang} className="m-0 whitespace-pre-wrap rounded-control border border-border bg-page p-3 text-body text-text [overflow-wrap:anywhere]">{instagramFull(ig)}</p>
          </div>

          {ig.altText ? (
            <div data-testid="instagram-alt" className="flex min-w-0 flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-small font-medium text-muted">Alt text · for Instagram accessibility &amp; search</span>
                <CopyField value={ig.altText} label="Copy Instagram alt text" />
              </div>
              <p lang={lang} className="m-0 rounded-control border border-border bg-page px-3 py-2 text-body text-text [overflow-wrap:anywhere]">{ig.altText}</p>
            </div>
          ) : null}

          {/* keyed by the text, so a Regenerate refills the boxes */}
          <InstagramTextForm key={instagramFull(ig)} videoId={p.head.id} title={ig.title} caption={ig.caption} hashtags={ig.hashtags.join(" ")} lang={lang} />
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-2.5 rounded-control border border-border bg-ground/40 p-3.5">
        <SUB>Post to Instagram</SUB>
        <InstagramPostPanel videoId={p.head.id} accounts={accounts} posts={posts} hasVideo={!!p.videoSrc} hasText={!!ig} hasCover={hasCover} times={times} />
      </div>

      {ig && p.videoSrc ? (
        <div className="flex min-w-0 flex-col gap-2.5 rounded-control border border-border bg-ground/40 p-3.5">
          <SUB>Reel cover</SUB>
          <ReelCover src={p.videoSrc} title={ig.title} videoId={p.head.id} canPost={accounts.length > 0} stills={p.coverStills} />
        </div>
      ) : null}
    </div>
  );
}
