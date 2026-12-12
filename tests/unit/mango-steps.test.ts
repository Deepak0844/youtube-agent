import { describe, expect, it } from "vitest";
import type { FilmBrief } from "@/server/mango/prompts";
import { BIG_CHAT_USD, newFilmState, report, runFilm, type AiRequest, type FilmDeps, type FilmState } from "@/server/mango/steps";

// The order of a film's steps, what each AI run may see, the two approval stops, pauses and the single fix round.
const brief: FilmBrief = { topic: "How a microwave heats food", size: "1080x1920", seconds: [60, 90], lang: "en" };

function world(o: { failRender?: number; ai?: (r: AiRequest, n: number) => Awaited<ReturnType<FilmDeps["ai"]>> | undefined; files?: Record<string, string> } = {}) {
  const runs: AiRequest[] = [];
  const voiced: string[][] = [];
  const saved: FilmState[] = [];
  let renders = 0;
  let ids = 0;
  const files: Record<string, string> = { "film/FACTS.md": "- fact | sourced | https://x", "film/TREATMENT.md": "# T", "film/lines.json": '[{"id":"n01","text":"Hi."}]', "film/FRAMES.json": "[1, 5, 9]", ...o.files };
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
  it("keeps the render's warnings for the owner without paying for a fix round", async () => {
    const w = world();
    w.deps.render = async () => ({ finalPath: "final.mp4", failures: [], warnings: ["assets/a.glb: no source given."] });
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toMatchObject({ status: "done", failures: [] });
    expect(s.warnings).toEqual(["assets/a.glb: no source given."]);
    expect(steps(w.runs)).not.toContain("fix");
  });

  it("one run researches and writes the treatment, with web search and without the demo, then stops for the owner", async () => {
    const w = world();
    const s = newFilmState(brief);
    expect(await runFilm(w.deps, s)).toEqual({ status: "waiting", gate: "treatment", files: ["film/FACTS.md", "film/TREATMENT.md", "film/lines.json"] });
    expect(steps(w.runs)).toEqual(["treatment"]);
    expect(w.runs[0]).toMatchObject({ seed: "treatment", search: true, keepWork: false, session: { resume: false } });
    expect(w.runs[0]).not.toHaveProperty("effort"); // Claude Code's default: "high" doubled a build (film 32b8a81d)
    expect(w.runs[0]!.inputs["brief.md"]).toContain("How a microwave heats food");
    expect(w.runs[0]!.inputs["facts.md"]).toBeUndefined();
    expect(w.runs[0]!.prompt).not.toMatch(/DEMO\.md|style\/demo/);
    expect(w.voiced).toEqual([]);
  });

  it("notes at the stop go back to the same session, which may search again", async () => {
    const w = world();
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { notes: "Make the hook faster" })).toMatchObject({ status: "waiting", gate: "treatment" });
    const redo = w.runs.at(-1)!;
    expect(redo).toMatchObject({ step: "treatment", search: true, keepWork: true, session: { id: w.runs[0]!.session.id, resume: true } });
    expect(redo.inputs["notes.md"]).toBe("Make the hook faster");
  });

  it("by default approval goes straight to the finished film, in a new session that keeps the film's files, without web search", async () => {
    const w = world();
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toMatchObject({ status: "done", finalPath: "final.mp4", failures: [] });
    expect(steps(w.runs)).toEqual(["treatment", "build"]);
    expect(w.voiced).toEqual([["n01"]]);
    // The drawing does not carry the research conversation: it starts fresh from the approved files.
    expect(w.runs[1]).toMatchObject({ seed: "film", search: false, keepWork: true, session: { resume: false } });
    expect(w.runs[1]!.session.id).not.toBe(w.runs[0]!.session.id);
    for (const need of ["This app runs the guides' commands for you", "film/TREATMENT.md, film/FACTS.md and film/lines.json"]) expect(w.runs[1]!.prompt).toContain(need);
    expect(w.runs[1]!.inputs["durations.json"]).toBe('{"n01":2}');
    expect(w.runs[1]!.prompt).toContain("ref/style/DEMO.md"); // with no frame step, the build is where the demo is first read
  });

  it("with frame review asked for, the sample frames start the drawing session and the build continues it", async () => {
    const w = world();
    const s = newFilmState(brief, { reviewFrames: true });
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toMatchObject({ status: "waiting", gate: "look", files: ["frame_1.jpg", "frame_5.jpg", "frame_9.jpg"] });
    expect(await runFilm(w.deps, s, { approve: true })).toMatchObject({ status: "done" });
    expect(steps(w.runs)).toEqual(["treatment", "look", "build"]);
    expect(w.runs[1]!.session).toMatchObject({ resume: false });
    expect(w.runs[1]!.session.id).not.toBe(w.runs[0]!.session.id);
    expect(w.runs[2]!.session).toEqual({ id: w.runs[1]!.session.id, resume: true });
    expect(w.runs.map((r) => r.search)).toEqual([true, false, false]);
    expect(w.runs[2]!.prompt).toContain("approved the frames");
  });

  it("a whiteboard film's drawing run gets the whiteboard instructions", async () => {
    const w = world();
    const s = newFilmState({ ...brief, style: "whiteboard" });
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    expect(w.runs[0]!.inputs["brief.md"]).toContain("Style: Whiteboard");
    expect(w.runs[1]!.prompt).toContain("ref/style/demo/engine/wb.js");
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
      const out = await runFilm(w.deps, s, { approve: true });
      expect(out).toMatchObject({ status: "done" });
      expect((out as { failures: string[] }).failures).toHaveLength(left);
      expect(steps(w.runs).filter((x) => x === "fix")).toHaveLength(1);
      expect(w.runs.at(-1)).toMatchObject({ search: false, session: { id: w.runs[1]!.session.id, resume: true } });
      expect(w.runs.at(-1)!.inputs["checks.md"]).toContain("too quiet");
    }
  });

  it("a usage limit pauses; the next call continues the same session and repeats nothing finished", async () => {
    const resumeAt = new Date("2026-11-30T10:00:00Z");
    const w = world({ ai: (r, n) => (r.step === "treatment" && n === 1 ? { ok: false, limit: true, resumeAt, usd: 0.2 } : undefined) });
    const s = newFilmState(brief);
    expect(await runFilm(w.deps, s)).toEqual({ status: "paused", until: resumeAt });
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "waiting", gate: "treatment" });
    expect(steps(w.runs)).toEqual(["treatment", "treatment"]);
    expect(w.runs[1]!.session).toEqual({ id: w.runs[0]!.session.id, resume: true });
    expect(w.runs[1]!.prompt).toMatch(/^You were stopped/);
    expect(s.spentUsd).toBeCloseTo(0.7);
  });

  // A run stopped by the limit once showed Rs 89 against 0 turns and 0 tokens.
  it("reports the turns and tokens of a run the limit stopped", async () => {
    const usage = { inputTokens: 5, outputTokens: 900, costUsdEquiv: 0.9, cacheReadTokens: 5900, cacheCreationTokens: 238_000 };
    const w = world({ ai: () => ({ ok: false, limit: true, resumeAt: new Date("2026-11-30T10:00:00Z"), usd: 0.9, usage, turns: 7 }) });
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    expect(s.rows).toMatchObject([{ step: "treatment", turns: 7, input: 5, output: 900, cacheRead: 5900, cacheWrite: 238_000, usd: 0.9 }]);
  });

  it("a failed first run keeps what was spent and its session, so Retry does not pay for the research again", async () => {
    const w = world({ ai: (r, n) => (n === 1 ? { ok: false, limit: false, message: "Stopped: this film reached about ₹410, over its ₹400 limit.", usd: 3.8, turns: 12 } : undefined) });
    const s = newFilmState(brief);
    expect(await runFilm(w.deps, s)).toEqual({ status: "failed", message: "Stopped: this film reached about ₹410, over its ₹400 limit." });
    expect(s.spentUsd).toBeCloseTo(3.8);
    expect(s.session).toBe(w.runs[0]!.session.id);
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "waiting" });
    expect(w.runs[1]!.session).toEqual({ id: w.runs[0]!.session.id, resume: true });
    expect(w.runs[1]!.keepWork).toBe(true);
  });

  it("a first run that never reached Claude (no turns, no usage) starts a new session next time", async () => {
    const w = world({ ai: (r, n) => (n === 1 ? { ok: false, limit: false, message: "Claude Code stopped with an error.", usd: 0 } : undefined) });
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    expect(s.session).toBeUndefined();
    await runFilm(w.deps, s);
    expect(w.runs[1]!.session.resume).toBe(false);
  });

  it("a run refused before it starts (over the limit) keeps the cut-off step open, so Allow more carries on", async () => {
    const w = world({ ai: (r, n) => (n === 2 ? { ok: false, limit: true, resumeAt: new Date("2026-11-30T10:00:00Z"), usd: 1 } : n === 3 ? { ok: false, limit: false, notStarted: true, message: "Stopped: over its ₹400 limit.", usd: 0 } : undefined) });
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toMatchObject({ status: "paused" });
    const rows = s.rows.length;
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "failed", message: "Stopped: over its ₹400 limit." });
    expect(s.open).toBe("build");
    expect(s.rows).toHaveLength(rows);
    await runFilm(w.deps, s);
    expect(w.runs.at(-1)!.prompt).toContain("You were stopped part way");
  });

  it("a failed first run whose session Claude says is gone starts a new one next time", async () => {
    const w = world({ ai: (r, n) => (n === 1 ? { ok: false, limit: false, message: "No conversation found", noSession: true, usd: 0 } : undefined) });
    const s = newFilmState(brief);
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "failed" });
    expect(s.session).toBeUndefined();
    await runFilm(w.deps, s);
    expect(w.runs[1]!.session.resume).toBe(false);
  });

  it("says which file the AI did not write", async () => {
    for (const missing of ["film/FACTS.md", "film/TREATMENT.md"]) {
      const w = world({ files: { [missing]: "" } });
      expect(await runFilm(w.deps, newFilmState(brief))).toEqual({ status: "failed", message: `The AI did not write ${missing}.` });
    }
  });

  it("a film started under the old two-session layout says plainly that it cannot go on", async () => {
    const w = world();
    const old = { ...newFilmState(brief), sessions: { a: "x" } };
    expect(await runFilm(w.deps, old)).toEqual({ status: "failed", message: "This film was started before the one-session change and cannot be continued. Start a new one." });
    expect(w.runs).toEqual([]);
  });

  it("report: per step and in total, against the terminal film", async () => {
    const w = world();
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    const md = report(s, 95.05);
    expect(md).toContain("| treatment |");
    expect(md).toContain("New memory");
    expect(md).toMatch(/\*\*Total\*\*.*₹48/);
    expect(md).toContain("Terminal film: 24 min, ₹174 with its 4 searches. Target: close to it; up to ₹200 counts as close.");
  });
});

