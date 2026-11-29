import { assertSameOrigin } from "@/lib/auth/origin";
import { requireOwnerApi } from "@/lib/auth/require-owner";
import { liveLemoVideo } from "@/server/db/lemo-relay";
import { getPool } from "@/server/db/pool";
import { lemoHelperFromEnv, NO_HELPER } from "@/server/providers/lemo-helper";

export async function POST(request: Request, ctx: { params: Promise<{ videoId: string }> }) {
  const owner = await requireOwnerApi(request);
  if (owner instanceof Response) return owner;
  const originErr = assertSameOrigin(request);
  if (originErr) return originErr;
  const videoId = await liveLemoVideo(getPool(), (await ctx.params).videoId);
  if (!videoId) return Response.json({ error: "not_found" }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { cols?: unknown; rows?: unknown } | null;
  if (!Number.isInteger(body?.cols) || !Number.isInteger(body?.rows)) return Response.json({ error: "bad_request" }, { status: 400 });
  const r = (await lemoHelperFromEnv()?.resize(videoId, body!.cols as number, body!.rows as number)) ?? { ok: false, message: NO_HELPER };
  return Response.json(r, { status: r.ok ? 200 : 409 });
}
