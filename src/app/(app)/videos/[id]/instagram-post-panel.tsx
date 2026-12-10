"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { SuggestedTimes } from "@/app/(app)/_shell/suggested-times";
import type { PostingTimes } from "@/server/core/posting-times";
import { confirmText } from "@/server/core/instagram-rules";
import type { IgAccountView } from "@/server/db/instagram-accounts";
import type { PostView } from "@/server/db/instagram-posts";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Pill } from "@/ui/primitives/pill";
import { cancelInstagramPostAction, queueInstagramPostAction, rescheduleInstagramPostAction, type IgState } from "./instagram-actions";

const IST = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const STATE: Record<PostView["state"], { label: string; tone?: "positive" | "warning" | "negative" }> = {
  scheduled: { label: "Waiting" },
  posting: { label: "Posting…" },
  posted: { label: "Posted", tone: "positive" },
  failed: { label: "Failed", tone: "negative" },
  missed: { label: "Missed", tone: "warning" },
  blocked: { label: "Needs reconnect", tone: "warning" },
  cancelled: { label: "Cancelled" },
  check_instagram: { label: "Check Instagram", tone: "warning" },
};

function Msg({ s }: { s: IgState }) {
  if (!s.message) return null;
  return <p role={s.ok ? "status" : "alert"} className={`m-0 text-small ${s.ok ? "text-muted" : "text-negative"}`}>{s.message}</p>;
}

/** "Already posted to @x on 5 Dec." when this Short already went (or may have gone) to that account. */
function earlierPost(posts: PostView[], username: string): string | null {
  const p = posts.find((x) => x.username === username && (x.state === "posted" || x.state === "check_instagram"));
  if (!p) return null;
  return p.state === "posted" ? `Already posted to @${username} on ${IST.format(p.dueAt)}.` : `It may already be on @${username}: check Instagram first.`;
}

function PostRow({ p, posts }: { p: PostView; posts: PostView[] }) {
  const [cancelS, cancel, cancelling] = useActionState<IgState, FormData>(cancelInstagramPostAction, {});
  const [moveS, move, moving] = useActionState<IgState, FormData>(rescheduleInstagramPostAction, {});
  const st = STATE[p.state];
  const waiting = p.state === "scheduled" || p.state === "missed" || p.state === "blocked";
  return (
    <li data-testid="instagram-post" data-state={p.state} className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Pill {...(st.tone ? { tone: st.tone } : {})}>{st.label}</Pill>
        <span className="text-body">@{p.username}</span>
        <span className="text-small text-muted tabular-nums">{p.kind === "now" && p.state !== "scheduled" ? IST.format(p.dueAt) : `${IST.format(p.dueAt)} IST`}</span>
        {p.permalink ? <a href={p.permalink} target="_blank" rel="noreferrer" className="text-body underline">Open the Reel</a> : null}
      </div>
      {p.reason ? <p className={`m-0 text-small ${p.state === "check_instagram" || p.state === "failed" ? "text-negative" : "text-muted"}`}>{p.reason}</p> : null}
      {waiting ? (
        <div className="flex flex-wrap items-end gap-2">
          <form action={move} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="postId" value={p.id} />
            <label className="flex flex-col gap-1 text-small">{p.state === "missed" ? "Pick a new time (IST)" : "Change time (IST)"}
              <Input type="datetime-local" name="when" required className="w-auto" />
            </label>
            <Button type="submit" variant="secondary" disabled={moving}>Save time</Button>
          </form>
          {p.state === "missed" ? (
            <form action={move} onSubmit={(e) => { if (!window.confirm([confirmText(p.username), earlierPost(posts, p.username)].filter(Boolean).join(" "))) e.preventDefault(); }}>
              <input type="hidden" name="postId" value={p.id} />
              <input type="hidden" name="when" value="" />
              <Button type="submit" disabled={moving}>Post now</Button>
            </form>
          ) : null}
          <form action={cancel}>
            <input type="hidden" name="postId" value={p.id} />
            <Button type="submit" variant="secondary" disabled={cancelling}>Cancel</Button>
          </form>
        </div>
      ) : null}
      <Msg s={cancelS} />
      <Msg s={moveS} />
    </li>
  );
}

