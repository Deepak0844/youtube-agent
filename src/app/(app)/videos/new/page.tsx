import { Suspense } from "react";
import { requireOwner } from "@/lib/auth/require-owner";
import { PageSkeleton } from "@/ui/states/page-skeleton";

export const metadata = { title: "New video" };

export default function NewVideo() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned />
    </Suspense>
  );
}

async function Owned() {
  await requireOwner();
  return (
    <div className="flex min-w-0 flex-col gap-layout">
      <header className="flex flex-col gap-1">
        <h1 className="text-page-title font-semibold tracking-tight">New video</h1>
        <p className="m-0 max-w-prose text-body text-muted">Say what the video is about. The studio writes a script and stops to ask you before it spends money or publishes anything.</p>
      </header>
      <p role="status" data-testid="no-engine" className="m-0 max-w-prose rounded-card border border-border bg-surface p-pad text-body">No video engine yet. The lemo engine is being built.</p>
    </div>
  );
}
