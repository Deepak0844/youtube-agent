"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn, focusRing } from "@/ui/lib/cn";
import { isActive, visibleAreas } from "@/ui/shell/nav-config";

/** Horizontal hub tabs for the current Settings group (You, AI and media, Money and safety, System). */
export function SettingsTabs() {
  const pathname = usePathname();
  const settings = visibleAreas().find((a) => a.area === "Settings");
  const section = settings?.sections?.find((s) => s.items.some((i) => isActive(i.href, pathname)));
  if (!section || section.items.length <= 1) return null;

  return (
    <nav aria-label={`${section.section} pages`} className="mb-layout flex min-w-0 flex-nowrap items-center gap-x-5 overflow-x-auto border-b border-border whitespace-nowrap">
      <span className="pb-2 text-small text-muted max-sm:hidden">{section.section}</span>
      {section.items.map((item) => {
        const active = isActive(item.href, pathname);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px inline-flex min-h-10 items-center border-b-2 pb-2 text-body transition-colors sm:min-h-8",
              active ? "border-text font-medium text-text" : "border-transparent text-muted hover:text-text",
              focusRing,
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
