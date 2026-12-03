import { Suspense } from "react";
import { Lightbulb } from "lucide-react";
import { clampPage, pageHref, parsePage } from "@/server/core/paging";
import { EmptyState } from "@/ui/states/empty-state";
import { Pagination } from "@/ui/states/pagination";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { requireOwner } from "@/lib/auth/require-owner";
import { connectedChannelOptions, listIdeas } from "@/server/db/ideas";
import { getPool } from "@/server/db/pool";
import { Button } from "@/ui/primitives/button";
import { Label } from "@/ui/primitives/label";
import { AddIdeaForm, IdeaCard } from "./idea-parts";
import { ResearchNowForm } from "./research-now";

export const metadata = { title: "Ideas" };

// The idea backlog. requireOwner() reads the cookie (request-time data), so it runs inside <Suspense> (cacheComponents).
export default function IdeasPage({ searchParams }: PageProps<"/ideas">) {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned searchParams={searchParams} />
    </Suspense>
  );
}

async function Owned({ searchParams }: { searchParams: PageProps<"/ideas">["searchParams"] }) {
  await requireOwner();
  const sp = await searchParams;
  const db = getPool();
  const channels = await connectedChannelOptions(db);
  const pick = typeof sp.channel === "string" ? sp.channel : "";
  // "none" = general ideas (no channel); a channel id = that channel's ideas; anything else shows all.
  const all = await listIdeas(db);
  const known = pick === "none" || channels.some((c) => c.channelId === pick);
  const ideas = pick === "none" ? all.filter((i) => !i.channelId) : known ? all.filter((i) => i.channelId === pick) : all;
  const shown = known ? pick : "";
  // One group per channel, general ideas last; the sort is stable, so each group keeps the list's own order.
  const rank = (id: string | null) => (id === null ? channels.length + 1 : channels.findIndex((c) => c.channelId === id) + 1 || channels.length);
  const grouped = [...ideas].sort((a, b) => rank(a.channelId) - rank(b.channelId));
  const req = clampPage(parsePage(sp), ideas.length);
  const pageRows = grouped.slice(req.offset, req.offset + req.limit);
  const groups = new Map<string, typeof pageRows>();
  for (const i of pageRows) {
    const name = i.channelId ? i.channelTitle || i.channelId : "General";
    groups.set(name, [...(groups.get(name) ?? []), i]);
  }
  const params = { channel: shown || undefined, page: typeof sp.page === "string" ? sp.page : undefined, size: typeof sp.size === "string" ? sp.size : undefined };
  return (
    <div className="grid min-w-0 gap-layout xl:grid-cols-[minmax(340px,420px)_minmax(0,1fr)] xl:items-start">
      <header className="xl:col-span-2">
        <h1 className="text-page-title font-semibold tracking-tight">Ideas</h1>
        <p className="mt-2 max-w-prose text-body text-muted">
          Topics to make next. Make a film opens the New video form filled in with the idea: nothing starts until you press Start film there. Ideas too like an old idea or an existing video are refused.
        </p>
      </header>
      <div className="flex min-w-0 flex-col gap-layout">
        <ResearchNowForm channels={channels} />
        <AddIdeaForm channels={channels} />
      </div>
      <section aria-labelledby="backlog-h" className="flex min-w-0 flex-col gap-3">
        <h2 id="backlog-h" className="text-title font-semibold">Backlog</h2>
        <form method="get" className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="filter-channel">Show channel</Label>
            <select id="filter-channel" name="channel" defaultValue={shown} className="min-h-11 rounded-control border border-control bg-surface px-4 text-body text-text">
              <option value="">All channels</option>
              <option value="none">General</option>
              {channels.map((c) => (
                <option key={c.channelId} value={c.channelId}>{c.title || c.channelId}</option>
              ))}
            </select>
          </div>
          <Button type="submit" variant="secondary">Filter</Button>
        </form>
        {ideas.length === 0 ? (
          <EmptyState icon={Lightbulb} title="No ideas yet" body="Add one above, or let research suggest some." filtered={shown ? { clearHref: "/ideas" } : undefined} />
        ) : (
          <>
            {[...groups].map(([name, rows]) => (
              <div key={name} className="flex min-w-0 flex-col gap-3">
                <h3 className="m-0 text-section font-semibold">{name}</h3>
                {name === "General" ? <p className="m-0 text-small text-muted">Topics that suit more than one channel. Pick the channel when you make the film.</p> : null}
                <ul aria-label={`${name} ideas`} className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(340px,100%),1fr))] gap-gap p-0">
                  {rows.map((i) => (
                    <li key={i.id} className="min-w-0 rounded-card border border-border bg-surface p-pad">
                      <IdeaCard idea={i} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {ideas.length > 25 ? <Pagination page={req.page} size={req.size} total={ideas.length} hrefFor={(c) => pageHref("/ideas", params, c)} /> : null}
          </>
        )}
      </section>
    </div>
  );
}
