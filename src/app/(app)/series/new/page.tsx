import { Suspense } from "react";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { requireOwner } from "@/lib/auth/require-owner";
import { connectedChannelOptions } from "@/server/db/ideas";
import { getPool } from "@/server/db/pool";
import { NewSeriesForm } from "./new-series-form";

export const metadata = { title: "New series" };

export default function NewSeriesPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned />
    </Suspense>
  );
}

async function Owned() {
  await requireOwner();
  const channels = await connectedChannelOptions(getPool());
  return (
    <div className="flex min-w-0 flex-col gap-layout">
      <header className="flex flex-col gap-1">
        <h1 className="text-page-title font-semibold tracking-tight">New series</h1>
        <p className="m-0 text-body text-muted">Share one channel, language, and look across episodes.</p>
      </header>
      <NewSeriesForm channels={channels} />
    </div>
  );
}
