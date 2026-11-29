import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createHttp, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSessions } from "../../helper/session.mjs";
import { createServer } from "../../helper/server.mjs";

const ID = "11111111-2222-4333-8444-555555555555";
const ID2 = "99999999-2222-4333-8444-555555555555";
const ID3 = "33333333-2222-4333-8444-555555555555";
type Spawned = { cmd: string; args: string[]; opts: { cwd: string; env: Record<string, string> }; written: string[]; killed: boolean; emit(s: string): void; exit(code: number): void };
const spawned: Spawned[] = [];
const spawnPty = (cmd: string, args: string[], opts: Spawned["opts"]) => {
  let data: (s: string) => void = () => {};
  let exit: (e: { exitCode: number }) => void = () => {};
  const p: Spawned = { cmd, args, opts, written: [], killed: false, emit: (s) => data(s), exit: (c) => exit({ exitCode: c }) };
  spawned.push(p);
  return { onData: (f: typeof data) => (data = f), onExit: (f: typeof exit) => (exit = f), write: (s: string) => p.written.push(s), resize: () => {}, kill: () => { p.killed = true; exit({ exitCode: 0 }); } };
};

let dir: string;
let server: Server;
let base: string;
let cost: number | null = 0;
let unpriced: string | null = null;
let sessions: ReturnType<typeof createSessions>;
const config = () => ({ filmsRoot: path.join(dir, "films"), claudePath: "/bin/claude", libDir: "/lib/lemo", projectsDir: dir, path: "/usr/bin", fontFile: path.join(dir, "font.ttf") });
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "helper-"));
  writeFileSync(path.join(dir, "font.ttf"), "font");
  mkdirSync(path.join(dir, "project"));
  sessions = createSessions({ config: config(), spawnPty, readCost: async () => ({ usd: cost, unknownModel: unpriced }), tickMs: 20, trustSettleMs: 10 });
  server = createServer({ sessions, secret: "s3cret", health: async () => ({ ok: true }) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const call = (route: string, body?: unknown, secret = "s3cret") => fetch(base + route, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${secret}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const start = (over: object = {}) => ({ filmId: ID, prompt: "/lemo-opuscar hi", model: "claude-sonnet-5-5", effort: "medium", capUsd: 3, resume: false, voice: { url: "http://x/api/lemo/voice", token: "t" }, cols: 80, rows: 24, ...over });

async function readUntil(res: Response, want: string): Promise<string> {
  const reader = res.body!.getReader();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
    const out = [...text.matchAll(/^data: (.*)$/gm)].map((m) => Buffer.from(m[1]!, "base64").toString()).join("");
    if (out.includes(want)) { await reader.cancel(); return out; }
  }
  return text;
}

describe("lemo helper", () => {
  it("refuses every route without the secret", async () => {
    for (const [route, body] of [["/v1/health"], ["/v1/sessions", start()], [`/v1/sessions/${ID}`], [`/v1/sessions/${ID}/output`], [`/v1/sessions/${ID}/input`, { data: "x" }]] as const) expect((await call(route, body, "wrong")).status).toBe(401);
    expect(spawned).toHaveLength(0);
  });

  it("refuses a bad film id, model or effort and creates nothing", async () => {
    for (const bad of [{ filmId: "../a" }, { model: "claude-x" }, { effort: "max" }]) expect((await call("/v1/sessions", start(bad))).status).toBe(400);
    expect(spawned).toHaveLength(0);
    expect(existsSync(path.join(dir, "films"))).toBe(false);
  });

  it("starts claude with only the model, effort, session id, plugin and the opening message", async () => {
    expect((await call("/v1/sessions", start())).status).toBe(201);
    const p = spawned[0]!;
    const folder = path.join(dir, "films", ID);
    const info = JSON.parse(readFileSync(path.join(folder, ".lemo-session.json"), "utf8"));
    expect(p.cmd).toBe("/bin/claude");
    expect(p.args).toEqual(["--model", "claude-sonnet-5-5", "--effort", "medium", "--plugin-dir", "/lib/lemo/plugin", "--session-id", info.sessionId, "/lemo-opuscar hi"]);
    expect(p.opts.cwd).toBe(folder);
    expect(Object.keys(p.opts.env).sort()).toEqual(["HOME", "LANG", "LEMO_OPUSCAR_HOME", "PATH", "SHELL", "TERM", "USER"]);
    expect(statSync(path.join(folder, ".lemo-session.json")).mode & 0o777).toBe(0o600);
    expect(statSync(path.join(folder, "lemo-voice")).mode & 0o777).toBe(0o700);
    expect(readFileSync(path.join(folder, "fonts", "font.ttf"), "utf8")).toBe("font");
    expect(existsSync(path.join(folder, "out"))).toBe(true);
  });

  it("runs one film at a time", async () => {
    const r = await call("/v1/sessions", start({ filmId: ID2 }));
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "busy", filmId: ID });
  });

  it("replays the screen to a client that connects again, and passes keys through", async () => {
    spawned[0]!.emit("hello ");
    await readUntil(await call(`/v1/sessions/${ID}/output`), "hello ");
    spawned[0]!.emit("world");
    expect(await readUntil(await call(`/v1/sessions/${ID}/output`), "world")).toBe("hello world");
    expect((await call(`/v1/sessions/${ID}/input`, { data: "y\r" })).status).toBe(200);
    expect(spawned[0]!.written).toEqual(["y\r"]);
    expect(spawned[0]!.killed).toBe(false);
  });

  it("starts over with the message when resuming a session that never got as far as talking", async () => {
    const id = "33333333-2222-4333-8444-555555555555";
    spawned[0]!.exit(0);
    await call("/v1/sessions", start({ filmId: id }));
    await call(`/v1/sessions/${id}/stop`, {});
    expect((await call("/v1/sessions", start({ filmId: id, resume: true }))).status).toBe(201);
    expect(spawned.at(-1)!.args.slice(-3)).toEqual(["--session-id", expect.any(String), "/lemo-opuscar hi"]);
    await call(`/v1/sessions/${id}/stop`, {});
    spawned.length = 1;
    await call("/v1/sessions", start());
    spawned.splice(0, 2, spawned[1]!);
  });

  it("stops the session at the cap, and resume continues the same session id without the message", async () => {
    // lemo has talked, so there is a conversation to resume.
    writeFileSync(path.join(dir, "project", `${JSON.parse(readFileSync(path.join(dir, "films", ID, ".lemo-session.json"), "utf8")).sessionId}.jsonl`), "{}");
    cost = 3.01;
    await new Promise((r) => setTimeout(r, 100));
    const state = await (await call(`/v1/sessions/${ID}`)).json();
    expect(state).toMatchObject({ status: "capped", costUsd: 3.01 });
    expect(spawned[0]!.killed).toBe(true);
    cost = 0;
    expect((await call("/v1/sessions", start({ resume: true, capUsd: 6 }))).status).toBe(201);
    expect(spawned[1]!.args).toEqual(["--model", "claude-sonnet-5-5", "--effort", "medium", "--plugin-dir", "/lib/lemo/plugin", "--resume", state.sessionId]);
    await call(`/v1/sessions/${ID}/stop`, {});
    expect(await (await call(`/v1/sessions/${ID}`)).json()).toMatchObject({ status: "stopped", sessionId: state.sessionId });
  });

  it("stops a session that used a model with no price, and says which one, also after the helper restarts", async () => {
    expect((await call("/v1/sessions", start({ resume: true }))).status).toBe(201);
    const running = spawned.at(-1)!;
    [cost, unpriced] = [null, "claude-new-9"];
    await new Promise((r) => setTimeout(r, 100));
    expect(await (await call(`/v1/sessions/${ID}`)).json()).toMatchObject({ status: "unpriced", costUsd: null, unknownModel: "claude-new-9" });
    expect(running.killed).toBe(true);
    // a new helper has no memory of the stop: it reads the record again
    const fresh = createSessions({ config: config(), spawnPty, readCost: async () => ({ usd: null, unknownModel: "claude-new-9" }), trustSettleMs: 10 });
    expect(await fresh.state(ID)).toMatchObject({ status: "stopped", costUsd: null, unknownModel: "claude-new-9" });
    [cost, unpriced] = [0, null];
  });

  it("asks for the cost of the whole film, and a later cap can only lower the running one", async () => {
    const asked: unknown[][] = [];
    const one = createSessions({ config: config(), spawnPty, readCost: async (...a: unknown[]) => (asked.push(a), { usd: 1, unknownModel: null }), tickMs: 10, trustSettleMs: 10 });
    await one.start(start({ filmId: ID3, capUsd: 3 }));
    await new Promise((r) => setTimeout(r, 40));
    expect(asked[0]![2]).toBe(ID3);
    one.setCap(ID3, 50);
    one.setCap(ID3, 0.5);
    await new Promise((r) => setTimeout(r, 40));
    expect((await one.state(ID3)).status).toBe("capped");
    const two = createSessions({ config: config(), spawnPty, readCost: async () => ({ usd: 4, unknownModel: null }), tickMs: 10, trustSettleMs: 10 });
    await two.start(start({ filmId: ID3, capUsd: 3 }));
    two.setCap(ID3, 50);
    await new Promise((r) => setTimeout(r, 40));
    expect((await two.state(ID3)).status).toBe("capped");
  });

  // The app refuses a film whose cost went down, so a session stopped before the first 5 s check must not go on saying 0.
  it("reads the cost again once a session has stopped, however soon that was", async () => {
    const quick = createSessions({ config: config(), spawnPty, readCost: async () => ({ usd: 4, unknownModel: null }), tickMs: 60_000, trustSettleMs: 10 });
    await quick.start(start({ filmId: ID3, capUsd: 9 }));
    quick.stop(ID3);
    expect(await quick.state(ID3)).toMatchObject({ status: "stopped", costUsd: 4 });
  });

  it("says none for a film it has not seen", async () => {
    expect(await (await call(`/v1/sessions/${ID2}`)).json()).toMatchObject({ status: "none", sessionId: null });
    expect((await call("/v1/sessions", start({ filmId: ID2, resume: true }))).status).toBe(400);
  });
});