describe("runFilm: films started before the fresh drawing session", () => {
  it("a film whose sample frames were already approved builds in that same session", async () => {
    const w = world();
    const s = newFilmState(brief, { reviewFrames: true });
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    delete (s as { drawing?: boolean }).drawing; // as saved by the app before this change
    await runFilm(w.deps, s, { approve: true });
    expect(w.runs[2]!.session).toEqual({ id: w.runs[1]!.session.id, resume: true });
  });

  it("a build cut off part way carries on in its session", async () => {
    const resumeAt = new Date("2026-11-30T10:00:00Z");
    const w = world({ ai: (r, n) => (r.step === "build" && n === 2 ? { ok: false, limit: true, resumeAt, usd: 0.2 } : undefined) });
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toEqual({ status: "paused", until: resumeAt });
    await runFilm(w.deps, s);
    expect(w.runs[2]!.session).toEqual({ id: w.runs[1]!.session.id, resume: true });
  });
});

describe("runFilm when Claude has no saved session", () => {
  const gone = (n: number) => (_r: AiRequest, i: number) => (i === n ? { ok: false as const, limit: false as const, message: "Claude had not saved this film's session. Press Run again to start a new one.", noSession: true, usd: 0 } : undefined);

  it("after a limit before the first session was saved, the next try starts a new one instead of failing for ever", async () => {
    const w = world({ ai: (r, i) => (i === 1 ? { ok: false, limit: true, resumeAt: new Date("2026-11-30T10:00:00Z"), usd: 0 } : gone(2)(r, i)) });
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "failed", message: expect.stringContaining("had not saved") });
    expect(s.session).toBeUndefined();
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "waiting" });
    expect(w.runs[2]!.session).toMatchObject({ resume: false });
    expect(w.runs[2]!.session.id).not.toBe(w.runs[0]!.session.id);
  });

  it("a session lost after the plan is replaced too, and the new one is told how this app works", async () => {
    const w = world({ ai: gone(2) });
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toMatchObject({ status: "failed" });
    expect(s.session).toBeUndefined();
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "done" });
    // Both drawing sessions are new ones, so each is told how this app works and what to read first.
    expect(w.runs[2]!).toMatchObject({ step: "build", keepWork: true, session: { resume: false } });
    expect(w.runs[2]!.prompt).toContain("You are making one film");
    expect(w.runs[2]!.prompt).toContain("This app runs the guides' commands for you");
    // The task says the guides were read already: in a new session they were not.
    for (const need of ["first read ref/guides/DIRECTOR.md, ref/style/STYLE.md, input/brief.md, film/TREATMENT.md, film/FACTS.md and film/lines.json", "even where the task below says"]) expect(w.runs[2]!.prompt).toContain(need);
    expect(w.runs[1]!.prompt).toContain("first read ref/guides/DIRECTOR.md, ref/style/STYLE.md");
  });
});

