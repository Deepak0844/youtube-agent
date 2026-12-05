import { Suspense } from "react";
import { requireOwner } from "@/lib/auth/require-owner";
import { loadKeyring } from "@/server/db/master-key";
import { getMetaAppView } from "@/server/db/meta-app";
import { getPool } from "@/server/db/pool";
import { vaultStatus } from "@/server/db/vault";
import { Pill } from "@/ui/primitives/pill";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { MetaAppForm } from "./meta-app-form";

export const metadata = { title: "Instagram" };

// Session read happens inside <Suspense> (cacheComponents). No secret is ever read here.
export default function InstagramSettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned />
    </Suspense>
  );
}

async function Owned() {
  await requireOwner();
  const pool = getPool();
  const [vault, view] = await Promise.all([vaultStatus(pool, loadKeyring).catch(() => ({ status: "unreadable" as const })), getMetaAppView(pool)]);
  return (
    <div className="flex flex-col gap-layout">
      <header className="flex flex-col gap-1">
        <h1 className="text-page-title font-semibold tracking-tight">Instagram</h1>
        <p className="text-body text-muted">Your own Meta app. Instagram accounts connect through it, and posts go out from this computer.</p>
      </header>
      {vault.status !== "ok" ? (
        <div role="alert" className="rounded-card bg-pill-negative-bg p-pad text-body text-pill-negative-ink">
          Saving is off: the vault is not ready. Fix the vault key first.
        </div>
      ) : null}
      <section aria-labelledby="meta-h" className="flex max-w-2xl flex-col gap-5 rounded-card border border-border bg-surface p-pad">
        <div className="flex items-center justify-between gap-3">
          <h2 id="meta-h" className="text-title font-semibold">
            Meta app
          </h2>
          {view ? <Pill tone="positive">Saved</Pill> : <Pill>Not set up</Pill>}
        </div>
        <MetaAppForm view={view} disabled={vault.status !== "ok"} />
      </section>
    </div>
  );
}
