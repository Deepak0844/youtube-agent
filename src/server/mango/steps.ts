import type { EngineUsage } from "@/server/db/engine-runs";
import type { EngineSession } from "@/server/engine/args";
import { KnownFailure } from "@/server/core/paid-call";
import { briefText, PROMPTS, type FilmBrief } from "./prompts";
import { parseLines, type FilmLine, type Voiced } from "./voice";

// The order of a film (lemo engine plan, Part 2A): research, treatment (owner), voice, look (owner), build, render and
// check, one fix round. Everything it touches is handed in, and its whole progress is one plain record that is saved
// after every change, so a film continues where it stopped.

export type AiStep = "research" | "treatment" | "look" | "build" | "fix";
export interface AiRequest {
  step: AiStep;
  kind: "research" | "film";
  prompt: string;
  session?: EngineSession;
  /** Which read-only files it gets: none, the treatment's (no demo), or all of the film's. */
  seed: "none" | "treatment" | "film";
  inputs: Record<string, string>;
  keepWork: boolean;
}
export type AiOutcome =
  | { ok: true; usd: number; usage: EngineUsage; turns: number }
  | { ok: false; limit: true; resumeAt: Date; usd: number }
  | { ok: false; limit: false; message: string; usd: number };

export interface FilmDeps {
  ai(r: AiRequest): Promise<AiOutcome>;
  /** A file the AI wrote (path relative to its work folder), or null. */
  readWork(rel: string): Promise<string | null>;
  voice(lines: FilmLine[]): Promise<Voiced>;
  /** Draws the sample frames for the owner to look at; returns their files. */
  frames(times: number[]): Promise<string[]>;
  render(): Promise<{ finalPath: string; failures: string[] }>;
  save(state: FilmState): Promise<void>;
  now(): number;
  newId(): string;
}

export type Gate = "treatment" | "look";
export interface ReportRow { step: string; minutes: number; turns: number; input: number; output: number; cacheRead: number; cacheWrite: number; usd: number }
export interface FilmState {
  brief: FilmBrief;
  done: Array<"research" | "treatment" | "voice" | "look" | "build" | "render">;
  gate: { id: Gate; files: string[] } | null;
  /** The owner's words for the next run. */
  notes: string | null;
  sessions: { a?: string; b?: string };
  /** The step whose run was started and has not finished: its session is continued. */
  open: AiStep | null;
  facts: string;
  voice: { durations: Record<string, number>; words: Voiced["words"] } | null;
  checks: string[] | null;
  fixed: boolean;
  finalPath: string | null;
  spentUsd: number;
  rows: ReportRow[];
}
export const newFilmState = (brief: FilmBrief): FilmState => ({ brief, done: [], gate: null, notes: null, sessions: {}, open: null, facts: "", voice: null, checks: null, fixed: false, finalPath: null, spentUsd: 0, rows: [] });

export type FilmOutcome =
  | { status: "waiting"; gate: Gate; files: string[] }
  | { status: "paused"; until: Date }
  | { status: "failed"; message: string }
  | { status: "done"; finalPath: string; failures: string[] };

class Stop extends Error {
  constructor(readonly outcome: FilmOutcome) { super("stop"); }
}

