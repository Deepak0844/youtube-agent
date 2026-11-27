import { Suspense } from "react";
import { requireOwner } from "@/lib/auth/require-owner";
import { getPool } from "@/server/db/pool";
import { resolveRoute } from "@/server/db/media-registry";
import { characterCandidates } from "@/server/db/video-characters";
import { listAccounts } from "@/server/db/youtube-channels";
import { maxLongMinutes as readMaxLongMinutes } from "@/server/db/system-settings";
import { LONG_HARD_MAX_MINUTES } from "@/server/core/long-form";
import { NO_HELPER } from "@/server/core/lemo";
import { lemoHelperFromEnv } from "@/server/providers/lemo-helper";
import { listLemoStyles } from "@/server/storage/lemo-folder";
import { listIdeas } from "@/server/db/ideas";
import { PageSkeleton } from "@/ui/states/page-skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/primitives/tabs";
import { LemoForm } from "./lemo-form";
import { NewForm } from "./new-form";

export const metadata = { title: "New video" };

export default function NewVideo({ searchParams }: PageProps<"/videos/new">) {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Owned searchParams={searchParams} />
    </Suspense>
  );
}

async function Owned({ searchParams }: Pick<PageProps<"/videos/new">, "searchParams">) {
  await requireOwner();
  const query = await searchParams;
  const initialFormat = query.format === "long" ? "long" : "short"; // "New long video" links here with ?format=long
  const lemo = await lemoData();
  const maxLongMinutes = Math.min(await readMaxLongMinutes(getPool()), LONG_HARD_MAX_MINUTES);
  // AI videos: say plainly when no provider and model are chosen yet, and offer the library pictures that can be a character.
  const route = await resolveRoute(getPool(), "video", { format: "short", videoKind: "ai" }).catch(() => null);
  const aiNote = route?.model ? null : "No AI video provider and model are chosen yet (Settings > Providers). The script and the narration can be made, but the clips wait for one.";
  const characters = await characterCandidates(getPool()).catch(() => []);
  // Connected channels for the optional Channel picker; each carries its default language and look to prefill the form.
  const channels = (await listAccounts(getPool()).catch(() => [])).flatMap((a) => a.channels).map((c) => ({ id: c.channelId, title: c.title, language: c.settings.language, style: c.settings.defaultStyle }));
  return (
    <div className="flex min-w-0 flex-col gap-layout">
      <header className="flex flex-col gap-1">
        <h1 className="text-page-title font-semibold tracking-tight">New video</h1>
        <p className="m-0 max-w-prose text-body text-muted">Say what the video is about. The studio writes a script and stops to ask you before it spends money or publishes anything.</p>
      </header>
      <Tabs defaultValue={query.tab === "lemo" ? "lemo" : "app"} className="flex min-w-0 flex-col gap-layout">
        <TabsList aria-label="How the video is made">
          <TabsTrigger value="app">App</TabsTrigger>
          <TabsTrigger value="lemo">Lemo</TabsTrigger>
        </TabsList>
        <TabsContent value="app">
          <NewForm initialFormat={initialFormat} maxLongMinutes={maxLongMinutes} aiNote={aiNote} characters={characters} channels={channels} />
        </TabsContent>
        <TabsContent value="lemo">
          <LemoForm {...lemo} channels={channels.map((c) => ({ id: c.id, title: c.title }))} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** What the Lemo tab needs: the installed styles, open ideas, the routed voice, and why a film cannot be started now (if it cannot). */
async function lemoData() {
  const db = getPool();
  const [styles, health, route, ideas] = await Promise.all([
    listLemoStyles().catch(() => []),
    lemoHelperFromEnv()?.health() ?? null,
    resolveRoute(db, "voice", { format: "short", videoKind: "lemo" }).catch(() => null),
    listIdeas(db).catch(() => []),
  ]);
  const blocked = !health ? NO_HELPER : !health.ok ? `The Mac helper is missing: ${health.missingTools.join(", ")}. Run helper/mac/setup.sh again.` : styles.length === 0 ? "The lemo library is not installed. Run helper/mac/setup.sh." : null;
  return {
    styles,
    blocked,
    routedVoice: route?.voice ? { provider: route.provider, voice: route.voice } : null,
    ideas: ideas.filter((i) => i.status === "proposed").map((i) => ({ id: i.id, topic: i.topic, notes: [i.hook, i.why, ...i.sources].filter(Boolean).join("\n") })),
  };
}
