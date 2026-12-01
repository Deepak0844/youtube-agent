"use client";

import { useEffect, useRef } from "react";
import { cn, focusRing } from "../lib/cn";

/**
 * A pop-up on a native <details>: the content stays mounted while closed, so a typed note or a form's message survives a
 * page refresh and a close. Esc and an outside click close it; an outside click leaves it open while it shows an error.
 */
export function Pop({ label, name, testid, children, className }: { label: React.ReactNode; name?: string; testid?: string; children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const el = ref.current;
      if (el?.open && !el.contains(e.target as Node) && !el.querySelector('[role="alert"]')) el.open = false;
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  return (
    <details
      ref={ref}
      className="pop relative"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !ref.current?.open) return;
        ref.current.open = false;
        ref.current.querySelector("summary")?.focus();
      }}
    >
      <summary aria-label={name} data-testid={testid} className={cn("flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-control border border-control bg-surface px-3 text-body whitespace-nowrap sm:min-h-9 [&::-webkit-details-marker]:hidden", focusRing)}>
        {label}
      </summary>
      <div className={cn("pop-panel absolute right-0 top-full z-20 mt-1 flex max-h-[70dvh] w-80 max-w-[calc(100vw-2rem)] flex-col gap-3 overflow-y-auto rounded-card border border-border bg-surface p-pad overlay-lift", className)}>{children}</div>
    </details>
  );
}
