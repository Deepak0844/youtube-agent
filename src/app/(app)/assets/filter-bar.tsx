"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn, control, fade, focusRing } from "@/ui/lib/cn";
import { Input } from "@/ui/primitives/input";

export interface AssetFilterOption {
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

/** Single-row toolbar for Assets: search input, Files/Trash toggle, and compact Type/From/Tag selects. */
export function AssetsToolbar({
  q,
  kind,
  source,
  tag,
  trash,
  kindOptions,
  sourceOptions,
  tagOptions,
  filesHref,
  trashHref,
  clearHref,
  filtered,
}: {
  q: string | undefined;
  kind: string | undefined;
  source: string | undefined;
  tag: string | undefined;
  trash: string | undefined;
  kindOptions: AssetFilterOption[];
  sourceOptions: AssetFilterOption[];
  tagOptions: AssetFilterOption[];
  filesHref: string;
  trashHref: string;
  clearHref: string;
  filtered: boolean;
}) {
  const router = useRouter();
  const pick = (options: AssetFilterOption[], val: string) => {
    const hit = options.find((o) => (o.value ?? "") === val);
    if (hit) router.push(hit.href);
  };

  return (
    <section aria-label="Filters" className="flex min-w-0 flex-wrap items-center gap-3 rounded-card border border-border bg-surface px-pad py-2.5">
      <form action="/assets" className="flex min-w-0 flex-1 basis-52 items-center">
        {kind ? <input type="hidden" name="kind" value={kind} /> : null}
        {source ? <input type="hidden" name="source" value={source} /> : null}
        {tag ? <input type="hidden" name="tag" value={tag} /> : null}
        {trash ? <input type="hidden" name="trash" value={trash} /> : null}
        <Input type="search" name="q" defaultValue={q} aria-label="Search by name" placeholder="Search by name..." maxLength={100} className="w-full sm:max-w-xs" />
      </form>

      <nav aria-label="Show" className="inline-flex rounded-control border border-border bg-ground p-0.5">
        <Link
          href={filesHref}
          aria-current={!trash ? "true" : undefined}
          className={cn(
            "inline-flex min-h-9 items-center rounded-[4px] px-2.5 text-small text-muted hover:text-text aria-[current=true]:bg-surface aria-[current=true]:font-medium aria-[current=true]:text-text sm:min-h-7",
            focusRing,
          )}
        >
          Files
        </Link>
        <Link
          href={trashHref}
          aria-current={trash === "1" ? "true" : undefined}
          className={cn(
            "inline-flex min-h-9 items-center rounded-[4px] px-2.5 text-small text-muted hover:text-text aria-[current=true]:bg-surface aria-[current=true]:font-medium aria-[current=true]:text-text sm:min-h-7",
            focusRing,
          )}
        >
          Trash
        </Link>
      </nav>

      <select aria-label="Type" value={kind ?? ""} onChange={(e) => pick(kindOptions, e.target.value)} className={selectCls}>
        {kindOptions.map((o) => (
          <option key={o.label} value={o.value ?? ""}>
            {o.value ? o.label : "Type: All"}
          </option>
        ))}
      </select>

      <select aria-label="From" value={source ?? ""} onChange={(e) => pick(sourceOptions, e.target.value)} className={selectCls}>
        {sourceOptions.map((o) => (
          <option key={o.label} value={o.value ?? ""}>
            {o.value ? o.label : "From: Any"}
          </option>
        ))}
      </select>

      {tagOptions.length > 1 ? (
        <select aria-label="Tag" value={tag ?? ""} onChange={(e) => pick(tagOptions, e.target.value)} className={selectCls}>
          {tagOptions.map((o) => (
            <option key={o.label} value={o.value ?? ""}>
              {o.value ? `#${o.label}` : "Tag: Any"}
            </option>
          ))}
        </select>
      ) : null}

      {filtered ? (
        <Link href={clearHref} className={cn("ml-auto text-small text-muted underline-offset-2 hover:text-text hover:underline", focusRing)}>
          Reset
        </Link>
      ) : null}
    </section>
  );
}