export async function runFilm(deps: FilmDeps, s: FilmState, decision?: { approve: true } | { notes: string }): Promise<FilmOutcome> {
  if (decision) {
    if (!s.gate) throw new Error("nothing is waiting for an answer");
    if ("approve" in decision) {
      s.done.push(s.gate.id);
      s.notes = null;
    } else s.notes = decision.notes.slice(0, 4000);
    s.gate = null;
    await deps.save(s);
  }
  if (s.gate) return { status: "waiting", gate: s.gate.id, files: s.gate.files };

  const inputs = (): Record<string, string> => ({
    "brief.md": briefText(s.brief),
    "facts.md": s.facts || "No facts file.",
    ...(s.voice ? { "durations.json": JSON.stringify(s.voice.durations), "words.json": JSON.stringify(s.voice.words) } : {}),
    ...(s.notes ? { "notes.md": s.notes } : {}),
    ...(s.checks?.length ? { "checks.md": s.checks.map((c) => `- ${c}`).join("\n") } : {}),
  });

  /** One AI run. `slot` names the saved session: a first use starts it, later uses continue it. */
  const ai = async (step: AiStep, o: { kind: "research" | "film"; seed: AiRequest["seed"]; slot?: "a" | "b"; task: string }) => {
    const started = o.slot ? s.sessions[o.slot] : undefined;
    const session = o.slot ? { id: started ?? deps.newId(), resume: started !== undefined } : undefined;
    const interrupted = s.open === step;
    if (o.slot) s.sessions[o.slot] = session!.id;
    s.open = step;
    await deps.save(s);
    const from = deps.now();
    const r = await deps.ai({ step, kind: o.kind, prompt: interrupted && session?.resume ? PROMPTS.resume(o.task) : o.task, ...(session && { session }), seed: o.seed, inputs: inputs(), keepWork: o.slot === "b" || (session?.resume ?? false) });
    s.spentUsd += r.usd;
    const u = r.ok ? r.usage : null;
    s.rows.push({ step, minutes: (deps.now() - from) / 60_000, turns: r.ok ? r.turns : 0, input: u?.inputTokens ?? 0, output: u?.outputTokens ?? 0, cacheRead: u?.cacheReadTokens ?? 0, cacheWrite: u?.cacheCreationTokens ?? 0, usd: r.usd });
    if (!r.ok) {
      if (!r.limit) {
        s.open = null;
        // A first run that failed may have saved no session: the next try starts a new one.
        if (o.slot && !session!.resume) delete s.sessions[o.slot];
        await deps.save(s);
        throw new Stop({ status: "failed", message: r.message });
      }
      await deps.save(s);
      throw new Stop({ status: "paused", until: r.resumeAt });
    }
    s.open = null;
    await deps.save(s);
  };
  const need = async (rel: string): Promise<string> => {
    const text = await deps.readWork(rel);
    if (!text) throw new Stop({ status: "failed", message: `The AI did not write ${rel}.` });
    return text;
  };
  const wait = async (id: Gate, files: string[]) => {
    s.gate = { id, files };
    await deps.save(s);
    throw new Stop({ status: "waiting", gate: id, files });
  };
  const finish = async (step: FilmState["done"][number]) => {
    s.done.push(step);
    await deps.save(s);
  };
  const render = async () => {
    const from = deps.now();
    const r = await deps.render();
    s.rows.push({ step: "render and check", minutes: (deps.now() - from) / 60_000, turns: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0 });
    s.checks = r.failures;
    s.finalPath = r.finalPath;
    await deps.save(s);
  };

  try {
    if (!s.done.includes("research")) {
      await ai("research", { kind: "research", seed: "none", task: PROMPTS.research(s.brief) });
      s.facts = ((await deps.readWork("draft/FACTS.md")) ?? "").slice(0, 20_000);
      await finish("research");
    }
    if (!s.done.includes("treatment")) {
      await ai("treatment", { kind: "film", seed: "treatment", slot: "a", task: PROMPTS.treatment() });
      await need("film/TREATMENT.md");
      parseLines(await need("film/lines.json"));
      await wait("treatment", ["film/TREATMENT.md", "film/lines.json"]);
    }
    if (!s.done.includes("voice")) {
      const v = await deps.voice(parseLines(await need("film/lines.json")));
      s.voice = { durations: v.durations, words: v.words };
      await finish("voice");
    }
    if (!s.done.includes("look")) {
      await ai("look", { kind: "film", seed: "film", slot: "b", task: PROMPTS.look() });
      let times: unknown;
      try { times = JSON.parse(await need("film/FRAMES.json")); } catch (e) { if (e instanceof Stop) throw e; }
      if (!Array.isArray(times) || times.length < 1 || times.length > 6 || !times.every((t) => typeof t === "number" && t >= 0 && t <= 600)) throw new Stop({ status: "failed", message: "film/FRAMES.json must list 1 to 6 times in seconds." });
      await wait("look", await deps.frames(times as number[]));
    }
    if (!s.done.includes("build")) {
      await ai("build", { kind: "film", seed: "film", slot: "b", task: PROMPTS.build() });
      await finish("build");
    }
    if (!s.done.includes("render")) {
      if (s.checks === null) await render();
      if (s.checks!.length > 0 && !s.fixed) {
        await ai("fix", { kind: "film", seed: "film", slot: "b", task: PROMPTS.fix() });
        s.fixed = true;
        await deps.save(s);
        await render();
      }
      await finish("render");
    }
    return { status: "done", finalPath: s.finalPath!, failures: s.checks ?? [] };
  } catch (e) {
    if (e instanceof Stop) return e.outcome;
    if (e instanceof KnownFailure) return { status: "failed", message: e.message };
    throw e;
  }
}

/** The terminal film this engine is measured against (its saved session). */
const BAR = { minutes: 24, usd: 1.78 };

export function report(s: FilmState, rate: number): string {
  const inr = (usd: number) => `₹${Math.round(usd * rate)}`;
  const minutes = s.rows.reduce((a, r) => a + r.minutes, 0);
  return [
    `# ${s.brief.topic}`,
    "",
    "| Step | Minutes | Replies | Input | Written | Re-read | Cache write | Cost |",
    "|---|---|---|---|---|---|---|---|",
    ...s.rows.map((r) => `| ${r.step} | ${r.minutes.toFixed(1)} | ${r.turns} | ${r.input} | ${r.output} | ${r.cacheRead} | ${r.cacheWrite} | ${inr(r.usd)} |`),
    `| **Total** | **${minutes.toFixed(1)}** | | | | | | **${inr(s.spentUsd)}** |`,
    "",
    `Terminal film: ${BAR.minutes} min, ${inr(BAR.usd)}. Target: at most 30 min and ₹240. Cost is list price at ₹${rate} a dollar; your approval waits are not counted.`,
    ...(s.checks?.length ? ["", "Checks still failing:", ...s.checks.map((c) => `- ${c}`)] : []),
  ].join("\n");
}
