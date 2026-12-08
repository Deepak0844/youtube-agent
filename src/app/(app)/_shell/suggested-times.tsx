"use client";

import Link from "next/link";
import { nextSlot, slotLabel, type PostingTimes } from "@/server/core/posting-times";
import { Button } from "@/ui/primitives/button";

/** Up to 3 times beside a schedule box. A tap only fills the box; nothing is scheduled by it. */
export function SuggestedTimes({ times, borrowed = false, disabled = false, onPick }: { times: PostingTimes | null; borrowed?: boolean; disabled?: boolean; onPick: (value: string) => void }) {
  const blocks = times?.blocks.slice(0, 3) ?? [];
  if (blocks.length === 0) {
    return <p className="m-0 text-small text-muted"><Link href="/settings/schedule" className="underline">No suggested times yet</Link></p>;
  }
  return (
    <div data-testid="suggested-times" className="flex min-w-0 flex-col items-start gap-2">
      <span className="text-small text-muted">Suggested times (when similar Shorts did well)</span>
      {blocks.map((b) => (
        // The clock is read on the click, never during render.
        <Button key={b.hour} type="button" variant="secondary" disabled={disabled} className="h-auto whitespace-normal text-left" onClick={() => onPick(nextSlot(b.hour, new Date()))}>
          {slotLabel(b, borrowed)}
        </Button>
      ))}
    </div>
  );
}