describe("runFilm: ladder shape", () => {
  const ladder: FilmBrief = { ...brief, shape: "ladder", niche: "objects" };
  const turns = (n: number) => JSON.stringify({ turns: Array.from({ length: n }, (_, i) => ({ line: `n0${i + 2}`, problem: `p${i}`, fix: `f${i}` })), payoff: "A lock." });
  const narration = JSON.stringify(Array.from({ length: 7 }, (_, i) => ({ id: `n0${i + 1}`, text: `Line ${i + 1}.` })));
  const world5 = () => world({ files: { "film/lines.json": narration } });

  it("reads TURNS.json after the treatment and stops at the gate with it listed", async () => {
    const w = world5();
    w.files["film/TURNS.json"] = turns(5);
    expect(await runFilm(w.deps, newFilmState(ladder))).toEqual({ status: "waiting", gate: "treatment", files: ["film/FACTS.md", "film/TREATMENT.md", "film/lines.json", "film/TURNS.json"] });
    expect(steps(w.runs)).toEqual(["treatment"]);
    expect(w.runs[0]!.prompt).toContain("This film is a LADDER");
  });

  it("asks once for a repair when the ladder fails, then goes on when the repair passes", async () => {
    const w = world5();
    w.files["film/TURNS.json"] = turns(2);
    w.deps.ai = ((orig) => async (r: AiRequest) => {
      if (r.prompt.includes("found problems")) w.files["film/TURNS.json"] = turns(5);
      return orig(r);
    })(w.deps.ai);
    expect(await runFilm(w.deps, newFilmState(ladder))).toMatchObject({ status: "waiting", gate: "treatment" });
    expect(steps(w.runs)).toEqual(["treatment", "treatment"]);
    expect(w.runs[1]!.prompt).toContain("at least 4 turns");
  });

  it("fails after one repair that still fails", async () => {
    const bad = world5();
    bad.files["film/TURNS.json"] = turns(2);
    expect(await runFilm(bad.deps, newFilmState(ladder))).toMatchObject({ status: "failed", message: expect.stringContaining("at least 4 turns") });
    expect(steps(bad.runs)).toEqual(["treatment", "treatment"]);
  });

  it("Retry after a failed repair checks the plan again instead of repairing an old list", async () => {
    const w = world5();
    w.files["film/TURNS.json"] = turns(2);
    const s = newFilmState(ladder);
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "failed" });
    expect(s.shapeFix?.[0]).toContain("at least 4 turns");
    w.files["film/TURNS.json"] = turns(5); // fixed by hand between the tries
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "waiting", gate: "treatment" });
    expect(steps(w.runs)).toEqual(["treatment", "treatment"]); // no research again and no paid repair
    expect(s.shapeFix).toBeUndefined();
  });

  it("asks for a repair when TURNS.json is missing, then fails if it is still missing", async () => {
    const none = world5();
    expect(await runFilm(none.deps, newFilmState(ladder))).toMatchObject({ status: "failed", message: expect.stringContaining("film/TURNS.json is missing") });
    expect(steps(none.runs)).toEqual(["treatment", "treatment"]);
  });

  it("a repair stopped by the usage limit resumes as a repair, not as the research", async () => {
    const w = world5();
    w.files["film/TURNS.json"] = turns(2);
    let n = 0;
    const orig = w.deps.ai;
    w.deps.ai = async (r) => (++n === 2 ? ({ ok: false, usd: 0, limit: true, resumeAt: "later", message: "limit" } as never) : orig(r));
    const s = newFilmState(ladder);
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "paused" });
    expect(s.shapeFix?.[0]).toContain("at least 4 turns");
    w.files["film/TURNS.json"] = turns(5);
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "waiting", gate: "treatment" });
    // the stopped repair call is not recorded by the fake; what ran after the pause is the repair, resumed, and no second research
    expect(w.runs.map((r) => r.prompt.includes("found problems"))).toEqual([false, true]);
    expect(w.runs[1]!.prompt).toContain("You were stopped part way");
    expect(s.shapeFix).toBeUndefined();
  });

  it("an explainer never reads TURNS.json", async () => {
    const w = world();
    expect(await runFilm(w.deps, newFilmState(brief))).toMatchObject({ status: "waiting", files: ["film/FACTS.md", "film/TREATMENT.md", "film/lines.json"] });
    expect(w.runs[0]!.prompt).not.toContain("LADDER");
  });
});

