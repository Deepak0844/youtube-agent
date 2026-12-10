import Link from "next/link";
import { Suspense } from "react";
import { requireOwner } from "@/lib/auth/require-owner";
import { FORMAT_WORDS, FORMATS, KIND_WORDS, KINDS, LANGUAGE_ORDER, LANGUAGE_WORDS, STATUSES, STATUS_WORDS, parseLibraryQuery, type LibraryFilter } from "@/server/core/videos-view";
import { getPool } from "@/server/db/pool";
import { loadInrRate } from "@/server/db/system-settings";
import { listVideos } from "@/server/db/videos-list";
import { Film } from "lucide-react";
import { clampPage, pageHref, parsePage } from "@/server/core/paging";
import { EmptyState } from "@/ui/states/empty-state";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { Pagination } from "@/ui/states/pagination";
import { TimeAgo } from "@/ui/states/time-ago";
import { Cell, DataHead, DataRow, DataTable, HeadCell, RowLink } from "@/ui/states/data-table";
import { formatUsd } from "@/ui/domain/spend-line";
import { Button } from "@/ui/primitives/button";
import { Pill } from "@/ui/primitives/pill";
import { VideosToolbar } from "./filter-bar";

export const metadata = { title: "Videos" };

// Videos (Doc 4 /videos, the old "Library"): every video, newest first, as a paged table. Filters, page and rows per
// page live in the address bar; changing a filter goes back to page 1.
export default function Library({ searchParams }: PageProps<"/videos">) {
  return (
    <Suspense fallback={<PageSkeleton variant="list" />}>
      <Owned searchParams={searchParams} />
    </Suspense>
  );
}

const one = (v: unknown) => (typeof v === "string" ? v : undefined);

async function Owned({ searchParams }: { searchParams: PageProps<"/videos">["searchParams"] }) {
  await requireOwner();
  const sp = await searchParams;
  const f = parseLibraryQuery(sp);
  let req = parsePage(sp);
  let { rows, total } = await listVideos(getPool(), f, req);
  const clamped = clampPage(req, total);
  if (clamped.page !== req.page) {
    req = clamped;
    ({ rows, total } = await listVideos(getPool(), f, req));
  }
  const rate = await loadInrRate(getPool());
  const filtered = Boolean(f.format || f.status || f.language || f.kind || f.q);
  const params = { format: f.format, status: f.status, language: f.language, kind: f.kind, q: f.q, page: one(sp.page), size: one(sp.size) };
  // Filter links go back to page 1 but keep the rows-per-page choice.
  const to = (over: Partial<Record<keyof LibraryFilter, string | undefined>>) => pageHref("/videos", params, over);

  return (
    <div className="flex min-w-0 flex-col gap-layout">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-page-title font-semibold tracking-tight">Videos</h1>
          <p className="m-0 text-body tabular-nums text-muted">{total === 1 ? "1 video" : `${total} videos`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="secondary"><Link href="/videos/new?format=long">New long video</Link></Button>
          <Button asChild><Link href="/videos/new?format=short">New short</Link></Button>
        </div>
      </div>

      <VideosToolbar
        q={f.q}
        format={f.format}
        formatOptions={[{ label: "All", value: undefined, href: to({ format: undefined }) }, ...FORMATS.map((s) => ({ label: FORMAT_WORDS[s], value: s, href: to({ format: s }) }))]}
        status={f.status}
        statusOptions={[{ label: "All", value: undefined, href: to({ status: undefined }) }, ...STATUSES.map((s) => ({ label: STATUS_WORDS[s].label, value: s, href: to({ status: s }) }))]}
        language={f.language}
        languageOptions={[{ label: "All", value: undefined, href: to({ language: undefined }) }, ...LANGUAGE_ORDER.map((s) => ({ label: LANGUAGE_WORDS[s], value: s, href: to({ language: s }) }))]}
        kind={f.kind}
        kindOptions={[{ label: "All", value: undefined, href: to({ kind: undefined }) }, ...KINDS.map((s) => ({ label: KIND_WORDS[s], value: s, href: to({ kind: s }) }))]}
        clearHref="/videos"
        filtered={filtered}
      />

      {rows.length === 0 ? (
        <EmptyState
          icon={Film}
          title="No videos yet"
          body="Start a video from any topic, story, or idea."
          action={<Button asChild><Link href="/videos/new?format=short">New short</Link></Button>}
          filtered={filtered ? { clearHref: "/videos" } : undefined}
        />
      ) : (
        <>
          <DataTable>
            <caption className="sr-only">Videos, newest first</caption>
            <DataHead>
              <HeadCell>Title</HeadCell>
              <HeadCell>Status</HeadCell>
              <HeadCell className="max-md:hidden">Language</HeadCell>
              <HeadCell className="max-md:hidden">Format</HeadCell>
              <HeadCell className="max-lg:hidden">Type</HeadCell>
              <HeadCell className="text-right">Cost</HeadCell>
              <HeadCell className="max-sm:hidden">Last activity</HeadCell>
            </DataHead>
            <tbody data-testid="library-list">
              {rows.map((v) => {
                const st = STATUS_WORDS[v.status];
                return (
                  <DataRow key={v.id} href={`/videos/${v.id}`} className="[&>td]:align-middle" >
                    <Cell className="min-w-[11rem] max-w-0 sm:w-[40%]">
                      <span data-video={v.id} className="block truncate" title={v.topic}>
                        <RowLink href={`/videos/${v.id}`}>{v.topic}</RowLink>
                        <span className="sr-only">, {LANGUAGE_WORDS[v.language]}, {formatUsd(v.costMicroUsd, rate)} so far</span>
                      </span>
                    </Cell>
                    <Cell><Pill tone={st.tone}>{st.label}</Pill></Cell>
                    <Cell className="text-muted max-md:hidden">{LANGUAGE_WORDS[v.language]}</Cell>
                    <Cell className="text-muted max-md:hidden">{FORMAT_WORDS[v.format]}</Cell>
                    <Cell className="text-muted max-lg:hidden">{KIND_WORDS[v.kind]}</Cell>
                    <Cell className="text-right tabular-nums">{formatUsd(v.costMicroUsd, rate)}</Cell>
                    <Cell className="text-muted max-sm:hidden"><TimeAgo at={v.lastActivity} /></Cell>
                  </DataRow>
                );
              })}
            </tbody>
          </DataTable>
          <Pagination page={req.page} size={req.size} total={total} hrefFor={(c) => pageHref("/videos", params, c)} />
        </>
      )}
    </div>
  );
}
