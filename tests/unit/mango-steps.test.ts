import { describe, expect, it } from "vitest";
import type { FilmBrief } from "@/server/mango/prompts";
import { newFilmState, report, runFilm, type AiRequest, type FilmDeps, type FilmState } from "@/server/mango/steps";

// The order of a film's steps, what each AI run may see, the two approval stops, pauses and the single fix round.
const brief: FilmBrief = { topic: "How a microwave heats food", size: "1080x1920", seconds: [60, 90], lang: "en" };

function world(o: { failRender?: number; ai?: (r: AiRequest, n: number) => Awaited<ReturnType<FilmDeps["ai"]>> | undefined; files?: Record<string, string> } = {}) {
  const runs: AiRequest[] = [];
  const voiced: string[][] = [];
  const saved: FilmState[] = [];
  let renders = 0;
  let ids = 0;
  const files: Record<string, string> = { "draft/FACTS.md": "- fact | https://x | quote", "film/TREATMENT.md": "# T", "film/lines.json": '[{"id":"n01","text":"Hi."}]', "film/FRAMES.json": "[1, 5, 9]", ...o.files };
  const deps: FilmDeps = {
    async ai(r) {
      runs.push(structuredClone({ ...r }));
      return o.ai?.(r, runs.length) ?? { ok: true, usd: 0.5, usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheCreationTokens: 4, costUsdEquiv: 0.5 }, turns: 5 };
    },
    readWork: async (rel) => files[rel] ?? null,
    voice: async (lines) => { voiced.push(lines.map((l) => l.id)); return { durations: { n01: 2 }, words: { n01: [] }, warnings: [], spentMicroUsd: 0 }; },
    frames: async (times) => times.map((t) => `frame_${t}.jpg`),
    render: async () => ({ finalPath: "final.mp4", failures: renders++ < (o.failRender ?? 0) ? ["too quiet: -20 LUFS"] : [] }),
    save: async (s) => { saved.push(structuredClone(s)); },
    now: () => saved.length * 60_000,
    newId: () => `0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e9${++ids}`,
  };
  return { deps, runs, voiced, saved, files };
}
const steps = (runs: AiRequest[]) => runs.map((r) => r.step);

describe("runFilm", () => {
  it("researches, writes the treatment and stops for the owner; the demo is not there yet", async () => {
    const w = world();
    const s = newFilmState(brief);
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "waiting", gate: "treatment" });
    expect(steps(w.runs)).toEqual(["research", "treatment"]);
    expect(w.runs[0]).toMatchObject({ kind: "research", seed: "none", keepWork: false });
    expect(w.runs[0]!.session).toBeUndefined();
    expect(w.runs[1]).toMatchObject({ kind: "film", seed: "treatment", keepWork: false, session: { resume: false } });
    expect(w.runs[1]!.inputs["facts.md"]).toContain("fact");
    expect(w.runs[1]!.inputs["brief.md"]).toContain("How a microwave heats food");
    expect(w.runs[1]!.prompt).not.toMatch(/DEMO\.md|style\/demo/);
    expect(w.voiced).toEqual([]);
  });

  it("notes at a stop go back to the same session; approval moves on to voice and the sample frames", async () => {
    const w = world();
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { notes: "Make the hook faster" })).toMatchObject({ status: "waiting", gate: "treatment" });
    const redo = w.runs.at(-1)!;
    expect(redo).toMatchObject({ step: "treatment", session: { id: w.runs[1]!.session!.id, resume: true }, keepWork: true });
    expect(redo.inputs["notes.md"]).toBe("Make the hook faster");
    const out = await runFilm(w.deps, s, { approve: true });
    expect(out).toMatchObject({ status: "waiting", gate: "look", files: ["frame_1.jpg", "frame_5.jpg", "frame_9.jpg"] });
    expect(w.voiced).toEqual([["n01"]]);
    const look = w.runs.at(-1)!;
    expect(look).toMatchObject({ step: "look", seed: "film", keepWork: true, session: { resume: false } });
    expect(look.session!.id).not.toBe(redo.session!.id);
    expect(look.inputs["durations.json"]).toBe('{"n01":2}');
  });

  it("then builds in the look's session, renders, and is done", async () => {
    const w = world();
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    expect(await runFilm(w.deps, s, { approve: true })).toMatchObject({ status: "done", finalPath: "final.mp4", failures: [] });
    expect(steps(w.runs)).toEqual(["research", "treatment", "look", "build"]);
    expect(w.runs[3]!.session).toEqual({ id: w.runs[2]!.session!.id, resume: true });
  });

  it("an answer without a stop waiting changes nothing, and a stop needs an answer", async () => {
    const w = world();
    const s = newFilmState(brief);
    await expect(runFilm(w.deps, s, { approve: true })).rejects.toThrow(/nothing is waiting/);
    await runFilm(w.deps, s);
    const n = w.runs.length;
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "waiting", gate: "treatment" });
    expect(w.runs).toHaveLength(n);
  });

  it("failed checks get exactly one fix round; what is still wrong is reported", async () => {
    for (const [failRender, left] of [[1, 0], [9, 1]] as const) {
      const w = world({ failRender });
      const s = newFilmState(brief);
      await runFilm(w.deps, s);
      await runFilm(w.deps, s, { approve: true });
      const out = await runFilm(w.deps, s, { approve: true });
      expect(out).toMatchObject({ status: "done" });
      expect((out as { failures: string[] }).failures).toHaveLength(left);
      expect(steps(w.runs).filter((x) => x === "fix")).toHaveLength(1);
      expect(w.runs.at(-1)!.inputs["checks.md"]).toContain("too quiet");
    }
  });

  it("a usage limit pauses; the next call continues the same session and repeats nothing finished", async () => {
    const resumeAt = new Date("2026-11-30T10:00:00Z");
    const w = world({ ai: (r, n) => (r.step === "treatment" && n === 2 ? { ok: false, limit: true, resumeAt, usd: 0.2 } : undefined) });
    const s = newFilmState(brief);
    expect(await runFilm(w.deps, s)).toEqual({ status: "paused", until: resumeAt });
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "waiting", gate: "treatment" });
    expect(steps(w.runs)).toEqual(["research", "treatment", "treatment"]);
    expect(w.runs[2]!.session).toEqual({ id: w.runs[1]!.session!.id, resume: true });
    expect(w.runs[2]!.prompt).toMatch(/^You were stopped/);
    expect(s.spentUsd).toBeCloseTo(1.2);
  });

  it("a failed run stops with its sentence, keeps what was spent, and can be tried again", async () => {
    const w = world({ ai: (r, n) => (n === 2 ? { ok: false, limit: false, message: "Stopped: this film reached about ₹410, over its ₹400 limit.", usd: 3.8 } : undefined) });
    const s = newFilmState(brief);
    expect(await runFilm(w.deps, s)).toEqual({ status: "failed", message: "Stopped: this film reached about ₹410, over its ₹400 limit." });
    expect(s.spentUsd).toBeCloseTo(4.3);
    expect(s.done).toEqual(["research"]);
  });

  it("says which file the AI did not write", async () => {
    const w = world({ files: { "film/TREATMENT.md": "" } });
    expect(await runFilm(w.deps, newFilmState(brief))).toEqual({ status: "failed", message: "The AI did not write film/TREATMENT.md." });
  });

  it("report: per step and in total, against the terminal film", async () => {
    const w = world();
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    const md = report(s, 95.05);
    expect(md).toContain("| research |");
    expect(md).toMatch(/\*\*Total\*\*.*₹95/);
    expect(md).toContain("Terminal film: 24 min, ₹169"); // $1.78 at this rate
  });
});