describe("runFilm: story shape", () => {
  const story: FilmBrief = { ...brief, seconds: [15, 30], shape: "story" };
  const lines = JSON.stringify(["The ant was thirsty by the river.", "She leaned too far and fell in.", "A dove saw her and dropped a leaf.", "The ant climbed on and floated to shore.", "Later a hunter crept up on the dove.", "The ant bit his foot and the dove flew away.", "One kind act can come back to you."].map((text, i) => ({ id: `n${i + 1}`, text })));
  const good = JSON.stringify({ character: "A small ant", problem: "She falls in the river", moral: "Kindness comes back." });

  it("reads STORY.json after the treatment and stops at the gate with it listed", async () => {
    const w = world();
    w.files["film/lines.json"] = lines;
    w.files["film/STORY.json"] = good;
    expect(await runFilm(w.deps, newFilmState(story))).toEqual({ status: "waiting", gate: "treatment", files: ["film/FACTS.md", "film/TREATMENT.md", "film/lines.json", "film/STORY.json"] });
    expect(w.runs[0]!.prompt).toContain("children's STORY");
    expect(steps(w.runs)).toEqual(["treatment"]);
  });

  it("repairs once when the story fails, then stops if it still fails", async () => {
    const w = world();
    w.files["film/lines.json"] = lines;
    w.files["film/STORY.json"] = JSON.stringify({ character: "A small ant", problem: "She falls", moral: "Kind" });
    expect(await runFilm(w.deps, newFilmState(story))).toMatchObject({ status: "failed", message: expect.stringContaining("moral must be a short sentence") });
    expect(steps(w.runs)).toEqual(["treatment", "treatment"]);
    expect(w.runs[1]!.prompt).toContain("film/lines.json and film/STORY.json");
  });
});

