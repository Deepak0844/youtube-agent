import { assertAllowedHost } from "@/lib/auth/origin";
import { requireOwnerApi } from "@/lib/auth/require-owner";
import { liveLemoVideo } from "@/server/db/lemo-relay";
import { getPool } from "@/server/db/pool";
import { lemoHelperFromEnv } from "@/server/providers/lemo-helper";

// The session's live screen, relayed from the Mac helper as server-sent events. This is a shell on the owner's Mac: owner session only,
// and the helper's secret stays here.
export async function GET(request: Request, ctx: { params: Promise<{ videoId: string }> }) {
  const owner = await requireOwnerApi(request);
  if (owner instanceof Response) return owner;
  const hostErr = assertAllowedHost(request);
  if (hostErr) return hostErr;
  const videoId = await liveLemoVideo(getPool(), (await ctx.params).videoId);
  if (!videoId) return Response.json({ error: "not_found" }, { status: 404 });
  const upstream = await lemoHelperFromEnv()?.output(videoId, request.signal).catch(() => null);
  if (!upstream?.ok || !upstream.body) return Response.json({ error: "helper_down" }, { status: 502 });
  return new Response(upstream.body, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
}
