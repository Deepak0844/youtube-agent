import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// A signed-in owner for these routes; the session check itself is covered by the route inventory and auth tests.
let signedIn = true;
vi.mock("@/lib/auth/require-owner", () => ({
  requireOwnerApi: async () => (signedIn ? { sessionId: "s" } : Response.json({ error: "unauthorized" }, { status: 401 })),
}));

import { GET as fileGet } from "@/app/api/lemo/[videoId]/file/route";
import { POST as inputPost } from "@/app/api/lemo/[videoId]/input/route";
import { GET as outputGet } from "@/app/api/lemo/[videoId]/output/route";
import { GET as stateGet } from "@/app/api/lemo/[videoId]/state/route";
import { LEMO_DEFAULTS } from "@/server/core/lemo";
import { createLemoVideo } from "@/server/db/lemo-films";
import { newestStills } from "@/server/db/lemo-session";
import { createVideoRow } from "@/server/db/videos";
import { withTestDb, type TestDb } from "../support/db";

let db: TestDb;
let films: string;
let lemo: string;
let tsx: string;
beforeAll(async () => {
  db = await withTestDb();
  (globalThis as Record<symbol, unknown>)[Symbol.for("ytstudio.pool")] = db.pool;
  films = realpathSync(mkdtempSync(path.join(tmpdir(), "lemo-relay-")));
  process.env.LEMO_FILMS_ROOT = films;
  lemo = await createLemoVideo(db.pool, { topic: "t", notes: null, channelId: null, choices: { ...LEMO_DEFAULTS, style: "whiteboard", voice: "v" } });
  tsx = (await createVideoRow(db.pool, { format: "short", kind: "tsx", language: "en", topic: "x" })).id;
  const dir = path.join(films, lemo);
  mkdirSync(path.join(dir, "out"), { recursive: true });
  mkdirSync(path.join(dir, "frames"));
  writeFileSync(path.join(dir, "board.png"), "old");
  writeFileSync(path.join(dir, "out", "sheet.jpg"), "new");
  utimesSync(path.join(dir, "board.png"), new Date(1000), new Date(1000));
  writeFileSync(path.join(dir, "frames", "f1.png"), "frame");
  writeFileSync(path.join(dir, ".lemo-session.json"), "secret");
  writeFileSync(path.join(dir, "out", "final.mp4"), "0123456789");
  writeFileSync(path.join(films, "outside.png"), "outside");
  symlinkSync(path.join(films, "outside.png"), path.join(dir, "link.png"));
});
afterAll(async () => {
  rmSync(films, { recursive: true, force: true });
  await db?.stop();
});

const ctx = (videoId: string) => ({ params: Promise.resolve({ videoId }) });
const get = (id: string, query = "", headers: Record<string, string> = {}) => new Request(`http://localhost:3000/api/lemo/${id}/x${query}`, { headers: { host: "localhost:3000", ...headers } });
const file = (rel: string, headers?: Record<string, string>) => fileGet(get(lemo, `?path=${encodeURIComponent(rel)}`, headers), ctx(lemo));
const type = (id: string, origin: string) => inputPost(new Request(`http://localhost:3000/api/lemo/${id}/input`, { method: "POST", headers: { host: "localhost:3000", origin }, body: JSON.stringify({ data: "y" }) }), ctx(id));

describe("the lemo session routes", () => {
  it("serves a picture asked for by its fingerprint only while it still is that picture", async () => {
    mkdirSync(path.join(films, lemo, "youbuild"), { recursive: true });
    const still = path.join(films, lemo, "youbuild", "still.png");
    writeFileSync(still, "picture one");
    const sha = createHash("sha256").update("picture one").digest("hex");
    const ask = (v: string) => fileGet(get(lemo, `?path=${encodeURIComponent("youbuild/still.png")}&v=${v}`), ctx(lemo));
    const ok = await ask(sha);
    expect([ok.status, await ok.text(), ok.headers.get("content-type")]).toEqual([200, "picture one", "image/png"]);
    writeFileSync(still, "picture two");
    expect((await ask(sha)).status).toBe(404);
    expect((await ask("")).status).toBe(404);
    rmSync(path.join(films, lemo, "youbuild"), { recursive: true, force: true });
  });

  it("need the owner, the same origin, and a lemo video", async () => {
    signedIn = false;
    expect((await outputGet(get(lemo), ctx(lemo))).status).toBe(401);
    expect((await type(lemo, "http://localhost:3000")).status).toBe(401);
    signedIn = true;
    expect((await type(lemo, "http://evil.test")).status).toBe(403);
    expect((await outputGet(get(tsx), ctx(tsx))).status).toBe(404);
    expect((await stateGet(get(tsx), ctx(tsx))).status).toBe(404);
    expect((await type(tsx, "http://localhost:3000")).status).toBe(404);
  });

  it("send only pictures and the finished film from inside the film's folder", async () => {
    expect(await (await file("board.png")).text()).toBe("old");
    const part = await file("out/final.mp4", { range: "bytes=2-4" });
    expect([part.status, await part.text()]).toEqual([206, "234"]);
    for (const bad of ["../outside.png", "link.png", ".lemo-session.json", "out/../.lemo-session.json", "/etc/hosts", "lemo-voice"]) expect((await file(bad)).status, bad).toBe(404);
  });

  it("list the newest pictures first, leaving out frame folders, dot files and links", async () => {
    expect(await newestStills(path.join(films, lemo))).toEqual(["out/sheet.jpg", "board.png"]);
    const view = await (await stateGet(get(lemo), ctx(lemo))).json();
    expect(view).toMatchObject({ state: null, spentInr: null, capInr: 300, hasFinal: true });
  });
});