describe("runFilm: a language version", () => {
  const sibling: FilmBrief = { ...brief, lang: "ta", source: { videoId: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e00" } };
  const seed = { lines: [{ id: "n01", text: "Hi." }], treatment: "# T", facts: "- f", turns: null, texts: { tap: "Tap" } };
  const version = (files: Record<string, string> = {}) => {
    const w = world({ files: { "film/lines.json": '[{"id":"n01","text":"வணக்கம்."}]', "film/labels.json": '{"tap":"குழாய்"}', ...files } });
    const log: string[] = [];
    const voice = w.deps.voice;
    const render = w.deps.render;
    w.deps.voice = async (lines) => (log.push("voice"), voice(lines));
    w.deps.render = async () => (log.push("render"), render());
    w.deps.seed = seed;
    w.deps.useSeed = async () => void log.push("seed");
    w.deps.retime = async (durations) => void log.push(`retime ${JSON.stringify(durations)}`);
    return { ...w, log };
  };

  it("translates the main film's lines and labels without searching, then stops for the owner", async () => {
    const w = version();
    const s = newFilmState(sibling);
    expect(await runFilm(w.deps, s)).toEqual({ status: "waiting", gate: "treatment", files: ["film/FACTS.md", "film/TREATMENT.md", "film/lines.json", "film/labels.json"] });
    expect(steps(w.runs)).toEqual(["treatment"]);
    expect(w.runs[0]).toMatchObject({ search: false });
    expect(w.runs[0]!.prompt).toContain("input/source-lines.json");
    expect(w.runs[0]!.prompt).not.toContain("WebSearch");
    expect(JSON.parse(w.runs[0]!.inputs["source-lines.json"]!)).toEqual(seed.lines);
    expect(JSON.parse(w.runs[0]!.inputs["source-texts.json"]!)).toEqual(seed.texts);
    expect(w.runs[0]!.inputs["source-treatment.md"]).toBe("# T");
    expect(Object.keys(w.runs[0]!.inputs).every((n) => /^[a-z0-9][a-z0-9_.-]{0,60}\.(json|md|txt)$/.test(n))).toBe(true);
    expect(w.log).toEqual(["seed"]);
  });

  it("after approval it voices, retimes to the new voice and renders, with no more AI and no fix round", async () => {
    const w = version();
    const s = newFilmState(sibling);
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toMatchObject({ status: "done", finalPath: "final.mp4" });
    expect(steps(w.runs)).toEqual(["treatment"]);
    expect(w.log).toEqual(["seed", "voice", 'retime {"n01":2}', "render"]);
    expect(s.done).toEqual(["treatment", "voice", "retime", "render"]);
  });

  it("does not give a failed check a fix round: the voice decided the length, not the drawing", async () => {
    const w = version();
    w.deps.render = async () => ({ finalPath: "final.mp4", failures: ["too quiet: -20 LUFS"] });
    const s = newFilmState(sibling);
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toMatchObject({ status: "done", failures: ["too quiet: -20 LUFS"] });
    expect(steps(w.runs)).toEqual(["treatment"]);
  });

  it("asks once for a repair when a line or label id is not kept, then fails if it is still wrong", async () => {
    const w = version({ "film/lines.json": '[{"id":"n09","text":"x"}]' });
    const s = newFilmState(sibling);
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "failed", message: expect.stringContaining("The lines must be exactly n01 in this order; you wrote n09.") });
    expect(steps(w.runs)).toEqual(["treatment", "treatment"]);
    expect(w.runs[1]).toMatchObject({ search: false, session: { resume: true } });
    expect(w.runs[1]!.prompt).toContain("The lines must be exactly n01");
    expect(w.log).toEqual([]);
  });

  it("goes on when the repair puts it right", async () => {
    const w = version({ "film/labels.json": '{"other":"x"}' });
    w.deps.ai = async (r) => {
      w.runs.push(structuredClone({ ...r }));
      if (w.runs.length === 2) w.files["film/labels.json"] = '{"tap":"குழாய்"}';
      return { ok: true, usd: 0.5, usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheCreationTokens: 4, costUsdEquiv: 0.5 }, turns: 5 };
    };
    expect(await runFilm(w.deps, newFilmState(sibling))).toMatchObject({ status: "waiting", gate: "treatment" });
    expect(steps(w.runs)).toEqual(["treatment", "treatment"]);
  });

  it("says plainly when it has no main film's plan to start from", async () => {
    const w = version();
    w.deps.seed = null;
    expect(await runFilm(w.deps, newFilmState(sibling))).toMatchObject({ status: "failed", message: expect.stringContaining("no plan to start from") });
    expect(w.runs).toEqual([]);
  });

  it("an ordinary film never searches less, retimes or reads a seed", async () => {
    const w = world();
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    expect(w.runs.map((r) => r.search)).toEqual([true, false]);
    expect(s.done).toEqual(["treatment", "voice", "build", "render"]);
  });
});

