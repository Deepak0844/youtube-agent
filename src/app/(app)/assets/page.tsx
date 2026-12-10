import { Image as ImageIcon, Trash2 } from "lucide-react";
import { clampPage, pageHref, parsePage } from "@/server/core/paging";
import { EmptyState } from "@/ui/states/empty-state";
import { Pagination } from "@/ui/states/pagination";
import { Suspense } from "react";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/require-owner";
import { toCards } from "@/server/db/asset-cards";
import { loadAssetDays } from "@/server/db/asset-settings";
import { listAssets, listTags } from "@/server/db/assets";
import { getPool } from "@/server/db/pool";
import { Skeleton } from "@/ui/primitives/skeleton";
import { AssetGrid } from "./asset-grid";
import { AssetsToolbar } from "./filter-bar";
import { UploadZone } from "./upload-zone";

export const metadata = { title: "Assets" };

// requireOwner() and searchParams are request-time data, so they sit inside <Suspense> (cacheComponents). Filters are plain
// links and a GET search form: no client state, the address bar is the state.
export default function AssetsPage({ searchParams }: PageProps<"/assets">) {
  return (
    <Suspense
      fallback={
        <div aria-hidden className="flex min-w-0 flex-col gap-layout">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-96 w-full rounded-card" />
        </div>
      }
    >
      <Owned searchParams={searchParams} />
    </Suspense>
  );
}

const query = z.object({
  kind: z.enum(["image", "audio"]).optional().catch(undefined),
  source: z.enum(["upload", "generated", "stock", "found"]).optional().catch(undefined),
  tag: z.string().max(60).optional().catch(undefined),
  q: z.string().max(100).optional().catch(undefined),
  trash: z.literal("1").optional().catch(undefined),
});
type Q = z.infer<typeof query>;

const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const href = (q: Q, over: Partial<Record<keyof Q, string | undefined>>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...q, ...over })) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `/assets?${s}` : "/assets";
};

const EMPTY = {
  image: "No images yet. Drop some photos here to use them in a video.",
  audio: "No sound files yet. Drop some audio here to use it in a video.",
  all: "Nothing here yet. Drop some photos or sound files here to use them in a video.",
};

async function Owned({ searchParams }: { searchParams: PageProps<"/assets">["searchParams"] }) {
  await requireOwner();
  const raw = await searchParams;
  const q = query.parse({ kind: first(raw.kind), source: first(raw.source), tag: first(raw.tag), q: first(raw.q), trash: first(raw.trash) });
  const db = getPool();
  const [assets, tags] = await Promise.all([listAssets(db, { kind: q.kind, source: q.source, tag: q.tag, q: q.q, trash: q.trash === "1" }), listTags(db)]);
  const req = clampPage(parsePage(raw), assets.length);
  const [cards, { trashDays }] = await Promise.all([toCards(db, assets.slice(req.offset, req.offset + req.limit)), loadAssetDays(db)]);
  const params = { kind: q.kind, source: q.source, tag: q.tag, q: q.q, trash: q.trash, page: first(raw.page), size: first(raw.size) };
  const filtered = Boolean(q.kind || q.source || q.tag || q.q);

  return (
    <div className="flex min-w-0 flex-col gap-layout">
      <header className="flex flex-col gap-1">
        <h1 className="text-page-title font-semibold tracking-tight">Assets</h1>
        <p className="m-0 text-body text-muted">
          Images and sound files for your videos · {assets.length} shown · trash retained {trashDays} days.
        </p>
      </header>

      {q.trash ? null : <UploadZone />}

      <section aria-labelledby="files-h" className="flex min-w-0 flex-col gap-gap">
        <h2 id="files-h" className="sr-only">
          Files
        </h2>
        <AssetsToolbar
          q={q.q}
          kind={q.kind}
          source={q.source}
          tag={q.tag}
          trash={q.trash}
          filesHref={href(q, { trash: undefined })}
          trashHref={href(q, { trash: "1" })}
          kindOptions={[
            { label: "All", value: undefined, href: href(q, { kind: undefined }) },
            { label: "Images", value: "image", href: href(q, { kind: "image" }) },
            { label: "Sound", value: "audio", href: href(q, { kind: "audio" }) },
          ]}
          sourceOptions={[
            { label: "Any", value: undefined, href: href(q, { source: undefined }) },
            ...(["upload", "generated", "stock", "found"] as const).map((s) => ({
              label: s[0]!.toUpperCase() + s.slice(1),
              value: s,
              href: href(q, { source: s }),
            })),
          ]}
          tagOptions={[
            { label: "Any", value: undefined, href: href(q, { tag: undefined }) },
            ...tags.slice(0, 30).map((t) => ({ label: t, value: t, href: href(q, { tag: t }) })),
          ]}
          clearHref={q.trash ? "/assets?trash=1" : "/assets"}
          filtered={filtered}
        />

        {cards.length === 0 ? (
          <EmptyState icon={q.trash ? Trash2 : ImageIcon} title={q.trash ? "The trash is empty." : EMPTY[q.kind ?? "all"]} filtered={filtered ? { clearHref: q.trash ? "/assets?trash=1" : "/assets" } : undefined} />
        ) : (
          <>
            <AssetGrid cards={cards} trash={q.trash === "1"} trashDays={trashDays} />
            {assets.length > 25 ? <Pagination page={req.page} size={req.size} total={assets.length} hrefFor={(c) => pageHref("/assets", params, c)} /> : null}
          </>
        )}
      </section>
    </div>
  );
}
