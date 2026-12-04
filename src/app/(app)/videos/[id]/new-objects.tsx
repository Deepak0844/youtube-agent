"use client";

import { useActionState } from "react";
import type { FilmPanelData } from "@/server/db/video-page";
import { Button } from "@/ui/primitives/button";
import { keepObjectAction, type ObjectState } from "./object-actions";

// The machines and tools this film built itself, each of which can be kept for later films.

export function NewObjects({ videoId, objects }: { videoId: string; objects: FilmPanelData["objects"] }) {
  return (
    <div data-testid="new-objects" className="flex min-w-0 flex-col gap-2">
      <h3 className="m-0 text-body font-semibold">New objects in this film</h3>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {objects.map((o) => <NewObject key={o.name} videoId={videoId} object={o} />)}
      </ul>
    </div>
  );
}

function NewObject({ videoId, object }: { videoId: string; object: FilmPanelData["objects"][number] }) {
  const [state, keep, pending] = useActionState<ObjectState, FormData>(keepObjectAction, {});
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-3 rounded-card border border-border p-3">
      {object.src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a signed, private media link: not for the image optimiser
        <img src={object.src} alt={`The ${object.name}, seen from three sides`} width={160} height={160} loading="lazy" className="size-40 rounded-card bg-raised object-contain" />
      ) : null}
      <span className="min-w-0 flex-1 text-body [overflow-wrap:anywhere]">{object.name}</span>
      {object.kept ? (
        <span className="text-body text-muted">Kept</span>
      ) : (
        <form action={keep}>
          <input type="hidden" name="videoId" value={videoId} />
          <input type="hidden" name="name" value={object.name} />
          <Button type="submit" variant="secondary" loading={pending} aria-label={`Keep ${object.name}`}>Keep</Button>
        </form>
      )}
      {state.message && !state.ok ? <p role="alert" className="m-0 w-full text-small text-pill-negative-ink">{state.message}</p> : null}
    </li>
  );
}
