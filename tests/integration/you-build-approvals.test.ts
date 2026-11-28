import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { createLemoVideo } from "@/server/db/lemo-films";
import { approveYouBuild, youBuildImportRefusal, youBuildView, youBuildVoiceRefusal } from "@/server/db/you-build";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let films: string;
beforeAll(async () => {
  db = await withTestDb();
  films = realpathSync(mkdtempSync(path.join(tmpdir(), "you-build-")));
  process.env.LEMO_FILMS_ROOT = films;
});
afterAll(async () => {
  rmSync(films, { recursive: true, force: true });
  await db?.stop();
});
beforeEach(() => db.reset());

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const script = (first = "You build it.") => JSON.stringify({ lines: [{ id: "l01", text: first }], sources: [{ claim: "c", confidence: "good", url: "https://example.org" }], invented: [] });
const make = (videoType: "normal" | "you_build" = "you_build") =>
  createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v", videoType, length: videoType === "you_build" ? "70" : "90" } });
const put = (id: string, name: "script.json" | "still.png", body: string) => {
  mkdirSync(path.join(films, id, "youbuild"), { recursive: true });
  writeFileSync(path.join(films, id, "youbuild", name), body);
  return sha(body);
};
const LINES = [{ id: "l01", text: "You build it." }];
const both = async (id: string) => {
  const s = put(id, "script.json", script());
  const p = put(id, "still.png", "picture");
  await approveYouBuild(db.pool, id, "script", s);
  await approveYouBuild(db.pool, id, "still", p);
};

describe("You build approvals", () => {
  it("approves the script the owner saw and keeps a copy", async () => {
    const id = await make();
    const seen = put(id, "script.json", script());
    expect(await youBuildVoiceRefusal(db.pool, id, LINES)).toBe("Approve the script in the app first.");
    expect(await approveYouBuild(db.pool, id, "script", seen)).toEqual({ ok: true });
    expect(await youBuildView(db.pool, id)).toMatchObject({ scriptApproved: true, stillApproved: false, scriptUnreadable: false, script: { sha256: seen } });
    expect(await youBuildVoiceRefusal(db.pool, id, LINES)).toBeNull();
    expect(await youBuildVoiceRefusal(db.pool, id, [{ id: "l01", text: "You dig it." }])).toBe("Line l01 is not in the approved script.");
    expect((await db.pool.query("select script_approved->'lines'->0->>'text' as t from lemo_films")).rows[0].t).toBe("You build it.");
  });

  it("refuses a press for a script that changed after the owner saw it", async () => {
    const id = await make();
    const seen = put(id, "script.json", script());
    put(id, "script.json", script("Something else."));
    expect(await approveYouBuild(db.pool, id, "script", seen)).toEqual({ ok: false, message: "The script changed. Read it again." });
    expect((await youBuildView(db.pool, id)).scriptApproved).toBe(false);
  });

  it("calls a half-written script unreadable and cannot approve it", async () => {
    const id = await make();
    const seen = put(id, "script.json", "{\"lines\":[");
    expect(await youBuildView(db.pool, id)).toMatchObject({ script: null, scriptUnreadable: true });
    expect(await approveYouBuild(db.pool, id, "script", seen)).toEqual({ ok: false, message: "The script is not readable yet." });
  });

  it("treats a link or a too large file as missing", async () => {
    const id = await make();
    const outside = path.join(films, "outside.json");
    writeFileSync(outside, script());
    mkdirSync(path.join(films, id, "youbuild"), { recursive: true });
    symlinkSync(outside, path.join(films, id, "youbuild", "script.json"));
    expect(await youBuildView(db.pool, id)).toMatchObject({ script: null, scriptUnreadable: false });
    const other = await make();
    mkdirSync(path.join(films, other), { recursive: true });
    mkdirSync(path.join(films, "elsewhere"), { recursive: true });
    writeFileSync(path.join(films, "elsewhere", "script.json"), script());
    symlinkSync(path.join(films, "elsewhere"), path.join(films, other, "youbuild"));
    expect((await youBuildView(db.pool, other)).script).toBeNull();
    const big = await make();
    put(big, "script.json", script() + " ".repeat(100 * 1024));
    expect((await youBuildView(db.pool, big)).script).toBeNull();
  });

  it("wants the script approved before the picture", async () => {
    const id = await make();
    put(id, "script.json", script());
    const p = put(id, "still.png", "picture");
    expect(await approveYouBuild(db.pool, id, "still", p)).toEqual({ ok: false, message: "Approve the script first." });
  });

  it("removes approvals when the files change", async () => {
    const id = await make();
    await both(id);
    expect(await youBuildImportRefusal(db.pool, id)).toBeNull();
    put(id, "still.png", "another picture");
    expect(await youBuildView(db.pool, id)).toMatchObject({ scriptApproved: true, stillApproved: false });
    await both(id);
    put(id, "script.json", script("New words."));
    expect(await youBuildImportRefusal(db.pool, id)).toBe("Approve the script and the picture in the app first.");
    expect(await youBuildView(db.pool, id)).toMatchObject({ scriptApproved: false, stillApproved: false });
    expect(await youBuildVoiceRefusal(db.pool, id, LINES)).toBe("Approve the script in the app first.");
  });

  it("never blocks a normal film", async () => {
    const id = await make("normal");
    expect(await youBuildVoiceRefusal(db.pool, id, LINES)).toBeNull();
    expect(await youBuildImportRefusal(db.pool, id)).toBeNull();
  });
});