describe("the director check", () => {
  const cartoon: FilmBrief = { ...brief, style: "cartoon-world" };
  const fault = '[{"line":"n01","wrong":"no ferry","show":"a ferry"}]';
  const usage = { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheCreationTokens: 4, costUsdEquiv: 0.1 };
  async function drawn(answer: (n: number) => Awaited<ReturnType<FilmDeps["ai"]>>, b: FilmBrief = cartoon) {
    let reviews = 0;
    const w = world({ ai: (r) => (r.step === "review" ? answer(++reviews) : undefined) });
    w.deps.reviewSheet = async () => true;
    const s = newFilmState(b, { reviewFrames: true });
    await runFilm(w.deps, s);
    const out = await runFilm(w.deps, s, { approve: true });
    return { w, s, out };
  }
  const says = (text: string) => ({ ok: true as const, usd: 0.1, usage, turns: 1, text });

  it("goes straight to the owner when nothing is wrong", async () => {
    const { w, s, out } = await drawn(() => says("[]"));
    expect(steps(w.runs)).toEqual(["treatment", "look", "review"]);
    expect(out).toMatchObject({ status: "waiting", gate: "look" });
    expect(s.review).toEqual({ stage: "done", checked: true, open: [] });
  });
  it("redraws once, in the drawing session, even when the second look still finds faults", async () => {
    const { w, s } = await drawn(() => says(fault));
    expect(steps(w.runs)).toEqual(["treatment", "look", "review", "look", "review"]);
    const [, draw, check, redraw] = w.runs;
    expect(redraw!.session).toEqual({ id: draw!.session.id, resume: true });
    expect(check!.session.id).not.toBe(draw!.session.id);
    expect(check).toMatchObject({ seed: "review", keepWork: false, inputs: {} });
    expect(redraw!.prompt).toContain("no ferry");
    expect(s.review!.open).toHaveLength(1);
    expect(s.spentUsd).toBeCloseTo(0.5 * 3 + 0.2);
  });
  it("checks Anything in 3D pictures too, with the realism checklist", async () => {
    const { w, s } = await drawn(() => says("[]"), { ...brief, style: "anything-3d" });
    expect(steps(w.runs)).toEqual(["treatment", "look", "review"]);
    expect(w.runs.find((r) => r.step === "review")!.prompt).toMatch(/close cartoon face/);
    expect(s.review).toEqual({ stage: "done", checked: true, open: [] });
  });
  it("sends an Anything in 3D page back once when it bypasses the kit without paying for judge first", async () => {
    const bypass = { line: "kit", wrong: "14 hand-made materials", show: "use mat.*" };
    let calls = 0;
    const w = world({ ai: (r) => (r.step === "review" ? says("[]") : undefined) });
    w.deps.reviewSheet = async () => true;
    w.deps.kitBypass = async () => (++calls === 1 ? bypass : null);
    const s = newFilmState({ ...brief, style: "anything-3d" }, { reviewFrames: true });
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    expect(steps(w.runs)).toEqual(["treatment", "look", "look", "review"]);
    expect(w.runs[2]!.prompt).toContain("14 hand-made materials");
    expect(s.review).toEqual({ stage: "done", checked: true, open: [] });
  });
  it("keeps the kit finding when the second page still bypasses it, and still looks at the pictures", async () => {
    const bypass = { line: "kit", wrong: "still hand-made", show: "use mat.*" };
    const w = world({ ai: (r) => (r.step === "review" ? says("[]") : undefined) });
    w.deps.reviewSheet = async () => true;
    w.deps.kitBypass = async () => bypass;
    const s = newFilmState({ ...brief, style: "anything-3d" }, { reviewFrames: true });
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    expect(steps(w.runs)).toEqual(["treatment", "look", "look", "review"]);
    expect(s.review).toEqual({ stage: "done", checked: true, open: [bypass] });
  });
  it("preserves the treatment session into drawing for Anything in 3D and checks kitBypass after build too", async () => {
    const bypass = { line: "kit", wrong: "post-look raw materials", show: "use mat.*" };
    let calls = 0;
    const w = world({ ai: (r) => (r.step === "review" ? says("[]") : undefined) });
    w.deps.reviewSheet = async () => true;
    w.deps.kitBypass = async () => (++calls === 2 ? bypass : null);
    const s = newFilmState({ ...brief, style: "anything-3d" }, { reviewFrames: true });
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    expect(w.runs[1]!.session).toEqual({ id: w.runs[0]!.session.id, resume: true });
    await runFilm(w.deps, s, { approve: true });
    expect(steps(w.runs)).toEqual(["treatment", "look", "review", "build", "build"]);
    expect(w.runs[4]!.prompt).toContain("post-look raw materials");
    expect(s.review).toEqual({ stage: "done", checked: true, open: [] });
  });
  it("never runs the kit check for Cartoon world", async () => {
    let calls = 0;
    const w = world({ ai: (r) => (r.step === "review" ? says("[]") : undefined) });
    w.deps.reviewSheet = async () => true;
    w.deps.kitBypass = async () => { calls++; return { line: "kit", wrong: "x", show: "y" }; };
    const s = newFilmState(cartoon, { reviewFrames: true });
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    expect(calls).toBe(0);
  });
  it("skips the check for Anything in 3D when no reviewer is wired, and still waits for the owner", async () => {
    const w = world();
    const s = newFilmState({ ...brief, style: "anything-3d" }, { reviewFrames: true });
    const out = await runFilm(w.deps, s);
    expect(steps(w.runs)).not.toContain("review");
    expect(out).toMatchObject({ status: "waiting" });
  });
  it("never fails the film: a broken answer or no room under the limit means not checked", async () => {
    for (const answer of [says("fine"), { ok: false as const, limit: false as const, notStarted: true, message: "over", usd: 0 }]) {
      const { s, out } = await drawn(() => answer);
      expect(out).toMatchObject({ status: "waiting", gate: "look" });
      expect(s.review).toEqual({ stage: "done", checked: false, open: [] });
    }
  });
  it("is not run again, nor is the film redrawn, after a restart in the middle of it", async () => {
    const { w, s } = await drawn(() => says("[]"));
    s.gate = null;
    s.review = { stage: "checking", checked: false, open: [] };
    const before = w.runs.length;
    await runFilm(w.deps, s);
    expect(w.runs).toHaveLength(before);
    expect(s.review.stage).toBe("done");
  });
  it("shows the owner's redraw without the old faults beside it", async () => {
    const { w, s } = await drawn(() => says(fault));
    await runFilm(w.deps, s, { notes: "closer" });
    expect(s.review).toEqual({ stage: "done", checked: false, open: [] });
  });
  it("shows the pictures when there is no room left for the redraw", async () => {
    let looks = 0;
    const w = world({ ai: (r) => (r.step === "review" ? says(fault) : r.step === "look" && ++looks === 2 ? { ok: false, limit: false, notStarted: true, message: "over", usd: 0 } : undefined) });
    w.deps.reviewSheet = async () => true;
    const s = newFilmState(cartoon, { reviewFrames: true });
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toMatchObject({ status: "waiting", gate: "look" });
    expect(s.review).toMatchObject({ stage: "done", checked: true, open: [{ line: "n01" }] });
    expect(s.open).toBeNull();
  });
  it("is only for the cartoon world", async () => {
    const { w } = await drawn(() => says("[]"), brief);
    expect(steps(w.runs)).toEqual(["treatment", "look"]);
  });
});

