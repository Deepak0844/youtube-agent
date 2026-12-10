import Link from "next/link";
import { Suspense } from "react";
import { Lightbulb } from "lucide-react";
import { RESEARCH_CAP_USD, SEEDS_CAP_USD } from "@/server/core/idea-research";
import { formatIst, formatMoney } from "@/server/core/display-format";
import { requireOwner } from "@/lib/auth/require-owner";
import { ideaChannels, lastResearchAt, listIdeas } from "@/server/db/ideas";
import { getPool } from "@/server/db/pool";
import { loadResearch } from "@/server/db/research";
import { loadInrRate } from "@/server/db/system-settings";
import { cn, focusRing } from "@/ui/lib/cn";
import { Button } from "@/ui/primitives/button";
import { Label } from "@/ui/primitives/label";
import { EmptyState } from "@/ui/states/empty-state";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { ChannelsTab } from "./channels-tab";
import { ChannelType, HeaderActions, selectClass } from "./header-actions";
import { IdeaList } from "./idea-list";

export const metadata = { title: "Ideas" };

// requireOwner() reads the cookie (request-time data), so it runs inside <Suspense> (cacheComponents).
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
  const channels = await ideaChannels(db);
  const pick = typeof sp.channel === "string" ? sp.channel : "";
  const chosen = channels.find((c) => c.channelId === pick) ?? (channels.length === 1 && !pick ? channels[0]! : null);
  // "none" = general ideas (no channel); a channel id = that channel's ideas; anything else shows all.
  const shown = pick === "none" || channels.some((c) => c.channelId === pick) ? pick : "";
  const tab = sp.tab === "channels" ? "channels" : "ideas";
  const [all, last, rate, research] = await Promise.all([
    listIdeas(db),
    lastResearchAt(db, chosen?.channelId ?? null),
    loadInrRate(db),
    // The channels tab always shows one channel: the picked one, else the first.
    loadResearch(db, (chosen ?? channels[0])?.channelId ?? null),
  ]);
  const ideas = shown === "none" ? all.filter((i) => !i.channelId) : shown ? all.filter((i) => i.channelId === shown) : all;
  const href = (t: string) => `/ideas?${new URLSearchParams({ ...(t === "channels" ? { tab: t } : {}), ...(shown ? { channel: shown } : {}) })}`;
  return (
    <div className="flex min-w-0 flex-col gap-layout">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-page-title font-semibold tracking-tight">Ideas</h1>
          <p className="m-0 text-small text-muted">
            {ideas.length} ideas · {last ? `Last research: ${formatIst(last)}` : "No research yet"} · <span data-testid="search-counter" className="tabular-nums">Searches today: {research.searchesToday} of {research.searchStop}</span>
          </p>
        </div>
        <HeaderActions channels={channels} picked={shown} cost={formatMoney(Math.round((SEEDS_CAP_USD + RESEARCH_CAP_USD) * 1_000_000), rate)} />
      </header>

      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3 border-b border-border pb-2">
        <nav aria-label="Ideas views" className="-mb-2 flex gap-5">
          {([["ideas", "Ideas"], ["channels", "Channels I learn from"]] as const).map(([t, label]) => (
            <Link key={t} href={href(t)} aria-current={tab === t ? "page" : undefined} className={cn("flex min-h-11 items-center border-b-2 border-transparent text-body font-medium text-muted aria-[current=page]:border-text aria-[current=page]:text-text sm:min-h-9", focusRing)}>
              {label}
            </Link>
          ))}
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          <form method="get" className="flex flex-wrap items-center gap-2">
            {tab === "channels" ? <input type="hidden" name="tab" value="channels" /> : null}
            <Label htmlFor="filter-channel" className="sr-only">Channel</Label>
            <select id="filter-channel" name="channel" defaultValue={shown} className={selectClass}>
              <option value="">All channels</option>
              <option value="none">General</option>
              {channels.map((c) => <option key={c.channelId} value={c.channelId}>{c.title || c.channelId}</option>)}
            </select>
            <Button type="submit" variant="secondary">Show</Button>
          </form>
          {chosen ? <ChannelType key={chosen.id} row={chosen.id} type={chosen.type} /> : null}
        </div>
      </div>

      {tab === "channels" ? (
        <ChannelsTab channel={chosen ?? channels[0] ?? null} v={research} />
      ) : ideas.length === 0 ? (
        <EmptyState icon={Lightbulb} title="No ideas yet" body="Press Find new ideas, or add your own." filtered={shown ? { clearHref: "/ideas" } : undefined} />
      ) : (
        <IdeaList ideas={ideas} showChannel={!shown && channels.length > 1} />
      )}
    </div>
  );
}
