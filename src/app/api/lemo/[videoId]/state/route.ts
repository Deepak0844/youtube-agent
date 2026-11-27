import { assertAllowedHost } from "@/lib/auth/origin";
import { requireOwnerApi } from "@/lib/auth/require-owner";
import { liveLemoVideo } from "@/server/db/lemo-relay";
import { lemoSessionView } from "@/server/db/lemo-session";
import { getPool } from "@/server/db/pool";
import { lemoHelperFromEnv } from "@/server/providers/lemo-helper";

export async function GET(request: Request, ctx: { params: Promise<{ videoId: string }> }) {
  const owner = await requireOwnerApi(request);
  if (owner instanceof Response) return owner;
  const hostErr = assertAllowedHost(request);
  if (hostErr) return hostErr;
  const videoId = await liveLemoVideo(getPool(), (await ctx.params).videoId);
  const view = videoId ? await lemoSessionView(getPool(), lemoHelperFromEnv(), videoId) : null;
  return view ? Response.json(view, { headers: { "cache-control": "no-store" } }) : Response.json({ error: "not_found" }, { status: 404 });
}
