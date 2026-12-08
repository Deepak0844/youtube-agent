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

const H = ({ children }: { children: React.ReactNode }) => <h3 className="m-0 text-section font-medium">{children}</h3>;

// The Instagram tab (Shorts only): post or schedule the Reel to a connected account, or download it and post by hand. The
// text is written together with the YouTube text (one model call). No YouTube text is shown here.
export async function InstagramTabPanel({ p }: { p: VideoPage }) {
  const pool = getPool();
  const [t, accounts, posts, times] = await Promise.all([loadSeoTab(pool, p.head.id), listAccounts(pool), listPostsForVideo(pool, p.head.id), loadPostingTimes(pool)]);
  const ig = t.body?.instagram;
  const lang = p.head.language;
  const hasCover = existsSync(path.join(storageRoot(), REEL_COVER_PATH(p.head.id)));
  return (
    <>
      <H>Post to Instagram</H>
      <InstagramPostPanel videoId={p.head.id} accounts={accounts} posts={posts} hasVideo={!!p.videoSrc} hasText={!!ig} hasCover={hasCover} times={times} />
      <p className="m-0 text-small text-muted">Or post it yourself: download the video and copy the text.</p>
      {p.videoSrc
        ? <a href={p.videoSrc} download={`reel-${p.head.id}.mp4`} className="inline-flex min-h-11 w-fit items-center text-body underline sm:min-h-9">Download video</a>
        : <p className="m-0 text-body text-muted">No video yet. It can be downloaded after the video is made.</p>}
      <WriteTitlesForm videoId={p.head.id} again={t.body !== null} disabled={!t.canWrite || t.busy} both />
      {!t.canWrite ? <p className="m-0 text-small text-muted">Approve the script first: the text is written for the approved script.</p> : null}
      {t.busy ? <p className="m-0 text-small text-muted">Writing the text now.</p> : null}
      {!t.busy && p.runStatus.seo === "failed" ? <p role="alert" className="m-0 text-small text-pill-negative-ink">The last try failed (see History). Regenerate to try again.</p> : null}
      {t.stale ? <p className="m-0 text-small text-pill-negative-ink">The script changed after this was written. Regenerate to match it.</p> : null}
      {!ig ? <p data-testid="empty" className="m-0 max-w-[60ch] rounded-card border border-border bg-surface p-pad text-body text-muted">No Instagram text yet. Write titles or Regenerate to make it.</p> : (
        <>
          <H>Title</H>
          <div data-testid="instagram-title" className="flex min-w-0 flex-col gap-1">
            <span lang={lang} className="text-body font-medium [overflow-wrap:anywhere]">{ig.title}</span>
            <span className="text-small text-muted tabular-nums">{[...ig.title].length} characters. It is the first line of the caption.</span>
            <div><CopyField value={ig.title} label="Copy Instagram title" /></div>
          </div>

          <H>Caption</H>
          <p data-testid="instagram-caption" lang={lang} className="m-0 max-w-[68ch] whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{instagramFull(ig)}</p>
          <div><CopyField value={instagramFull(ig)} label="Copy Instagram caption" text="Copy all" /></div>
          {/* keyed by the text, so a Regenerate refills the boxes */}
          <InstagramTextForm key={instagramFull(ig)} videoId={p.head.id} title={ig.title} caption={ig.caption} hashtags={ig.hashtags.join(" ")} lang={lang} />

          {ig.altText ? (
            <>
              <H>Alt text</H>
              <div data-testid="instagram-alt" className="flex min-w-0 flex-col gap-1">
                <span lang={lang} className="text-body [overflow-wrap:anywhere]">{ig.altText}</span>
                <span className="text-small text-muted">Paste in Advanced settings, then Accessibility, then Alt text. Instagram search reads it.</span>
                <div><CopyField value={ig.altText} label="Copy Instagram alt text" /></div>
              </div>
            </>
          ) : null}

          {p.videoSrc ? (
            <>
              <H>Cover</H>
              <ReelCover src={p.videoSrc} title={ig.title} videoId={p.head.id} canPost={accounts.length > 0} stills={p.coverStills} />
            </>
          ) : null}
        </>
      )}
    </>
  );
}
