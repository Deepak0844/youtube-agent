// The app's side of the Mac helper (helper/server.mjs). The secret stays on the server: the browser never talks to the helper.
import { NO_HELPER } from "@/server/core/lemo";
export { NO_HELPER };

export interface SessionState {
  /** unpriced = stopped because its cost could not be worked out */
  status: "running" | "stopped" | "capped" | "unpriced" | "exited" | "none";
  costUsd: number | null;
  /** a model the session used that has no price */
  unknownModel?: string;
  sessionId: string | null;
  exitCode?: number;
  /** only while running */
  startedAt?: number;
  activity?: LemoActivity;
}
export interface LemoActivity {
  state: "starting" | "working" | "waiting" | "choosing";
  step: string;
  lastText: string;
  lastId: string;
  quietS: number;
}
export interface HelperHealth {
  ok: boolean;
  claudeVersion: string | null;
  lemoCommit: string | null;
  missingTools: string[];
  running: string | null;
}
export interface StartRequest {
  filmId: string;
  prompt: string;
  model: string;
  effort: string;
  capUsd: number;
  resume: boolean;
  voice: { url: string; token: string };
  cols?: number;
  rows?: number;
}
export type HelperResult = { ok: true } | { ok: false; message: string; busyWith?: string };

export function createLemoHelper(o: { url: string; token: string; fetch?: typeof fetch }) {
  const request = (route: string, body?: unknown, signal: AbortSignal | undefined = AbortSignal.timeout(10_000)) =>
    (o.fetch ?? fetch)(`${o.url}${route}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${o.token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      signal,
    });
  const json = async <T>(route: string): Promise<T | null> => request(route).then((r) => (r.ok ? (r.json() as Promise<T>) : null), () => null);
  const send = async (route: string, body: unknown): Promise<HelperResult> => {
    const r = await request(route, body).catch(() => null);
    if (!r) return { ok: false, message: NO_HELPER };
    if (r.ok) return { ok: true };
    const e = (await r.json().catch(() => ({}))) as { error?: string; filmId?: string };
    if (e.error === "busy") return { ok: false, busyWith: e.filmId, message: "Another lemo film is running." };
    if (e.error === "not_running") return { ok: false, message: "The session is not running." };
    if (e.error === "nothing_to_resume") return { ok: false, message: "There is no session to resume for this film." };
    return { ok: false, message: `The Mac helper refused that (${e.error ?? r.status}).` };
  };
  const film = (id: string) => `/v1/sessions/${encodeURIComponent(id)}`;
  return {
    health: () => json<HelperHealth>("/v1/health"),
    state: (filmId: string) => json<SessionState>(film(filmId)),
    /** Up to three styles for a topic, from a small model on the Mac. Null when it could not answer. */
    recommend: async (topic: string, notes: string, styles: unknown[]): Promise<Array<{ slug: string; why: string }> | null> => {
      const r = await request("/v1/recommend", { topic, notes, styles }, AbortSignal.timeout(75_000)).catch(() => null);
      return r?.ok ? ((await r.json()) as { picks: Array<{ slug: string; why: string }> }).picks : null;
    },
    start: (r: StartRequest) => send("/v1/sessions", r),
    input: (filmId: string, data: string) => send(`${film(filmId)}/input`, { data }),
    resize: (filmId: string, cols: number, rows: number) => send(`${film(filmId)}/resize`, { cols, rows }),
    stop: (filmId: string) => send(`${film(filmId)}/stop`, {}),
    setCap: (filmId: string, capUsd: number) => send(`${film(filmId)}/cap`, { capUsd }),
    /** The live screen: a server-sent event stream that ends when `signal` aborts. */
    output: (filmId: string, signal: AbortSignal) => request(`${film(filmId)}/output`, undefined, signal),
  };
}
export type LemoHelper = ReturnType<typeof createLemoHelper>;

export function lemoHelperFromEnv(env: NodeJS.ProcessEnv = process.env): LemoHelper | null {
  return env.LEMO_HELPER_URL && env.LEMO_HELPER_TOKEN ? createLemoHelper({ url: env.LEMO_HELPER_URL, token: env.LEMO_HELPER_TOKEN }) : null;
}
