import { Suspense } from "react";
import { requireOwner } from "@/lib/auth/require-owner";
import { loadKeyring } from "@/server/db/master-key";
import { listAccounts } from "@/server/db/instagram-accounts";
import { getMetaAppView } from "@/server/db/meta-app";
import { getPool } from "@/server/db/pool";
import { vaultStatus } from "@/server/db/vault";
import { Pill } from "@/ui/primitives/pill";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { InstagramAccounts, noticeFor } from "./accounts";
import { MetaAppForm } from "./meta-app-form";

export const metadata = { title: "Instagram" };

// Session read happens inside <Suspense> (cacheComponents). No secret is ever read here.
export default function InstagramSettingsPage({ searchParams }: PageProps<"/settings/instagram">) {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned searchParams={searchParams} />
    </Suspense>
  );
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 40) : undefined);

async function Owned({ searchParams }: { searchParams: PageProps<"/settings/instagram">["searchParams"] }) {
  await requireOwner();
  const pool = getPool();
  const q = await searchParams;
  const notice = noticeFor({ connected: one(q.connected), error: one(q.error) });
  const [vault, view, accounts] = await Promise.all([vaultStatus(pool, loadKeyring).catch(() => ({ status: "unreadable" as const })), getMetaAppView(pool), listAccounts(pool)]);
  return (
    <div className="grid min-w-0 gap-layout xl:grid-cols-2 xl:items-start">
      <header className="flex flex-col gap-1 xl:col-span-2">
        <h1 className="text-page-title font-semibold tracking-tight">Instagram</h1>
        <p className="m-0 text-body text-muted">Meta app credentials and connected Instagram accounts.</p>
      </header>
      {vault.status !== "ok" ? (
        <div role="alert" className="rounded-card bg-pill-negative-bg p-pad text-body text-pill-negative-ink xl:col-span-2">
          Saving is off: the vault is not ready. Fix the vault key first.
        </div>
      ) : null}
      <section aria-labelledby="meta-h" className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-surface p-pad">
        <div className="flex items-center justify-between gap-3">
          <h2 id="meta-h" className="text-title font-semibold">
            Meta app
          </h2>
          {view ? <Pill tone="positive">Saved</Pill> : <Pill>Not set up</Pill>}
        </div>
        <MetaAppForm view={view} disabled={vault.status !== "ok"} />
      </section>
      <section aria-labelledby="acct-h" className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-surface p-pad">
        <h2 id="acct-h" className="text-title font-semibold">
          Accounts
        </h2>
        {notice ? (
          <p role="status" className={`text-body ${notice.ok ? "text-positive" : "text-negative"}`}>
            {notice.text}
          </p>
        ) : null}
        <InstagramAccounts accounts={accounts} hasApp={!!view?.secretStored} hasIgApp={!!view?.igAppId && view.igSecretStored} />
      </section>
    </div>
  );
}