describe("a finished film sent back", () => {
  async function made(ai?: Parameters<typeof world>[0]) {
    const w = world(ai);
    const s = newFilmState({ ...brief, style: "cartoon-world" });
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    return { w, s };
  }
  it("makes one change in the drawing session, then renders, each time it is sent back", async () => {
    const { w, s } = await made();
    expect(await runFilm(w.deps, s, { change: "add ramps" })).toMatchObject({ status: "done" });
    expect(steps(w.runs)).toEqual(["treatment", "build", "change"]);
    expect(w.runs[2]!.session).toEqual({ id: w.runs[1]!.session.id, resume: true });
    expect(w.runs[2]!.inputs["notes.md"]).toBe("add ramps");
    expect(s).toMatchObject({ notes: null });
    expect(s.changing).toBeUndefined();
    await runFilm(w.deps, s, { change: "brighter" });
    expect(w.runs[3]!.inputs["notes.md"]).toBe("brighter");
  });
  it("keeps the note when the limit refuses the run, and applies it on the next try", async () => {
    let refuse = true;
    const { w, s } = await made({ ai: (r) => (r.step === "change" && refuse ? { ok: false, limit: false, notStarted: true, message: "over", usd: 0 } : undefined) });
    expect(await runFilm(w.deps, s, { change: "add ramps" })).toMatchObject({ status: "failed" });
    expect(s.changing).toBe("drawing");
    refuse = false;
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "done" });
    expect(w.runs.at(-1)!.inputs["notes.md"]).toBe("add ramps");
  });
});

describe("the chat about a film", () => {
  const answered = (reply: string) => ({ ok: true as const, usd: 0.5, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUsdEquiv: 0.5 }, turns: 1, text: reply });

  it("a note on the test pictures and a note on the video each add what was asked and what the AI answered", async () => {
    const w = world({ ai: (r) => (r.step === "look" || r.step === "change" ? answered(`did ${r.step} ${"x".repeat(2000)}`) : undefined) });
    const s = newFilmState(brief, { reviewFrames: true });
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    expect(s.chat).toBeUndefined(); // the first drawing answers no note
    await runFilm(w.deps, s, { notes: "bigger crane" });
    expect(s.chat).toMatchObject([{ gate: "look", note: "bigger crane" }]);
    expect(s.chat![0]!.reply).toHaveLength(1000);
    await runFilm(w.deps, s, { approve: true });
    const lines = w.files["film/lines.json"];
    await runFilm(w.deps, s, { change: "add ramps" });
    expect(s.chat!.map((c) => [c.gate, c.note])).toEqual([["look", "bigger crane"], ["video", "add ramps"]]);
    expect(w.files["film/lines.json"]).toBe(lines);
    expect(w.voiced).toHaveLength(1);
  });

  it("adds nothing for a run that failed, and keeps the last 30", async () => {
    let broken = false;
    const w = world({ ai: (r) => (r.step === "change" ? (broken ? { ok: false, limit: false, message: "no", usd: 0 } : answered("ok")) : undefined) });
    const s = newFilmState(brief);
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    for (let i = 0; i < 31; i++) await runFilm(w.deps, s, { change: `change ${i}` });
    expect(s.chat).toHaveLength(30);
    expect(s.chat![0]!.note).toBe("change 1");
    broken = true;
    await runFilm(w.deps, s, { change: "lost" });
    expect(s.chat!.at(-1)!.note).toBe("change 30");
  });
});

