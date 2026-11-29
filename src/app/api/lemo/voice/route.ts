import { assertAllowedHost } from "@/lib/auth/origin";
import { videoForVoiceToken } from "@/server/db/lemo-films";
import { lemoRunState, requestLemoVoice } from "@/server/db/lemo-requests";
import { getPool } from "@/server/db/pool";
import { webStageQueue } from "@/server/queue/web-queues";

// A running lemo session (./lemo-voice) asks for its film's lines. The credential is that film's own secret: it reaches no other video,
// and the only thing it can do is ask for voice (paid voices stay inside the film's rupee limit and the studio's spend caps).
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const MAX_BODY = 100_000;

async function videoOf(request: Request): Promise<string | null> {
  const secret = /^Bearer ([^\s]{40,120})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  return secret ? videoForVoiceToken(getPool(), secret) : null;
}

export async function POST(request: Request) {
  const hostErr = assertAllowedHost(request);
  if (hostErr) return hostErr;
  const videoId = await videoOf(request);
  if (!videoId) return reply(401, { message: "This film's voice secret is not valid. Resume the session from the app." });
  const text = await request.text();
  if (text.length > MAX_BODY) return reply(413, { message: "Too many lines at once." });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return reply(400, { message: "The request is not JSON." });
  }
  const r = await requestLemoVoice(getPool(), webStageQueue(), videoId, body);
  return r.ok ? reply(202, { run: r.stageRunId }) : reply(400, { message: r.message });
}

export async function GET(request: Request) {
  const hostErr = assertAllowedHost(request);
  if (hostErr) return hostErr;
  const videoId = await videoOf(request);
  if (!videoId) return reply(401, { message: "This film's voice secret is not valid. Resume the session from the app." });
  const state = await lemoRunState(getPool(), videoId, new URL(request.url).searchParams.get("run") ?? "");
  return state ? reply(200, state) : reply(404, { message: "No such request." });
}