describe("a film folder the session tampered with", () => {
  const folder = () => path.join(dir, "films", ID);
  it("is never written through: links are replaced, the files they point at stay", async () => {
    const outside = path.join(dir, "outside.txt");
    writeFileSync(outside, "mine");
    for (const name of ["lemo-voice", ".lemo-session.json", "fonts/font.ttf"]) {
      const before = name === ".lemo-session.json" ? readFileSync(path.join(folder(), name)) : null;
      rmSync(path.join(folder(), name), { force: true });
      if (before) writeFileSync(outside, before); // a plausible session file behind the link
      symlinkSync(outside, path.join(folder(), name));
      const want = readFileSync(outside, "utf8");
      // A linked session file is not trusted to resume from; a new start replaces it.
      if (name === ".lemo-session.json") expect((await call("/v1/sessions", start({ resume: true }))).status).toBe(400);
      expect((await call("/v1/sessions", start({ resume: name !== ".lemo-session.json" }))).status).toBe(201);
      expect(readFileSync(outside, "utf8"), name).toBe(want);
      expect(lstatSync(path.join(folder(), name)).isSymbolicLink(), name).toBe(false);
      await call(`/v1/sessions/${ID}/stop`, {});
    }
  });
  it("cannot turn its saved session id into a command line flag", async () => {
    writeFileSync(path.join(folder(), ".lemo-session.json"), JSON.stringify({ sessionId: "--dangerously-skip-permissions" }));
    const before = spawned.length;
    expect((await call("/v1/sessions", start({ resume: true }))).status).toBe(400);
    expect(spawned).toHaveLength(before);
  });
});