describe("the subject model check", () => {
  const open3d: FilmBrief = { ...brief, style: "anything-3d" };
  it("a look drawing that did not use the picked model fails with the reason and sets no gate", async () => {
    const w = world();
    w.deps.kit = 2;
    w.deps.subjectCheck = async () => "The film does not use the subject model you picked.";
    const s = newFilmState(open3d, { reviewFrames: true });
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toEqual({ status: "failed", message: "The film does not use the subject model you picked. Retry checks the same drawing again, free." });
    expect(s.gate).toBeNull();
  });
  it("Retry after a failed check re-checks the same look drawing without paying for a new one", async () => {
    const w = world();
    w.deps.kit = 2;
    let fail = true;
    w.deps.subjectCheck = async () => (fail ? "The film does not use the subject model you picked." : null);
    const s = newFilmState(open3d, { reviewFrames: true });
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    const drawn = steps(w.runs).filter((x) => x === "look").length;
    fail = false;
    expect(await runFilm(w.deps, s)).toMatchObject({ status: "waiting", gate: "look" });
    expect(steps(w.runs).filter((x) => x === "look").length).toBe(drawn);
  });
  it("a second failure on the same drawing says the next Retry redraws and costs money, and it does", async () => {
    const w = world();
    w.deps.kit = 2;
    w.deps.subjectCheck = async () => "Most of the subject model is hidden.";
    const s = newFilmState(open3d, { reviewFrames: true });
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    const drawn = steps(w.runs).filter((x) => x === "look").length;
    expect(await runFilm(w.deps, s)).toEqual({ status: "failed", message: "Most of the subject model is hidden. It failed again on the same drawing, so Retry now redraws this step with the AI, which costs money." });
    expect(steps(w.runs).filter((x) => x === "look").length).toBe(drawn);
    expect(await runFilm(w.deps, s)).toEqual({ status: "failed", message: "Most of the subject model is hidden. Retry checks the same drawing again, free." });
    expect(steps(w.runs).filter((x) => x === "look").length).toBeGreaterThan(drawn);
  });
  it("Retry after a failed full drawing check re-checks without a new build run", async () => {
    const w = world();
    w.deps.kit = 2;
    let fail = true;
    w.deps.subjectCheck = async () => (fail ? "Most of the subject model is hidden." : null);
    const s = newFilmState(open3d);
    await runFilm(w.deps, s);
    await runFilm(w.deps, s, { approve: true });
    const built = steps(w.runs).filter((x) => x === "build").length;
    fail = false;
    await runFilm(w.deps, s);
    expect(steps(w.runs).filter((x) => x === "build").length).toBe(built);
    expect(s.done).toContain("build");
    expect(s.subjectFail).toBeUndefined();
  });
  it("a drawing that used it reaches the look gate", async () => {
    const w = world();
    w.deps.kit = 2;
    let checks = 0;
    w.deps.subjectCheck = async () => { checks++; return null; };
    const s = newFilmState(open3d, { reviewFrames: true });
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toMatchObject({ status: "waiting", gate: "look" });
    expect(checks).toBe(1);
  });
  it("the full drawing is checked too", async () => {
    const w = world();
    w.deps.kit = 2;
    w.deps.subjectCheck = async () => "Most of the subject model is hidden.";
    const s = newFilmState(open3d);
    await runFilm(w.deps, s);
    expect(await runFilm(w.deps, s, { approve: true })).toEqual({ status: "failed", message: "Most of the subject model is hidden. Retry checks the same drawing again, free." });
    expect(s.done).not.toContain("build");
  });
});

describe("a big saved chat starts a fresh session", () => {
  const open3d: FilmBrief = { ...brief, style: "anything-3d" };
  /** A film at the look step of a drawing that already has a session and a saved chat of this price. */
  const drawn = (b: FilmBrief, o: { reloadUsd?: number; open?: "look" } = {}) => {
    const w = world();
    const s = newFilmState(b);
    s.done = ["treatment", "voice"];
    s.session = "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e00";
    if (o.reloadUsd !== undefined) s.reloadUsd = o.reloadUsd;
    if (o.open) s.open = o.open;
    s.voice = { durations: { n01: 2 }, words: { n01: [] }, warnings: [] } as unknown as FilmState["voice"];
    return { w, s };
  };
  const lookRun = async (x: ReturnType<typeof drawn>) => { await runFilm(x.w.deps, x.s).catch(() => undefined); return x.w.runs.find((r) => r.step === "look" || r.step === "build"); };

  it("starts anew above the limit, with the handoff, and not at the limit", async () => {
    const big = await lookRun(drawn(open3d, { reloadUsd: BIG_CHAT_USD + 0.01 }));
    expect(big).toMatchObject({ session: { resume: false }, keepWork: true });
    expect(big!.session.id).not.toBe("0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e00");
    expect(big!.prompt).toContain("in one reply");
    expect(big!.prompt).toContain("new session");
    const edge = await lookRun(drawn(open3d, { reloadUsd: BIG_CHAT_USD }));
    expect(edge!.session).toMatchObject({ id: "0190f3a2-7c1e-7a55-9d3b-2f6c8a1b4e00", resume: true });
  });

  it("keeps the session when the size is not known", async () => {
    expect((await lookRun(drawn(open3d)))!.session.resume).toBe(true);
  });

  it("a run cut off part way with a big chat starts anew and is not told it was stopped", async () => {
    const r = await lookRun(drawn(open3d, { reloadUsd: 1.4, open: "look" }));
    expect(r!.session.resume).toBe(false);
    expect(r!.prompt).not.toContain("You were stopped part way");
  });

  it("leaves other films alone: another style, and kit 1", async () => {
    const plain = drawn(brief, { reloadUsd: 1.4 });
    plain.s.drawing = true; // this style draws in its own session already
    expect((await lookRun(plain))!.session.resume).toBe(true);
    const old = drawn(open3d, { reloadUsd: 1.4 });
    delete old.s.kit;
    expect((await lookRun(old))!.session.resume).toBe(true);
  });
});
