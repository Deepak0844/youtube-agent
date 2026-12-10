import Link from "next/link";
import { cn, fade, focusRing } from "../lib/cn";
import { areaFor, isActive, visibleAreas, type Area, type NavItem } from "./nav-config";
import { AREA_ICONS } from "./rail";

function MenuLink({ item, active, count }: { item: NavItem; active: string | null; count?: number }) {
  const on = active !== null && isActive(item.href, active);
  return (
    <li>
      <Link
        href={item.href}
        aria-current={on ? "page" : undefined}
        className={cn(
          "flex min-h-11 items-center rounded-control border px-2.5 text-body sm:min-h-8",
          on ? "border-border bg-page font-medium text-text" : "border-transparent text-muted hover:bg-raised/80 hover:text-text",
          fade,
          focusRing,
        )}
      >
        <span className="flex-1">{item.label}</span>
        {count ? (
          <span className="rounded-full bg-pill-warning-bg px-1.5 text-small font-medium tabular-nums text-pill-warning-ink">
            {count}
            <span className="sr-only"> waiting</span>
          </span>
        ) : null}
      </Link>
    </li>
  );
}

/** The links of one area (spec §4.2); `active` marks the current page. Desktop Settings sidebar shows hub sections (sub-pages use top SettingsTabs). */
export function AreaLinks({ area: name, active, counts, compactSettings = false }: { area: Area; active: string | null; counts?: Record<string, number>; compactSettings?: boolean }) {
  const area = visibleAreas().find((a) => a.area === name);
  if (!area || area.area === "Home") return null;
  if (area.sections && compactSettings) {
    return (
      <ul className="flex flex-col gap-0.5">
        {area.sections.map((s) => {
          const first = s.items[0]!;
          const on = active !== null && s.items.some((i) => isActive(i.href, active));
          const sectionCount = s.items.reduce((sum, i) => sum + (counts?.[i.href] ?? 0), 0);
          return (
            <MenuLink
              key={s.section}
              item={{ ...first, label: s.section }}
              active={on ? first.href : null}
              count={sectionCount || undefined}
            />
          );
        })}
      </ul>
    );
  }
  return area.sections ? (
    <div className="flex flex-col gap-4">
      {area.sections.map((s) => (
        <div key={s.section}>
          <p className="px-2.5 pb-1 text-small text-faint">{s.section}</p>
          <ul className="flex flex-col gap-0.5">
            {s.items.map((i) => (
              <MenuLink key={i.href} item={i} active={active} count={counts?.[i.href]} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  ) : (
    <ul className="flex flex-col gap-0.5">
      {area.items.map((i) => (
        <MenuLink key={i.href} item={i} active={active} count={counts?.[i.href]} />
      ))}
    </ul>
  );
}

function AreaTitle({ area }: { area: Area }) {
  const Icon = AREA_ICONS[area];
  return (
    <p className="flex items-center gap-2 px-2.5 pb-3 text-section font-semibold">
      <Icon size={16} aria-hidden className="text-muted" />
      {area}
    </p>
  );
}

/** Desktop area menu beside the icon strip (layout C). Hidden on Home and while the path is not known yet. */
export function AreaMenu({ active, counts }: { active: string | null; counts?: Record<string, number> }) {
  if (active === null || areaFor(active) === "Home") return null;
  return (
    <aside className="sticky top-0 hidden h-dvh w-[var(--sidebar-width)] shrink-0 overflow-y-auto px-2 py-4 md:block">
      <AreaTitle area={areaFor(active)} />
      <nav aria-label="Primary">
        <AreaLinks area={areaFor(active)} active={active} counts={counts} compactSettings />
      </nav>
    </aside>
  );
}
