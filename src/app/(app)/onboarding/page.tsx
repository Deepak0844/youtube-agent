import Link from "next/link";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { Suspense } from "react";
import { requireOwner } from "@/lib/auth/require-owner";
import { dryRunChecks, onboardingSteps } from "@/server/core/onboarding";
import { loadOnboardingFacts } from "@/server/db/onboarding";
import { getPool } from "@/server/db/pool";
import { Button } from "@/ui/primitives/button";
import { Pill } from "@/ui/primitives/pill";
import { Progress } from "@/ui/primitives/progress";

export const metadata = { title: "Get started" };

export default function OnboardingPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned />
    </Suspense>
  );
}

async function Owned() {
  await requireOwner();
  const facts = await loadOnboardingFacts(getPool());
  const steps = onboardingSteps(facts);
  const checks = dryRunChecks(facts);
  const doneCount = steps.filter((s) => s.done).length;
  const pct = steps.length > 0 ? Math.round((doneCount / steps.length) * 100) : 0;

  return (
    <div className="grid min-w-0 gap-layout xl:grid-cols-2 xl:items-start">
      <header className="flex flex-col gap-3 xl:col-span-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-page-title font-semibold tracking-tight">Set up</h1>
          <span data-testid="progress" className="text-small tabular-nums text-muted">
            {`${doneCount} of ${steps.length} steps done (${pct}%)`}
          </span>
        </div>
        <Progress value={pct} aria-label="Setup completion" />
      </header>
      <ol className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(420px,100%),1fr))] items-start gap-3 p-0 xl:col-span-2">
        {steps.map((s, i) => (
          <li key={s.id} id={s.id === "dryrun" ? "dryrun" : undefined} data-testid={`step-${s.id}`} className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-surface p-pad">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-title font-semibold">{`${i + 1}. ${s.title}`}</h2>
              <Pill tone={s.done ? "positive" : "neutral"}>{s.done ? "Done" : "Not done"}</Pill>
            </div>
            <p className="m-0 max-w-prose text-body text-muted">{s.text}</p>
            {s.id === "dryrun" ? (
              <ul aria-label="Readiness checks" className="m-0 flex list-none flex-col gap-1 p-0 text-body">
                {checks.map((c) => (
                  <li key={c.label}>{`${c.ok ? "Ready" : "Missing"}: ${c.label}`}</li>
                ))}
              </ul>
            ) : (
              <div><Button asChild variant={s.done ? "secondary" : "primary"}><Link href={s.href}>{s.cta}</Link></Button></div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
