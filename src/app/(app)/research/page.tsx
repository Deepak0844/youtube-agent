import { redirect } from "next/navigation";
import { Suspense } from "react";
import { requireOwner } from "@/lib/auth/require-owner";
import { PageSkeleton } from "@/ui/states/page-skeleton";

// Research moved into the Ideas page. Old links and bookmarks still work.
export default function ResearchPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Moved />
    </Suspense>
  );
}

async function Moved(): Promise<never> {
  await requireOwner();
  redirect("/ideas?tab=channels");
}
