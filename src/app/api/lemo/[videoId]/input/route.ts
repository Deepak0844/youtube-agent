import { assertSameOrigin } from "@/lib/auth/origin";
import { requireOwnerApi } from "@/lib/auth/require-owner";
import { liveLemoVideo } from "@/server/db/lemo-relay";
import { getPool } from "@/server/db/pool";
import { lemoHelperFromEnv, NO_HELPER } from "@/server/providers/lemo-helper";

// Keys typed into the session's terminal. This reaches a shell on the owner's Mac: owner session and same origin, both required.
export async function POST(request: Request, ctx: { params: Promise<{ videoId: string }> }) {
  const owner = await requireOwnerApi(request);
  if (owner instanceof Response) return owner;
  const originErr = assertSameOrigin(request);
  if (originErr) return originErr;
  const videoId = await liveLemoVideo(getPool(), (await ctx.params).videoId);
  if (!videoId) return Response.json({ error: "not_found" }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { data?: unknown } | null;
  if (typeof body?.data !== "string" || body.data.length > 20_000) return Response.json({ error: "bad_request" }, { status: 400 });
  const r = (await lemoHelperFromEnv()?.input(videoId, body.data)) ?? { ok: false, message: NO_HELPER };
  return Response.json(r, { status: r.ok ? 200 : 409 });
}
