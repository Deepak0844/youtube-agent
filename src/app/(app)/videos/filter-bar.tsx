"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn, control, fade, focusRing } from "@/ui/lib/cn";

export interface FilterOption {
  label: string;
  value: string | undefined;
  href: string;
}

const selectCls = cn(
  "min-h-11 rounded-control border border-control bg-surface px-3 text-small text-text sm:min-h-8",
  control,
  fade,
  focusRing,
);

/** Single-row toolbar for Videos: title search + segmented Format links + compact dropdown selects for Status, Language, Type. */
export function VideosToolbar({
  q,
  format,
  formatOptions,
  status,
  statusOptions,
  language,
  languageOptions,
  kind,
  kindOptions,
  clearHref,
  filtered,
}: {
  q?: string;
  format: string | undefined;
  formatOptions: FilterOption[];
  status: string | undefined;
  statusOptions: FilterOption[];
  language: string | undefined;
  languageOptions: FilterOption[];
  kind: string | undefined;
  kindOptions: FilterOption[];
  clearHref: string;
  filtered: boolean;
}) {
  const router = useRouter();
  const pick = (options: FilterOption[], val: string) => {
    const hit = options.find((o) => (o.value ?? "") === val);
    if (hit) router.push(hit.href);
  };

  return (
    <section aria-label="Filters" className="flex min-w-0 flex-wrap items-center gap-2.5 rounded-card border border-border bg-surface px-pad py-2.5">
      <form method="get" action="/videos" className="relative flex min-w-[12rem] flex-1 items-center">
        {format ? <input type="hidden" name="format" value={format} /> : null}
        {status ? <input type="hidden" name="status" value={status} /> : null}
        {language ? <input type="hidden" name="language" value={language} /> : null}
        {kind ? <input type="hidden" name="kind" value={kind} /> : null}
        <Search size={14} aria-hidden className="pointer-events-none absolute left-3 text-faint" />
        <input
          type="search"
          name="q"
          defaultValue={q ?? ""}
          aria-label="Filter by title"
          placeholder="Filter by title..."
          className={cn("min-h-11 w-full rounded-control border border-control bg-ground/60 pl-8 pr-3 text-small text-text placeholder:text-faint sm:min-h-8", focusRing)}
        />
      </form>

      <nav aria-label="Format" className="inline-flex rounded-control border border-border bg-ground p-0.5">
        {formatOptions.map((o) => (
          <Link
            key={o.label}
            href={o.href}
            aria-current={format === o.value ? "true" : undefined}
            className={cn(
              "inline-flex min-h-9 items-center rounded-[4px] px-2.5 text-small text-muted hover:text-text aria-[current=true]:bg-surface aria-[current=true]:font-medium aria-[current=true]:text-text sm:min-h-7",
              focusRing,
            )}
          >
            {o.label}
          </Link>
        ))}
      </nav>

      <label className="flex items-center gap-1.5 text-small text-muted">
        <span className="sr-only">Status</span>
        <select aria-label="Status" value={status ?? ""} onChange={(e) => pick(statusOptions, e.target.value)} className={selectCls}>
          {statusOptions.map((o) => (
            <option key={o.label} value={o.value ?? ""}>
              {o.value ? o.label : "Status: All"}
            </option>
          ))}
        </select>
      </label>

      <label className="flex items-center gap-1.5 text-small text-muted">
        <span className="sr-only">Language</span>
        <select aria-label="Language" value={language ?? ""} onChange={(e) => pick(languageOptions, e.target.value)} className={selectCls}>
          {languageOptions.map((o) => (
            <option key={o.label} value={o.value ?? ""}>
              {o.value ? o.label : "Language: All"}
            </option>
          ))}
        </select>
      </label>

      {kindOptions.length > 2 ? (
        <label className="flex items-center gap-1.5 text-small text-muted">
          <span className="sr-only">Type</span>
          <select aria-label="Type" value={kind ?? ""} onChange={(e) => pick(kindOptions, e.target.value)} className={selectCls}>
            {kindOptions.map((o) => (
              <option key={o.label} value={o.value ?? ""}>
                {o.value ? o.label : "Type: All"}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {filtered ? (
        <Link href={clearHref} className={cn("ml-auto text-small text-muted underline-offset-2 hover:text-text hover:underline", focusRing)}>
          Reset filters
        </Link>
      ) : null}
    </section>
  );
}
