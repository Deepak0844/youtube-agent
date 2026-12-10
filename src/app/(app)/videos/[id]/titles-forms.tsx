"use client";

import { Check as CheckIcon } from "lucide-react";
import { useActionState, useState } from "react";
import type { Check } from "@/server/core/seo";
import type { UploadDetails } from "@/server/core/upload-details";
import { Button } from "@/ui/primitives/button";
import { Pill } from "@/ui/primitives/pill";
import { cn } from "@/ui/lib/cn";
import { UploadDetailsForm } from "./details-form";
import { writeTitlesAction, type SeoState } from "./seo-actions";

const ANGLE: Record<string, string> = { clear: "Clear", curiosity: "Curiosity", number: "Number or surprise" };

function Marks({ checks }: { checks: Check[] }) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
      {checks.map((c) => <li key={c.id}><Pill tone={c.ok ? "positive" : "warning"}>{c.ok ? "OK" : "Check"}: {c.label}</Pill></li>)}
    </ul>
  );
}

/** Interactive Suggested titles + Upload details composer so clicking "Use" fills the editable Title input. */
export function YoutubeComposer({
  videoId,
  lang,
  options,
  headAction,
  seoRest,
  details,
  channelTitle,
  chapterLines,
}: {
  videoId: string;
  lang: string;
  options: Array<{ angle: string; text: string; checks: Check[] }>;
  headAction?: React.ReactNode;
  seoRest?: React.ReactNode;
  details: { value: UploadDetails; saved: boolean } | null;
  channelTitle: string | null;
  chapterLines: string | null;
}) {
  const initialIndex = details ? options.findIndex((o) => o.text === details.value.title) : -1;
  const [pickedIndex, setPickedIndex] = useState<number>(initialIndex);
  const [picked, setPicked] = useState<{ text: string; seq: number } | null>(null);
  const selectOption = (i: number, text: string) => {
    setPickedIndex(i);
    setPicked((prev) => ({ text, seq: (prev?.seq ?? 0) + 1 }));
  };

  return (
    <>
      {options.length > 0 ? (
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="m-0 text-small font-semibold text-text">Suggested titles ({options.length})</h3>
            {headAction}
          </div>
          <ol className="m-0 flex list-none flex-col divide-y divide-rule overflow-hidden rounded-control border border-border bg-page p-0">
            {options.map((o, i) => {
              const selected = pickedIndex === i;
              const hasBadCheck = o.checks.some((c) => !c.ok);
              return (
                <li
                  key={i}
                  data-testid="title-option"
                  className={cn(
                    "flex min-w-0 items-center justify-between gap-3 px-3 py-2.5",
                    selected && "bg-raised",
                  )}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span lang={lang} className="text-body font-medium text-text [overflow-wrap:anywhere]">{o.text}</span>
                    <span className="text-small text-muted">
                      {ANGLE[o.angle] ?? o.angle} · <span className="tabular-nums">{[...o.text].length} chars</span> · {hasBadCheck ? "Check" : "OK"}
                    </span>
                    {hasBadCheck ? <Marks checks={o.checks.filter((c) => !c.ok)} /> : null}
                  </div>
                  {details ? (
                    <Button type="button" variant={selected ? "primary" : "secondary"} onClick={() => selectOption(i, o.text)}>
                      {selected ? (
                        <>
                          <CheckIcon size={14} aria-hidden /> Selected
                        </>
                      ) : (
                        "Use"
                      )}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      ) : headAction ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 text-small font-semibold text-text">Title &amp; SEO copy</h3>
          {headAction}
        </div>
      ) : null}
      {details ? (
        <div data-testid="upload-details" className="flex min-w-0 flex-col gap-2">
          <UploadDetailsForm
            key={JSON.stringify(details.value)}
            videoId={videoId}
            details={details.value}
            saved={details.saved}
            channelTitle={channelTitle}
            chapterLines={chapterLines}
            pickedTitle={picked}
          />
        </div>
      ) : null}
      {seoRest}
    </>
  );
}

/** Copies one field to the clipboard. */
export function CopyField({ value, label, text = "Copy" }: { value: string; label: string; text?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="secondary"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        }, () => {});
      }}
    >
      {done ? "Copied" : text}
    </Button>
  );
}

/** "Write titles" / "Regenerate": queues the on-demand step. Free on the Claude Code route; otherwise it costs what the titles model costs. */
export function WriteTitlesForm({ videoId, again, disabled, both = false }: { videoId: string; again: boolean; disabled: boolean; both?: boolean }) {
  const [state, run, pending] = useActionState<SeoState, FormData>(writeTitlesAction, {});
  return (
    <form action={run} className="flex min-w-0 flex-wrap items-center gap-3">
      <input type="hidden" name="videoId" value={videoId} />
      <Button type="submit" variant="secondary" disabled={pending || disabled}>{again ? "Regenerate" : "Write titles"}</Button>
      {both ? <span className="text-small text-muted">This writes both the YouTube and Instagram text.</span> : null}
      {state.message ? <p role={state.ok ? "status" : "alert"} className={state.ok ? "m-0 text-body text-pill-positive-ink" : "m-0 text-body text-pill-negative-ink"}>{state.message}</p> : null}
    </form>
  );
}
