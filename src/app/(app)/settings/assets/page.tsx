import { Suspense } from "react";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { requireOwner } from "@/lib/auth/require-owner";
import { loadAssetSettings } from "@/server/db/asset-settings";
import { getPool } from "@/server/db/pool";
import { mediaSigner } from "@/server/db/queue-data";
import { listKept } from "@/server/storage/model-library";
import { storageRoot } from "@/server/storage/paths";
import { AssetSettingsForm } from "./asset-settings-form";
import { KeptObjects } from "./kept-objects";
import { RetentionPanel } from "./retention-panel";

export const metadata = { title: "Asset settings" };

// Reads the session (cookies), so it sits inside <Suspense> with a static frame.
export default function AssetSettings() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned />
    </Suspense>
  );
}

async function Owned() {
  await requireOwner();
  const view = await loadAssetSettings(getPool());
  const sign = await mediaSigner(getPool());
  const objects = (await listKept(storageRoot())).map((k) => ({ name: k.name, size: k.info.size, src: sign?.(`assets/library3d/${k.name}.jpg`) ?? null }));
  return (
    <div className="grid min-w-0 gap-layout xl:grid-cols-2 xl:items-start">
      <h1 className="text-page-title font-semibold tracking-tight xl:col-span-2">Asset settings</h1>
      <section aria-labelledby="cleanup-h" className="rounded-card border border-border bg-surface p-pad">
        <h2 id="cleanup-h" className="text-title font-semibold">Clean-up and upload limits</h2>
        <p className="mt-1 mb-3 text-body text-muted">
          Keep-marked and series-pinned files are never removed. Limit changes are audited.
        </p>
        <p role="note" className="mb-5 rounded-card bg-pill-warning-bg p-3 text-small text-pill-warning-ink">
          Unused library deletion is not scheduled yet; only finished upload working files are cleaned up.
        </p>
        <AssetSettingsForm view={view} />
      </section>
      <section aria-labelledby="retention-h" className="flex flex-col gap-3 rounded-card border border-border bg-surface p-pad">
        <h2 id="retention-h" className="text-title font-semibold">Clean up uploaded videos</h2>
        <p className="m-0 text-body text-muted">
          Removes intermediate working files after the retention window (keeps final video and Keep files).
        </p>
        <RetentionPanel />
      </section>
      <section aria-labelledby="objects-h" className="flex flex-col gap-3 rounded-card border border-border bg-surface p-pad xl:col-span-2">
        <h2 id="objects-h" className="text-title font-semibold">Kept 3D objects</h2>
        <p className="m-0 text-body text-muted">
          Reusable 3D props saved from previous films.
        </p>
        <KeptObjects objects={objects} />
      </section>
    </div>
  );
}
