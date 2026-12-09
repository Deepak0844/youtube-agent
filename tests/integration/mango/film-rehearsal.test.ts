import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { approvalReaders } from "@/server/db/approval-readers";
import { raiseFilmLimit } from "@/server/db/films";
import { rerunStage } from "@/server/db/pipeline";
import { latestContent } from "@/server/db/videos";
import { resumeLimitedSteps } from "@/worker/engine-resume";
import { BUILD, db, PLAN, root, filmWorldHooks, world } from "../../support/film-world";

// THE REHEARSAL: a film from the New video form to the video approval (support/film-world.ts says what is real).

filmWorldHooks();

describe("a film, from the form to the video approval", () => {
  it("is researched, approved, made, checked by the final Check and approved", async () => {
    const w = await world([PLAN, BUILD]);
    expect(await w.work()).toBe("draft");
    await w.decide("script");
    expect(await w.work()).toBe("render");
    expect(await w.work()).toBe("qa");
    const qa = (await db.pool.query<{ result: { warnings: string[] } }>("select result from stage_runs where video_id = $1 and name = 'qa'", [w.videoId])).rows[0]!;
    expect(qa.result).toBeTruthy();
    expect((await latestContent(db.pool, w.videoId, "video"))!.filePath).toBe(`videos/${w.videoId}/final.mp4`);
    expect((await db.pool.query<{ result: { warnings: string[] } }>("select result from stage_runs where video_id = $1 and name = 'render'", [w.videoId])).rows[0]!.result.warnings).toEqual([]);
    await w.decide("video");
    expect(await w.gate()).toBe("evidence");
    expect(w.runs()).toHaveLength(2); // the plan and the film: no fix round was needed
    for (const f of ["final.mp4", "poster.jpg", "subtitles.srt", "CREDITS.txt"]) expect(existsSync(path.join(root, "videos", w.videoId, f)), f).toBe(true);
    const f = await w.film();
    expect(f.liveUsd).toBeCloseTo(f.state.spentUsd, 6);
  }, 600_000);

  it("a whiteboard film goes the same way, drawing from the whiteboard's own files", async () => {
    const w = await world([PLAN, BUILD], "1080x1920", "whiteboard");
    expect(await w.work()).toBe("draft");
    await w.decide("script");
    expect(await w.work()).toBe("render");
    expect(await w.work()).toBe("qa");
    await w.decide("video");
    expect(w.runs()[0]!.inputs["brief.md"]).toContain("Style: Whiteboard");
    expect(w.runs()[1]!.prompt).toContain("ref/style/demo/engine/wb.js");
    const ref = path.join(root, "engine", "videos", w.videoId, "engine", "work", "ref", "style");
    for (const f of ["STYLE.md", "demo/engine/wb.js", "demo/fonts/EMSTech.json", "demo/CREDITS"]) expect(existsSync(path.join(ref, f)), f).toBe(true);
  }, 600_000);

  it("a slower voice pace saved on the film reaches the director and makes every voiced line longer", async () => {
    const w = await world([PLAN, BUILD]);
    // The stand-in voice makes 2 s lines; at 20% slower each lasts about 2.4 s.
    await db.pool.query(`update films set brief = brief || '{"slowerPct":20}', state = jsonb_set(state, '{brief,slowerPct}', '20') where video_id = $1`, [w.videoId]);
    await w.work();
    await w.decide("script");
    await w.work();
    expect(w.runs()[0]!.inputs["brief.md"]).toContain("slowed by 20%");
    const durations = JSON.parse(w.runs()[1]!.inputs["durations.json"]!) as Record<string, number>;
    expect(Object.keys(durations)).toHaveLength(2);
    for (const s of Object.values(durations)) expect(s).toBeCloseTo(2.4, 1);
  }, 600_000);

  it("takes a send-back, then a usage limit, and still gets to the video approval", async () => {
    const w = await world([PLAN, PLAN, { then: "limit" }, BUILD]);
    await w.work();
    await w.decide("script", "make the hook faster");
    expect(await w.work()).toBe("draft");
    expect(w.runs()[1]!.inputs["notes.md"]).toBe("make the hook faster");
    await w.decide("script");
    await expect(w.work()).rejects.toThrow(/Claude limit reached/);
    expect(await resumeLimitedSteps(db.pool, w.queue, approvalReaders, new Date(Date.now() + 48 * 3600_000))).toBe(1);
    expect(await w.work()).toBe("render");
    expect(w.runs()[3]!.prompt).toMatch(/^You were stopped part way/);
    expect(await w.work()).toBe("qa");
    await w.decide("video");
  }, 600_000);

  it("stops at the rupee limit, and after Allow more finishes in the same session", async () => {
    const w = await world([PLAN, { then: "spend" }, BUILD]);
    // the stand-in's spend is just over ₹400
    await db.pool.query("update films set limit_inr = 400 where video_id = $1", [w.videoId]);
    await w.work();
    await w.decide("script");
    await expect(w.work()).rejects.toThrow(/over its ₹400 limit/);
    const stopped = await w.film();
    expect(stopped.state.spentUsd).toBeGreaterThan(4);
    expect(stopped.state.session).toBeDefined();
    // Run again without more room stops at once: the limit holds
    expect((await raiseFilmLimit(db.pool, w.videoId, 400, 200, w.owner)).ok).toBe(true);
    await rerunStage(db.pool, w.queue, w.videoId, "render", approvalReaders);
    expect(await w.work()).toBe("render");
    expect(await w.work()).toBe("qa");
    await w.decide("video");
    expect((await w.film()).state.spentUsd).toBeGreaterThan(stopped.state.spentUsd);
  }, 600_000);
});
