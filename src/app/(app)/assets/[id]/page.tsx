import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/require-owner";
import { toCards } from "@/server/db/asset-cards";
import { getAsset } from "@/server/db/assets";
import { getPool } from "@/server/db/pool";
import { Skeleton } from "@/ui/primitives/skeleton";
import { cutoutJobsFor } from "@/server/db/cutout-jobs";
import { KeepSwitch } from "../keep-switch";
import { CutoutForm } from "./cutout-form";
import { CutoutList } from "./cutout-list";

export const metadata = { title: "Asset" };

export default function AssetPage({ params }: PageProps<"/assets/[id]">) {
  return (
    <Suspense fallback={<Skeleton aria-hidden className="h-96 w-full rounded-card" />}>
      <Owned params={params} />
    </Suspense>
  );
}

async function Owned({ params }: { params: PageProps<"/assets/[id]">["params"] }) {
  await requireOwner();
  const id = z.uuid().safeParse((await params).id);
  const asset = id.success ? await getAsset(getPool(), id.data) : null;
  // Deliberately a page with its own <h1>, not notFound(): the session-required spec needs a heading on every page to prove denied responses carry no content.
  if (!asset)
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <h1 className="text-page-title font-semibold tracking-tight">File not found</h1>
        <Link href="/assets" className="text-small text-muted underline">
          All assets
        </Link>
      </div>
    );
  const [card] = await toCards(getPool(), [asset]);
  const derived = Object.keys(asset.derivedRefs);
  const cutouts = asset.kind === "image" && !asset.deletedAt ? await cutoutJobsFor(getPool(), asset.id) : null;

  return (
    <div className="flex min-w-0 flex-col gap-layout">
      <header className="border-b border-border pb-4">
        <Link href="/assets" className="text-small text-muted underline">
          All assets
        </Link>
        <h1 className="mt-2 text-page-title font-semibold tracking-tight [overflow-wrap:anywhere]">{asset.originalName}</h1>
        <p className="mt-1 text-small text-muted tabular-nums">
          {asset.kind === "image" ? "Image" : asset.kind === "video" ? "Clip" : "Sound"} · {asset.source} · {(asset.bytes / 1024).toFixed(0)} KB
          {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ""}
          {asset.durationS !== null ? ` · ${asset.durationS.toFixed(1)} s` : ""}
        </p>
        {asset.deletedAt ? <p className="mt-1 text-small text-pill-warning-ink">In the trash until {asset.purgeAt?.toISOString().slice(0, 10)}.</p> : null}
      </header>

      <div className="grid min-w-0 gap-layout lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          {card?.url ? (
            <section aria-label="Preview" className="overflow-hidden rounded-card border border-border bg-raised p-2">
              {asset.kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element -- a signed media URL
                <img src={card.url} alt={asset.caption ?? ""} className="max-h-96 w-full rounded-control object-contain" />
              ) : asset.kind === "audio" ? (
                <audio controls src={card.url} className="w-full" />
              ) : null}
            </section>
          ) : null}

          <section aria-labelledby="keep-h" className="flex flex-col gap-2 rounded-card border border-border bg-surface p-pad">
            <h2 id="keep-h" className="text-title font-semibold">
              Keep
            </h2>
            <KeepSwitch id={asset.id} keep={asset.keep} />
          </section>

          {asset.tags.length ? (
            <div className="flex flex-wrap gap-1.5">
              {asset.tags.map((tag) => (
                <span key={tag} className="rounded-control border border-border bg-surface px-2.5 py-0.5 text-small text-muted">
                  {tag}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {cutouts ? (
            <section aria-labelledby="cutout-h" className="flex flex-col gap-3 rounded-card border border-border bg-surface p-pad">
              <h2 id="cutout-h" className="text-title font-semibold">Cut-out</h2>
              <p className="m-0 text-small text-muted">Transparent cut-out copy (original kept).</p>
              <CutoutForm id={asset.id} />
              <CutoutList rows={cutouts.map((j) => ({ id: j.id, status: j.status, method: j.method, resultAssetId: j.resultAssetId, error: j.error, when: j.createdAt.toISOString().slice(0, 16).replace("T", " ") + " UTC" }))} />
            </section>
          ) : null}

          <section aria-labelledby="rights-h" className="rounded-card border border-border bg-surface p-pad">
            <h2 id="rights-h" className="text-title font-semibold">
              Rights
            </h2>
            <ul className="mt-2 flex flex-col gap-2 pl-4">
              {asset.rights.attestations.map((a, i) => (
                <li key={i} className="text-small text-muted">
                  <time dateTime={a.at} className="tabular-nums">{a.at.slice(0, 19).replace("T", " ")} UTC</time>: <span className="text-text">{a.text}</span>
                  {a.consent_likeness ? ", likeness cleared" : ""}
                  {a.consent_voice ? ", voice cleared" : ""}
                </li>
              ))}
            </ul>
          </section>

          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <section aria-labelledby="use-h" className="rounded-card border border-border bg-surface p-pad">
              <h2 id="use-h" className="text-title font-semibold">
                Used in
              </h2>
              <p className="mt-2 text-small text-muted">Usage tracking coming soon.</p>
            </section>

            <section aria-labelledby="versions-h" className="rounded-card border border-border bg-surface p-pad">
              <h2 id="versions-h" className="text-title font-semibold">
                Other versions
              </h2>
              <p className="mt-2 text-small text-muted">{derived.length ? derived.join(", ") : "None yet."}</p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
