// The app's side of the Mac helper (helper/server.mjs). The secret stays on the server: the browser never talks to the helper.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseLemoStyles, type LemoStyle } from "@/server/core/lemo";
import { safeJoin } from "@/server/storage/paths";

export const NO_HELPER = "The Mac helper is not running. Run helper/mac/setup.sh.";

export interface SessionState {
  status: "running" | "stopped" | "capped" | "exited" | "none";
  costUsd: number | null;
  sessionId: string | null;
  exitCode?: number;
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

/** The film's folder as this process sees it (the same folder the helper runs Claude Code in). */
export const lemoDir = (videoId: string, env: NodeJS.ProcessEnv = process.env): Promise<string> => safeJoin(env.LEMO_FILMS_ROOT ?? "", videoId);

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

/** The styles of the installed lemo library (the helper's installer puts it inside the films folder). Empty when it is not there. */
export async function listLemoStyles(env: NodeJS.ProcessEnv = process.env): Promise<LemoStyle[]> {
  if (!env.LEMO_FILMS_ROOT) return [];
  const dir = path.join(env.LEMO_FILMS_ROOT, ".lemo-opuscar", "styles");
  const names = await readdir(dir).catch(() => [] as string[]);
  const jsons = await Promise.all(names.map((n) => readFile(path.join(dir, n, "style.json"), "utf8").then((t) => JSON.parse(t) as unknown).catch(() => null)));
  return parseLemoStyles(jsons);
}