describe("the folder trust question", () => {
  const E = "\u001b[";
  // As Claude Code draws it: words placed with cursor moves, "No, exit" highlighted first.
  const screen = (folder: string, on: "no" | "yes") =>
    `${E}1mAccessing${E}1Cworkspace:\r\n${folder}\r\nQuick${E}1Csafety${E}1Ccheck:\r\n${on === "no" ? "❯" : " "}No,${E}1Cexit\r\n${on === "yes" ? "❯" : " "}Yes,${E}1CI${E}1Ctrust${E}1Cthis${E}1Cfolder\r\n`;
  const fresh = "22222222-2222-4333-8444-555555555555";
  const wait = () => new Promise((r) => setTimeout(r, 40));
  const stop = () => call(`/v1/sessions/${fresh}/stop`, {});

  it("is answered for a folder just made: move to Yes, and press Enter only once Yes is highlighted", async () => {
    expect((await call("/v1/sessions", start({ filmId: fresh }))).status).toBe(201);
    const p = spawned.at(-1)!;
    p.emit(screen(path.join(dir, "films", fresh), "no"));
    await wait();
    expect(p.written).toEqual(["\u001b[B"]);
    p.emit(screen(path.join(dir, "films", fresh), "yes"));
    await wait();
    expect(p.written).toEqual(["\u001b[B", "\r"]);
    // Seen on the real thing: the screen is redrawn with "No" highlighted again and Enter is lost. Only the two changed lines are redrawn.
    p.emit("❯No, exit\r\n Yes, I trust this folder\r\n");
    await wait();
    p.emit(" No, exit\r\n❯Yes, I trust this folder\r\n");
    await wait();
    expect(p.written).toEqual(["\u001b[B", "\r", "\u001b[B", "\r"]);
    p.emit("Welcome to Claude Code\r\n"); // accepted
    await wait();
    p.emit(screen(path.join(dir, "films", fresh), "no")); // anything printed later is never answered
    await wait();
    expect(p.written).toHaveLength(4);
    await stop();
  });

  it("is left to the owner on resume, for another folder, and for any other question", async () => {
    expect((await call("/v1/sessions", start({ filmId: fresh, resume: true }))).status).toBe(201);
    const resumed = spawned.at(-1)!;
    resumed.emit(screen(path.join(dir, "films", fresh), "no"));
    await wait();
    expect(resumed.written).toEqual([]);
    await stop();
    rmSync(path.join(dir, "films", fresh), { recursive: true, force: true });
    await call("/v1/sessions", start({ filmId: fresh }));
    const p = spawned.at(-1)!;
    p.emit(screen("/Users/someone/else", "no"));
    p.emit("Do you want to proceed?\r\n❯ Yes\r\n  No\r\n");
    await wait();
    expect(p.written).toEqual([]);
    await stop();
  });
});

