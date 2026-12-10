"use client";

import { useState } from "react";
import { cn, focusRing } from "@/ui/lib/cn";
import { Button } from "@/ui/primitives/button";
import { Pill } from "@/ui/primitives/pill";

export function PublishTabs({
  initialTab,
  hasInstagram,
  ytBadge,
  ytMeta,
  igSummary,
  ytNode,
  igNode,
}: {
  initialTab: "youtube" | "instagram";
  hasInstagram: boolean;
  ytBadge: { label: string; tone: "positive" | "info" | "negative" | "warning" | "neutral" };
  ytMeta: string | null;
  igSummary: string;
  ytNode: React.ReactNode;
  igNode: React.ReactNode;
}) {
  const [tab, setTab] = useState<"youtube" | "instagram">(hasInstagram ? initialTab : "youtube");

  const headerBar = (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4">
      <div role="tablist" aria-label="Publish platforms" className="flex items-center gap-4">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "youtube"}
          onClick={() => setTab("youtube")}
          className={cn(
            "inline-flex cursor-pointer items-center gap-2 border-0 border-b-2 bg-transparent py-2.5 text-body font-medium",
            tab === "youtube" ? "border-text text-text" : "border-transparent text-muted hover:text-text",
            focusRing,
          )}
        >
          YouTube
          <Pill tone={ytBadge.tone}>{ytBadge.label}</Pill>
        </button>
        {hasInstagram ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "instagram"}
            onClick={() => setTab("instagram")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 border-0 border-b-2 bg-transparent py-2.5 text-body font-medium",
              tab === "instagram" ? "border-text text-text" : "border-transparent text-muted hover:text-text",
              focusRing,
            )}
          >
            Instagram
            <Pill tone="neutral">Reel</Pill>
          </button>
        ) : null}
      </div>
      {tab === "youtube" && ytMeta ? (
        <span className="text-small text-muted [overflow-wrap:anywhere]">{ytMeta}</span>
      ) : null}
    </div>
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {tab === "youtube" ? (
        <>
          <section data-testid="publish-youtube" aria-label="YouTube" className="flex min-w-0 flex-col overflow-hidden rounded-card border border-border bg-surface">
            {headerBar}
            <div className="flex min-w-0 flex-col gap-4 p-pad">{ytNode}</div>
          </section>
          {hasInstagram ? (
            <section data-testid="instagram" aria-label="Instagram Reel" className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface px-4 py-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <h2 className="m-0 text-body font-semibold text-text">Instagram Reel</h2>
                <p className="m-0 text-small text-muted [overflow-wrap:anywhere]">{igSummary}</p>
              </div>
              <Button type="button" variant="secondary" onClick={() => setTab("instagram")}>
                Edit / Approve Instagram →
              </Button>
            </section>
          ) : null}
        </>
      ) : (
        <section data-testid="instagram" aria-label="Instagram Reel" className="flex min-w-0 flex-col overflow-hidden rounded-card border border-border bg-surface">
          {headerBar}
          <div className="flex min-w-0 flex-col gap-4 p-pad">{igNode}</div>
        </section>
      )}
    </div>
  );
}
