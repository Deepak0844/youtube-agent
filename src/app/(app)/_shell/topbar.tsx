import Link from "next/link";
import { Suspense } from "react";
import { Bell, Wallet } from "lucide-react";
import { requireOwner } from "@/lib/auth/require-owner";
import { getPool } from "@/server/db/pool";
import { loadInrRate } from "@/server/db/system-settings";
import { formatMoney } from "@/server/core/display-format";
import { getBudget } from "@/server/db/spend";
import { logoutAction } from "@/app/_actions/logout";
import { cn, focusRing } from "@/ui/lib/cn";
import { AccountMenu } from "@/ui/shell/account-menu";
import { CommandMenu } from "@/ui/shell/command-menu";
import { DesktopPopups } from "@/ui/shell/desktop-popups";
import { NotificationBell } from "./bell";
import { Mark } from "@/ui/shell/mark";
import { BreadcrumbsLive } from "@/ui/shell/nav-live";

const DEFAULT_DAY_CAP_USD = 15; // Doc 2 §4.5; used only until the budgets row is seeded

/** The top-bar sentence. A missing row uses the default cap; a null cap is "no limit" (never $0). */
export function spendTodayText(b: { spentMicroUsd: number; capMicroUsd: number | null } | null, rate: number | null = null): string {
  const usd = (micro: number) => formatMoney(micro, rate);
  const cap = b ? b.capMicroUsd : DEFAULT_DAY_CAP_USD * 1_000_000;
  const spent = usd(b?.spentMicroUsd ?? 0);
  return cap === null ? `${spent} today, no limit` : `${spent} of ${usd(cap)} today`;
}

// Real figure from `budgets` (scope "day"). Reads the session first (request-time data, so it sits inside <Suspense>).
async function SpendToday() {
  await requireOwner();
  let phone: string;
  let wide: string;
  try {
    const b = await getBudget(getPool(), "day");
    phone = spendTodayText(b);
    wide = spendTodayText(b, await loadInrRate(getPool()));
  } catch {
    phone = wide = "Spend unavailable";
  }
  // Phone and tablet: dollars only (the rupee text does not fit). lg and up: dollars and rupees.
  return (
    <>
      <span className="lg:hidden">{phone}</span>
      <span className="hidden lg:inline">{wide}</span>
    </>
  );
}

export function TopBar() {
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3 md:h-12 md:gap-4 md:px-gutter">
      <Link href="/" aria-label="AI Studio, home" className={cn("flex shrink-0 items-center gap-2 rounded-control text-text md:hidden", focusRing)}>
        <span aria-hidden className="flex size-7 items-center justify-center rounded-control bg-text text-page">
          <Mark size={16} />
        </span>
        <span className="hidden text-section font-semibold tracking-tight sm:inline">AI Studio</span>
      </Link>

      <div className="hidden min-w-0 md:block">
        <Suspense fallback={null}>
          <BreadcrumbsLive />
        </Suspense>
      </div>

      <div className="ml-auto flex min-w-0 items-center gap-1.5 md:gap-3">
        <CommandMenu />
        <p className="flex min-w-0 items-center gap-1.5 rounded-full border border-border px-2 py-1 text-small whitespace-nowrap text-muted md:px-2.5">
          <Wallet size={13} aria-hidden className="shrink-0" />
          <Suspense fallback="$– of $– today">
            <SpendToday />
          </Suspense>
        </p>
        <Suspense fallback={<Bell size={18} aria-hidden className="text-faint" />}>
          <NotificationBell />
        </Suspense>
        <AccountMenu signOut={logoutAction} />
        <DesktopPopups />
      </div>
    </header>
  );
}