describe("lemo-voice", () => {
  const run = async (answers: object[]) => {
    const folder = mkdtempSync(path.join(tmpdir(), "voice-"));
    const seen: Array<{ method: string; auth: string; body: string }> = [];
    const app = createHttp((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push({ method: req.method!, auth: req.headers.authorization!, body });
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(req.method === "POST" ? { run: "r1" } : answers.shift()));
      });
    });
    await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
    writeFileSync(path.join(folder, ".lemo-session.json"), JSON.stringify({ voiceUrl: `http://127.0.0.1:${(app.address() as AddressInfo).port}/api/lemo/voice`, voiceToken: "tok" }));
    writeFileSync(path.join(folder, "lemo-voice"), readFileSync("helper/lemo-voice.cjs"));
    writeFileSync(path.join(folder, "lines.json"), JSON.stringify([{ id: "a", text: "Hello", voice: "ignored" }]));
    const result = await promisify(execFile)(process.execPath, [path.join(folder, "lemo-voice"), "lines.json", "voice"], { cwd: folder, env: { ...process.env, LEMO_VOICE_POLL_MS: "10" } }).then(
      (r) => ({ code: 0, out: r.stdout + r.stderr }),
      (e) => ({ code: e.code as number, out: String(e.stdout) + String(e.stderr) }),
    );
    app.close();
    rmSync(folder, { recursive: true, force: true });
    return { ...result, seen };
  };

  it("sends the lines and exits 0 when the app is done", async () => {
    const r = await run([{ status: "running" }, { status: "done", lines: [{ id: "a", seconds: 1.2 }] }]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("a 1.2");
    expect(r.seen[0]).toMatchObject({ method: "POST", auth: "Bearer tok", body: JSON.stringify({ lines: [{ id: "a", text: "Hello" }], out: "voice" }) });
  });
  it("exits 1 with the app's message when it failed", async () => {
    const r = await run([{ status: "failed", message: "Pick a voice provider" }]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("Pick a voice provider");
  });
});
