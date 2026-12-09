import { copyFile } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";
import type { StageContext } from "@/server/core/stage-handler";
import { fakeDraft } from "@/server/llm/fake-step";
import { withAttempt } from "@/worker/stages/attempt";
import { loadVideo, videoMoneyScopes } from "@/worker/stages/deps";
import type { StageHandlers } from "@/worker/handlers";

// Test-only stand-ins for a Mango film's steps (draft, render, qa), for the crash, lease and load suites. They run in the
// REAL worker runtime and pay through ctx.paid like the real steps; no model, network or Claude session is involved.
//   draft:  FAKE_DRAFT_CALLS paid calls, then the same script, beats and evidence every time (a send-back rewrites the same words)
//   render: FAKE_RENDER_CALLS paid calls (each one passes the `onCall` seam), then a real small video file
//   qa:     passes the video on with an all-clear finding

export const FAKE_DRAFT_CALLS = 2;
export const FAKE_RENDER_CALLS = 3;
export const FAKE_CALL_MICRO_USD = 1000;

const GOOD_MP4 = path.join(process.cwd(), "tests", "fixtures", "video", "good.mp4");

export function fakeMangoHandlers(db: pg.Pool, root: string, onCall: (ctx: StageContext) => Promise<void> = async () => {}): StageHandlers {
  const fin = { db, root };
  const pay = async (ctx: StageContext, n: number, seam: boolean) => {
    const scopes = await videoMoneyScopes(db, await loadVideo(db, ctx));
    for (let i = 0; i < n; i++) {
      await ctx.paid({ reserveMicroUsd: FAKE_CALL_MICRO_USD, budgetScopes: scopes, kind: "paid" }, async () => {
        if (seam) await onCall(ctx);
        return { result: i, actualMicroUsd: FAKE_CALL_MICRO_USD };
      });
    }
  };
  return {
    draft: withAttempt(fin, async (ctx) => {
      const video = await loadVideo(db, ctx);
      await pay(ctx, FAKE_DRAFT_CALLS, false);
      const d = fakeDraft(video.language === "ta" ? "ta" : "en") as { title: string; narration: string; beats: unknown[]; evidence: unknown[] };
      return { files: [], content: [{ kind: "script", body: { title: d.title, narration: d.narration } }, { kind: "beats", body: { beats: d.beats } }, { kind: "evidence", body: { claims: d.evidence } }] };
    }),
    render: withAttempt(fin, async (ctx) => {
      await pay(ctx, FAKE_RENDER_CALLS, true);
      await copyFile(GOOD_MP4, path.join(ctx.attemptDir, "final.mp4"));
      return { files: ["final.mp4"], content: [{ kind: "video", file: "final.mp4" }] };
    }),
    qa: withAttempt(fin, async () => ({ files: [], content: [{ kind: "video", file: "final.mp4" }], result: { findings: [{ id: "all_clear", severity: "info", text: "All automatic checks passed." }] } })),
  };
}
