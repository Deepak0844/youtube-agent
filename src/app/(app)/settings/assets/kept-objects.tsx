"use client";

import { useActionState } from "react";
import { Button } from "@/ui/primitives/button";
import { removeObjectAction, type ObjectState } from "../../videos/[id]/object-actions";

export interface KeptView { name: string; /** wide, deep, high, in metres */ size: number[]; src: string | null }

export function KeptObjects({ objects }: { objects: KeptView[] }) {
  if (objects.length === 0) return <p data-testid="empty" className="m-0 rounded-card border border-dashed border-border p-pad text-body text-muted">Nothing is kept yet. When a 3D film builds a new machine or tool, its video page offers to keep it.</p>;
  return (
    <ul data-testid="kept-objects" className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 xl:grid-cols-4">
      {objects.map((o) => <Kept key={o.name} object={o} />)}
    </ul>
  );
}

function Kept({ object }: { object: KeptView }) {
  const [state, remove, pending] = useActionState<ObjectState, FormData>(removeObjectAction, {});
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-card border border-border p-3">
      {object.src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a signed, private media link: not for the image optimiser
        <img src={object.src} alt={`The ${object.name}, seen from three sides`} width={320} height={320} loading="lazy" className="aspect-square w-full rounded-card bg-raised object-contain" />
      ) : null}
      <p className="m-0 text-body [overflow-wrap:anywhere]">{object.name}</p>
      <p className="m-0 text-small text-muted tabular-nums">{object.size.map((n) => Number(n.toFixed(1))).join(" × ")} m (wide, deep, high)</p>
      <form action={remove}>
        <input type="hidden" name="name" value={object.name} />
        <Button type="submit" variant="secondary" loading={pending} aria-label={`Remove ${object.name}`}>Remove</Button>
      </form>
      {state.message && !state.ok ? <p role="alert" className="m-0 text-small text-pill-negative-ink">{state.message}</p> : null}
    </li>
  );
}
