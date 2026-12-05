// Shared handler for Meta's two login return paths (Facebook login and Instagram login). The path skips the proxy, so each
// route file does the host check and the real session check before calling this. Code and state are never logged.
import type { IgWay } from "@/server/core/instagram-oauth";
import { redirectUriFor } from "@/server/core/google-app";
import { completeMetaConnect } from "@/server/db/instagram-accounts";
import { loadKeyring } from "@/server/db/master-key";
import { getPool } from "@/server/db/pool";
import { defaultMetaHttp } from "@/server/net/meta-http";

const HEADERS = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

export async function metaCallback(request: Request, way: IgWay, owner: { sessionId: string }): Promise<Response> {
  const base = redirectUriFor(process.env.APP_URL);
  const origin = base.ok ? new URL(base.uri).origin : new URL(request.url).origin;
  const back = (q: string) => new Response(null, { status: 303, headers: { ...HEADERS, location: `${origin}/settings/instagram?${q}` } });

  const p = new URL(request.url).searchParams;
  const state = p.get("state");
  const code = p.get("code");
  if (p.get("error")) return back("error=denied");
  if (!state || !code || state.length > 200 || code.length > 2000) return back("error=state");
  const r = await completeMetaConnect(getPool(), loadKeyring, defaultMetaHttp, { way, sessionId: owner.sessionId, state, code, appUrl: process.env.APP_URL });
  return back(r.ok ? `connected=${r.added.length}` : `error=${r.reason}`);
}