export function InstagramPostPanel({ videoId, accounts, posts, hasVideo, hasText, hasCover, times }: { times: PostingTimes | null; videoId: string; accounts: IgAccountView[]; posts: PostView[]; hasVideo: boolean; hasText: boolean; hasCover: boolean }) {
  const usable = accounts.filter((a) => a.status === "ok");
  const [pickedId, setAccountId] = useState(usable[0]?.id ?? "");
  // If the picked account is no longer usable (list changed after a refresh), the first one is shown AND used: the box and the post always agree.
  const accountId = usable.some((a) => a.id === pickedId) ? pickedId : (usable[0]?.id ?? "");
  const [at, setAt] = useState("");
  // Uncontrolled: a time typed before the page finished loading is kept, then read here.
  const atBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (atBox.current?.value) setAt(atBox.current.value);
  }, []);
  const [asking, setAsking] = useState<"now" | "schedule" | null>(null);
  const [state, action, pending] = useActionState<IgState, FormData>(async (prev, form) => {
    const r = await queueInstagramPostAction(prev, form);
    setAsking(null);
    return r;
  }, {});
  const username = usable.find((a) => a.id === accountId)?.username ?? "";
  const before = earlierPost(posts, username);

  if (accounts.length === 0) {
    return (
      <p data-testid="instagram-connect" className="m-0 text-body text-muted">
        To post from here, <a href="/settings/instagram" className="underline">connect an Instagram account in Settings</a>.
      </p>
    );
  }
  const ready = hasVideo && hasText && usable.length > 0;
  return (
    <div data-testid="instagram-post-panel" className="flex min-w-0 flex-col gap-3">
      {!hasVideo ? <p className="m-0 text-small text-muted">Posting opens once the video is made.</p> : null}
      {hasVideo && !hasText ? <p className="m-0 text-small text-muted">Write the Instagram text first.</p> : null}
      {usable.length === 0 ? <p className="m-0 text-small text-negative">No account is ready: confirm or reconnect one in Settings.</p> : null}
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="videoId" value={videoId} />
        <input type="hidden" name="when" value={asking === "schedule" ? at : ""} />
        <div className="flex flex-wrap items-end gap-2.5">
          <label className="flex min-w-[9rem] flex-1 flex-col gap-1 text-small font-medium text-muted">Account
            <select name="accountId" value={accountId} onChange={(e) => { setAccountId(e.target.value); setAsking(null); }} className="min-h-11 w-full rounded-control border border-control bg-page px-3 text-body text-text sm:min-h-8">
              {usable.map((a) => <option key={a.id} value={a.id}>@{a.username}</option>)}
            </select>
          </label>
          <Button type="button" disabled={!ready || pending} onClick={() => setAsking("now")}>Post now</Button>
          <label className="flex min-w-[11rem] flex-1 flex-col gap-1 text-small font-medium text-muted">Or schedule (IST)
            <input ref={atBox} type="datetime-local" defaultValue="" onChange={(e) => { setAt(e.target.value); setAsking(null); }} className="min-h-11 w-full rounded-control border border-control bg-page px-3 text-body text-text sm:min-h-8" />
          </label>
          <Button type="button" variant="secondary" disabled={!ready || pending || !at} onClick={() => setAsking("schedule")}>Schedule</Button>
        </div>
        {asking ? (
          <div role="alertdialog" aria-label="Confirm Instagram post" data-testid="instagram-confirm" className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-raised p-pad">
            <p className="m-0 text-body">{confirmText(username)}{before ? ` ${before}` : ""}</p>
            {before ? <input type="hidden" name="again" value="1" /> : null}
            <Button type="submit" disabled={pending}>{asking === "now" ? "Yes, post now" : "Yes, schedule"}</Button>
            <Button type="button" variant="secondary" onClick={() => setAsking(null)}>Back</Button>
          </div>
        ) : null}
      </form>
      <SuggestedTimes times={times} borrowed onPick={(v) => { if (atBox.current) atBox.current.value = v; setAt(v); setAsking(null); }} />
      <p className="m-0 text-small text-muted">{hasCover ? "Uses the cover you saved below." : "Uses the first frame as the cover, unless you save one below."} A scheduled post needs the app running at that time; if it is not, the post waits for you.</p>
      <Msg s={state} />
      {posts.length > 0 ? <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">{posts.map((p) => <PostRow key={p.id} p={p} posts={posts} />)}</ul> : null}
    </div>
  );
}
