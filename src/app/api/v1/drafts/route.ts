import { assertAllowedHost } from "@/lib/auth/origin";
import { requireTokenApi } from "@/lib/auth/require-token";
import { cleanText, IDEA_LIMITS } from "@/server/core/ideas";
import { createIdeaForToken } from "@/server/db/api-tokens";
import { getPool } from "@/server/db/pool";

// Adds one idea to the owner's list (no video, nothing spent; the owner makes the film from it). Scope: create_draft. Capped
// per token per IST day. The route and scope keep their old names so existing tokens still work.
const noStore = { "cache-control": "no-store" };

export async function POST(request: Request) {
  const hostErr = assertAllowedHost(request);
  if (hostErr) return hostErr;
  const t = await requireTokenApi(request, "create_draft");
  if (t instanceof Response) return t;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "bad_json" }, { status: 400, headers: noStore });
  }
  const o = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const topic = typeof o.topic === "string" ? cleanText(o.topic, 1000) : "";
  const notes = typeof o.notes === "string" ? cleanText(o.notes, IDEA_LIMITS.why) : "";
  if (topic.length < IDEA_LIMITS.topicMin || topic.length > IDEA_LIMITS.topic) return Response.json({ error: "bad_topic" }, { status: 400, headers: noStore });
  const r = await createIdeaForToken(getPool(), t, { topic, notes });
  if (!r.ok) return r.reason === "cap_reached" ? Response.json({ error: "daily_cap_reached" }, { status: 429, headers: noStore }) : Response.json({ error: "too_similar" }, { status: 409, headers: noStore });
  return Response.json({ ideaId: r.ideaId, status: "proposed" }, { status: 201, headers: noStore });
}
