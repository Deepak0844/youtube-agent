import { Suspense } from "react";
import { requireOwner } from "@/lib/auth/require-owner";
import { filmBlocker } from "@/server/db/film-create";
import { connectedChannelOptions, ideaForFilm } from "@/server/db/ideas";
import { getPool } from "@/server/db/pool";
import { loadFilmStopInr } from "@/server/db/system-settings";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { NewFilmForm } from "./new-film-form";

export const metadata = { title: "New video" };

export default function NewVideo({ searchParams }: PageProps<"/videos/new">) {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned searchParams={searchParams} />
    </Suspense>
  );
}

async function Owned({ searchParams }: { searchParams: PageProps<"/videos/new">["searchParams"] }) {
  await requireOwner();
  const db = getPool();
  const [blocker, limitInr, channels, idea] = await Promise.all([filmBlocker(db), loadFilmStopInr(db), connectedChannelOptions(db), searchParams.then((sp) => ideaForFilm(db, sp.idea))]);
  return (
    <div className="flex min-w-0 flex-col gap-layout">
      <header className="flex flex-col gap-1">
        <h1 className="text-page-title font-semibold tracking-tight">New video</h1>
        <p className="m-0 max-w-prose text-body text-muted">Say what the film is about. The studio researches it, then stops for you to approve the plan before it makes anything. Nothing is published without your approval.</p>
      </header>
      {blocker ? <p role="status" data-testid="film-blocker" className="m-0 max-w-prose rounded-card bg-pill-warning-bg p-pad text-body text-pill-warning-ink">{blocker}</p> : null}
      <NewFilmForm key={idea?.id ?? "blank"} requestId={crypto.randomUUID()} limitInr={limitInr} channels={channels} idea={idea} />
    </div>
  );
}
