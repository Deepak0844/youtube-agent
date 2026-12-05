import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runBlenderJob, LIMITS, type BlenderDeps } from "../../helper/blender/jobs";
import { blenderRequestSchema, type BlenderJob } from "@/server/mango/blender-jobs";
import { syncFilm } from "@/server/mango/sync";

// SECURITY CONTROL: what the helper lets into a Blender box and out of it, and when it stops a job. A stand-in program
// plays Blender; the sandbox itself is proven on the Mac by its self-test.

const ID = "01890f3e-1111-7222-8333-123456789abc";
const FAKE = path.resolve("tests/fixtures/fake-blender.mjs");
const META = { dur: 3, ev: [{ t: 0.5, type: "ding", v: 1 }], texts: [{ id: "a", text: "Heat", style: "caption", t0: 0, t1: 3 }] };

let root: string;
let film: string;
let log: string;
let lines: string[];
let drawn: unknown[];
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "bh-")));
  film = path.join(root, "videos", ID, "mango");
  mkdirSync(path.join(film, "voice"), { recursive: true });
  mkdirSync(path.join(root, "kit"));
  writeFileSync(path.join(root, "kit", "run.py"), "KIT RUN");
  for (const f of ["kit.py", "cast.py", "world.py", "overlay.py", "borewell.py", "objects.py", "animal.py", "animal_rules.py", "piece_rules.py", "piece.py", "piece_water.py", "piece_computer.py", "piece_engine.py", "place_rules.py", "place_datacentre.py", "place_underwater.py", "place_space.py"]) writeFileSync(path.join(root, "kit", f), "KIT");
  mkdirSync(path.join(root, "world", "models"), { recursive: true });
  writeFileSync(path.join(root, "world", "catalog.json"), "{}");
  writeFileSync(path.join(root, "world", "models", "auto.glb"), "AUTO");
  writeFileSync(path.join(film, "film.py"), "DUR = 3");
  writeFileSync(path.join(film, "mix.py"), "mix");
  writeFileSync(path.join(film, "voice", "dur.json"), "{}");
  log = path.join(root, "runs.jsonl");
  plan({});
  lines = [];
  drawn = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function plan(p: Record<string, unknown>) {
  writeFileSync(path.join(root, "plan.json"), JSON.stringify({ log, meta: META, ...p }));
}
const deps = (over: Partial<BlenderDeps> = {}): BlenderDeps => ({
  command: (box, _script, args) => ({ cmd: process.execPath, args: [FAKE, box, ...args], env: { PATH: process.env.PATH!, HOME: box, TMPDIR: box, FAKE_PLAN: path.join(root, "plan.json") } }),
  kitDir: path.join(root, "kit"),
  worldDir: path.join(root, "world"),
  limits: { ...LIMITS, pollMs: 50, framesMs: 20_000 },
  captions: async (texts, out) => { drawn.push(texts); mkdirSync(out, { recursive: true }); writeFileSync(path.join(out, "index.json"), "{}"); },
  freeBytes: async () => 500 * 1024 ** 3,
  ...over,
});
const job = (j: BlenderJob, o: { signal?: AbortSignal; deps?: BlenderDeps } = {}) => runBlenderJob(o.deps ?? deps(), film, j, { signal: o.signal ?? new AbortController().signal, onLine: (l) => lines.push(l) });
const runs = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { box: string; mode: string; rest: string[]; pid: number; kit: string }) : []);
const keys = () => (existsSync(path.join(film, "frames3d")) ? readdirSync(path.join(film, "frames3d")) : []);
const frames = () => (keys()[0] ? readdirSync(path.join(film, "frames3d", keys()[0]!)).sort() : []);
const boxes = () => readdirSync(path.join(root, "videos", ID)).filter((f) => f.startsWith("blender-"));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe("blender job shapes", () => {
  const ok = (j: unknown, size = "1080x1920") => blenderRequestSchema.safeParse({ videoId: ID, size, job: j }).success;
  it("accepts the seven jobs and nothing else", () => {
    for (const j of [{ kind: "b_meta" }, { kind: "b_stills", times: [0, 1.5] }, { kind: "b_same", times: [1] }, { kind: "b_frames", from: 1, to: 120, total: 300 }, { kind: "b_encode", total: 300 }, { kind: "b_clean" }]) expect(ok(j), j.kind).toBe(true);
    for (const j of [
      { kind: "b_shell" }, { kind: "b_meta", extra: 1 }, { kind: "b_stills", times: [] }, { kind: "b_stills", times: [121] }, { kind: "b_same", times: [1, 2, 3, 4, 5] },
      { kind: "b_frames", from: 1, to: 121, total: 300 }, { kind: "b_frames", from: 5, to: 4, total: 300 }, { kind: "b_frames", from: 1, to: 100, total: 99 }, { kind: "b_frames", from: 0, to: 1, total: 3 },
      { kind: "b_encode", total: 2881 }, { kind: "video", fps: 24, workers: 1 },
    ]) expect(ok(j), JSON.stringify(j)).toBe(false);
    expect(ok({ kind: "b_meta" }, "1920x1080")).toBe(false);
    expect(ok({ kind: "b_meta" }, "720x1280")).toBe(true);
    expect(ok({ kind: "b_meta" }, "1280x720")).toBe(false);
  });
  it("takes an object by a plain name and nothing more", () => {
    expect(ok({ kind: "b_object", name: "crane" })).toBe(true);
    for (const j of [{ kind: "b_object", name: "../x" }, { kind: "b_object", name: "Crane" }, { kind: "b_object", name: "a" }, { kind: "b_object" }, { kind: "b_object", name: "crane", extra: 1 }]) expect(ok(j), JSON.stringify(j)).toBe(false);
  });
});

describe("the box", () => {
  it("tells the kit the picture size of a 720p film, and nothing for 1080p", async () => {
    const seen: (string | null)[] = [];
    const base = deps();
    const spy = deps({ command: (box, script, args) => { const f = path.join(box, "out", "size.json"); seen.push(existsSync(f) ? readFileSync(f, "utf8") : null); return base.command(box, script, args); } });
    const o = { signal: new AbortController().signal, onLine: () => undefined };
    await runBlenderJob(spy, film, { kind: "b_stills", times: [1] }, { ...o, size: "720x1280" });
    await runBlenderJob(spy, film, { kind: "b_stills", times: [1] }, o);
    expect(seen).toEqual(["[720, 1280]", null]);
  });
  it("holds the film's plain files with our kit on top, and is removed afterwards", async () => {
    writeFileSync(path.join(film, "run.py"), "THE FILM'S OWN run.py");
    expect(await job({ kind: "b_meta" })).toMatchObject({ code: 0, timedOut: false });
    expect(runs()[0]!.kit).toBe("KIT RUN"); // the film cannot replace the kit's runner
    expect(boxes()).toEqual([]);
  });
  // The box as Blender finds it: the job's own command looks at it just before Blender starts.
  const look = async (read: (box: string) => unknown) => {
    let seen: unknown;
    const base = deps();
    await job({ kind: "b_stills", times: [1] }, { deps: deps({ command: (box, script, args) => { seen = read(box); return base.command(box, script, args); } }) });
    return seen;
  };
  it("holds every file of the kit, over any of the film's own", async () => {
    const kit = ["run.py", "kit.py", "cast.py", "world.py", "overlay.py", "borewell.py", "objects.py", "animal.py", "animal_rules.py", "piece_rules.py", "piece.py", "piece_water.py", "piece_computer.py", "piece_engine.py", "place_rules.py", "place_datacentre.py", "place_underwater.py", "place_space.py"];
    for (const f of kit) writeFileSync(path.join(film, f), "THE FILM'S");
    expect(await look((box) => kit.map((f) => readFileSync(path.join(box, f), "utf8")))).toEqual(["KIT RUN", ...kit.slice(1).map(() => "KIT")]);
  });
  it("holds the film's own object files", async () => {
    writeFileSync(path.join(film, "obj_crane.py"), "THE CRANE");
    expect(await look((box) => readFileSync(path.join(box, "obj_crane.py"), "utf8"))).toBe("THE CRANE");
  });
  it("holds the model library", async () => {
    writeFileSync(path.join(root, "world", "models", "notes.txt"), "not a model");
    expect(await look((box) => [(readdirSync(path.join(box, "world"), { recursive: true }) as string[]).sort(), readFileSync(path.join(box, "world", "models", "auto.glb"), "utf8")]))
      .toEqual([["catalog.json", "models", path.join("models", "auto.glb")], "AUTO"]);
  });
  it("takes the library from the app, never from a film", async () => {
    mkdirSync(path.join(film, "world", "models"), { recursive: true });
    writeFileSync(path.join(film, "world", "models", "auto.glb"), "THE FILM'S");
    writeFileSync(path.join(film, "world", "models", "extra.glb"), "THE FILM'S");
    writeFileSync(path.join(film, "cast.py"), "THE FILM'S");
    expect(await look((box) => [readdirSync(path.join(box, "world", "models")), readFileSync(path.join(box, "world", "models", "auto.glb"), "utf8"), readFileSync(path.join(box, "cast.py"), "utf8")])).toEqual([["auto.glb"], "AUTO", "KIT"]);
  });
  it("does not mix frames drawn with an older model into a film", async () => {
    await job({ kind: "b_frames", from: 1, to: 2, total: 4 });
    const first = keys();
    writeFileSync(path.join(root, "world", "models", "auto.glb"), "A NEW AUTO");
    await job({ kind: "b_frames", from: 3, to: 4, total: 4 });
    expect(keys()).toHaveLength(1);
    expect(keys()).not.toEqual(first);
    expect(frames()).toEqual(["f_0003.png", "f_0004.png"]);
  });
  it("is removed after a failed job too", async () => {
    plan({ exit: 3 });
    expect(await job({ kind: "b_stills", times: [1] })).toMatchObject({ code: 3 });
    expect(boxes()).toEqual([]);
  });
  it("refuses a film folder that holds a link", async () => {
    symlinkSync("/etc/hosts", path.join(film, "data.json"));
    expect((await job({ kind: "b_meta" })).error).toMatch(/link/);
    expect(runs()).toEqual([]);
  });
  it("copies out only the named, plain, size-limited pictures", async () => {
    plan({ evil: true });
    await job({ kind: "b_frames", from: 1, to: 4, total: 4 });
    expect(frames()).toEqual(["f_0001.png"]); // 2 is a link, 3 is too big, 4 is no picture, 9999 was not asked
  });
});

describe("a shortcut made inside the box", () => {
  // The sandbox lets a film make links in its own box. The helper is outside the sandbox: following one would read, or
  // write, wherever it points.
  const outside = (files: Record<string, string | Buffer>) => {
    const dir = path.join(root, "private");
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), body);
    }
    return dir;
  };
  const picture = () => Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWMjWQAAAABJRU5ErkJggg==", "base64");
  const listing = (dir: string) => (readdirSync(dir, { recursive: true }) as string[]).sort();

  it("never brings a private picture out through a linked folder", async () => {
    const dir = outside({ "f_0001.png": picture() });
    plan({ shortcut: { at: "frames", to: dir } });
    await job({ kind: "b_frames", from: 1, to: 1, total: 1 });
    expect(frames()).toEqual([]);
  });
  it("never brings a private still or description out", async () => {
    const dir = outside({ "stills/t_1.png": picture(), "meta.json": JSON.stringify(META) });
    plan({ shortcut: { at: "out", to: dir } });
    await job({ kind: "b_stills", times: [1] });
    expect(existsSync(path.join(film, "stills", "t_1.jpg"))).toBe(false);
    lines = [];
    expect((await job({ kind: "b_meta" })).code).toBe(1);
    expect(existsSync(path.join(film, "events.json"))).toBe(false);
  });
  it("never writes or removes anything where the link points", async () => {
    const dir = outside({ "taken.png": "mine", "a.png": "mine", "b.png": "mine", "stills/t_1.png": picture() });
    const before = listing(dir);
    plan({ shortcut: { at: "out", to: dir } });
    await job({ kind: "b_stills", times: [1] });
    await job({ kind: "b_same", times: [1] });
    await job({ kind: "b_frames", from: 1, to: 1, total: 1 });
    expect(listing(dir)).toEqual(before);
    for (const f of ["taken.png", "a.png", "b.png"]) expect(readFileSync(path.join(dir, f), "utf8")).toBe("mine");
  });
});

describe("meta", () => {
  it("writes the sound events and the texts, and draws the captions", async () => {
    await job({ kind: "b_meta" });
    expect(JSON.parse(readFileSync(path.join(film, "events.json"), "utf8"))).toEqual({ dur: 3, ev: META.ev });
    expect(JSON.parse(readFileSync(path.join(film, "texts3d.json"), "utf8"))).toEqual(META.texts);
    expect(drawn).toEqual([META.texts]);
  });
  it("refuses what is not the film's shape, and says why", async () => {
    for (const meta of [{ ...META, dur: 121 }, { ...META, texts: [{ ...META.texts[0], id: "../x" }] }, { ...META, texts: [META.texts[0], META.texts[0]] }, { ...META, texts: [{ ...META.texts[0], t1: 9 }] }, { ...META, extra: 1 }]) {
      lines = [];
      plan({ meta });
      expect((await job({ kind: "b_meta" })).code).toBe(1);
      expect(lines.join("\n")).toMatch(/film\.py/);
    }
    expect(drawn).toEqual([]);
  });
});

describe("meta with LINES", () => {
  const LINES = { n01: 0.5, n02: 2 };
  const read = (f: string) => JSON.parse(readFileSync(path.join(film, f), "utf8")) as unknown;
  const voiced = () => {
    writeFileSync(path.join(film, "lines.json"), JSON.stringify([{ id: "n01", text: "Dig deep." }, { id: "n02", text: "Then stop.", say: "Then stop now." }]));
    writeFileSync(path.join(film, "voice", "dur.json"), JSON.stringify({ n01: 1, n02: 2 }));
    writeFileSync(path.join(film, "voice", "words.json"), JSON.stringify({ n01: [{ word: "Dig", startS: 0, endS: 0.5 }, { word: "deep.", startS: 0.5, endS: 1 }], n02: [] }));
  };

  it("writes word captions and cues when the film gives LINES", async () => {
    voiced();
    writeFileSync(path.join(film, "cues.json"), "THE FILM'S");
    plan({ meta: { ...META, lines: LINES } });
    expect(await job({ kind: "b_meta" })).toMatchObject({ code: 0 });
    expect(read("events.json")).toEqual({ dur: 3, ev: META.ev, lines: LINES });
    const words = [{ id: "w-0001", text: "Dig deep.", t0: 0.5, t1: 1.9 }, { id: "w-0002", text: "Then stop.", t0: 2, t1: 3 }];
    expect(read("words3d.json")).toEqual(words);
    expect(read("cues.json")).toEqual([{ t0: 0.5, t1: 1.5, text: "Dig deep." }, { t0: 2, t1: 3, text: "Then stop." }]);
    expect(drawn).toEqual([[...META.texts, ...words.map((w) => ({ id: w.id, text: w.text, style: "word" }))]]);
  });
  it("puts the word captions in the box the frames are drawn in", async () => {
    voiced();
    plan({ meta: { ...META, lines: LINES } });
    await job({ kind: "b_meta" });
    let seen = false;
    const base = deps();
    await job({ kind: "b_stills", times: [1] }, { deps: deps({ command: (box, script, args) => { seen = existsSync(path.join(box, "words3d.json")); return base.command(box, script, args); } }) });
    expect(seen).toBe(true);
  });
  it("gives an old film without LINES none, and keeps its own cues", async () => {
    voiced();
    writeFileSync(path.join(film, "words3d.json"), "[1]");
    writeFileSync(path.join(film, "cues.json"), "THE FILM'S");
    expect(await job({ kind: "b_meta" })).toMatchObject({ code: 0 });
    expect(existsSync(path.join(film, "words3d.json"))).toBe(false);
    expect(readFileSync(path.join(film, "cues.json"), "utf8")).toBe("THE FILM'S");
    expect(read("events.json")).toEqual({ dur: 3, ev: META.ev });
    expect(drawn).toEqual([META.texts]);
  });
  it("refuses by name what LINES gets wrong", async () => {
    voiced();
    for (const [meta, why] of [
      [{ ...META, lines: { ...LINES, n09: 1 } }, /film\.py.*"n09".*not in lines\.json.*n01, n02/],
      [{ ...META, lines: { ...LINES, constructor: 1 } }, /film\.py.*"constructor".*not in lines\.json/],
      [{ ...META, lines: { n01: 0.5 } }, /film\.py.*no start for "n02"/],
      [{ ...META, lines: { n01: 0.5, n02: 3 } }, /film\.py.*"n02".*after the film ends/],
      [{ ...META, lines: LINES, texts: [{ ...META.texts[0], id: "w-0001" }] }, /film\.py.*w-/],
    ] as const) {
      lines = [];
      plan({ meta });
      expect((await job({ kind: "b_meta" })).code).toBe(1);
      expect(lines.join("\n")).toMatch(why);
    }
    expect(drawn).toEqual([]);
  });
  it("says to voice the lines first when a line has no voice", async () => {
    voiced();
    writeFileSync(path.join(film, "voice", "dur.json"), JSON.stringify({ n01: 1 }));
    plan({ meta: { ...META, lines: LINES } });
    expect((await job({ kind: "b_meta" })).code).toBe(1);
    expect(lines.join("\n")).toMatch(/film\.py.*"n02".*voice_lines/);
  });
});

describe("pictures", () => {
  it("makes stills as jpg under the asked names", async () => {
    await job({ kind: "b_stills", times: [0, 1.5] });
    expect(readdirSync(path.join(film, "stills")).sort()).toEqual(["t_0.jpg", "t_1.5.jpg"]);
  });
  it("compares each frame drawn in order and in reverse", async () => {
    await job({ kind: "b_same", times: [1, 2] });
    expect(runs().map((r) => r.rest)).toEqual([["1", "2"], ["2", "1"]]);
    expect(lines.filter((l) => l.startsWith("SAME"))).toHaveLength(2);
    expect(lines.filter((l) => l.startsWith("BAD"))).toEqual([]);
  });
});

describe("frames", () => {
  it("keeps finished frames when the job is stopped, and draws only the rest next time", async () => {
    plan({ hangAt: 3 });
    const ac = new AbortController();
    const running = job({ kind: "b_frames", from: 1, to: 4, total: 4 }, { signal: ac.signal });
    while (!lines.includes("hanging")) await new Promise((r) => setTimeout(r, 20));
    ac.abort();
    await running;
    expect(frames()).toEqual(["f_0001.png", "f_0002.png"]);
    expect(alive(runs()[0]!.pid)).toBe(false);
    plan({});
    lines = [];
    await job({ kind: "b_frames", from: 1, to: 4, total: 4 });
    expect(lines.filter((l) => l.startsWith("@@"))).toEqual(["@@ frame 3 0.1s", "@@ frame 4 0.1s"]);
    expect(frames()).toHaveLength(4);
    // Everything is there: nothing is started.
    const before = runs().length;
    await job({ kind: "b_frames", from: 1, to: 4, total: 4 });
    expect(runs()).toHaveLength(before);
  });
  it("draws everything again when the picture files change, not when only sound or captions-file change", async () => {
    await job({ kind: "b_frames", from: 1, to: 2, total: 2 });
    const first = keys()[0];
    writeFileSync(path.join(film, "mix.py"), "new sound");
    writeFileSync(path.join(film, "cues.json"), "[]");
    await job({ kind: "b_frames", from: 1, to: 2, total: 2 });
    expect(keys()).toEqual([first]);
    writeFileSync(path.join(film, "film.py"), "DUR = 4");
    await job({ kind: "b_frames", from: 1, to: 2, total: 2 });
    expect(keys()).toHaveLength(1);
    expect(keys()[0]).not.toBe(first);
  });
  it("starts nothing without enough free disk, and says how much is needed", async () => {
    const r = await job({ kind: "b_frames", from: 1, to: 120, total: 2160 }, { deps: deps({ freeBytes: async () => 6 * 1024 ** 3 }) });
    expect(r.error).toMatch(/disk.*GB/);
    expect(runs()).toEqual([]);
  });
  it("makes the video only when every frame is there, and cleans on request", async () => {
    await job({ kind: "b_frames", from: 1, to: 2, total: 3 });
    expect((await job({ kind: "b_encode", total: 3 })).error).toMatch(/missing/);
    await job({ kind: "b_frames", from: 3, to: 3, total: 3 });
    expect(await job({ kind: "b_encode", total: 3 })).toMatchObject({ code: 0 });
    expect(existsSync(path.join(film, "video.mp4"))).toBe(true);
    await job({ kind: "b_clean" });
    expect(existsSync(path.join(film, "frames3d"))).toBe(false);
  });
});

describe("limits", () => {
  const stopped = async (limits: Partial<BlenderDeps["limits"]>, p: Record<string, unknown>) => {
    plan(p);
    const r = await job({ kind: "b_frames", from: 1, to: 2, total: 2 }, { deps: deps({ limits: { ...LIMITS, pollMs: 50, ...limits } }) });
    expect(boxes()).toEqual([]);
    for (const x of runs()) expect(alive(x.pid)).toBe(false);
    return r;
  };
  it("stops a job over its time limit", async () => {
    expect(await stopped({ framesMs: 400 }, { hang: true })).toMatchObject({ timedOut: true });
  });
  it("stops a job over its memory limit", async () => {
    expect((await stopped({ memoryBytes: 1024 }, { hang: true })).error).toMatch(/memory/);
  });
  it("stops a job whose box grows too big", async () => {
    expect((await stopped({ boxBytes: 2 * 1024 * 1024 }, { fill: 4 * 1024 * 1024 })).error).toMatch(/disk space/);
  });
});

describe("building one object", () => {
  // A real export of our own library: small, and it passes the check.
  const GOOD = readFileSync("engine-kit/cartoon-world/models/cone.glb");
  const INFO = { size: [0.4, 0.4, 0.6], colours: [], wheels: false, swing: null };
  const good = { glb: GOOD.toString("base64"), info: INFO };
  const CRANE: BlenderJob = { kind: "b_object", name: "crane" };
  const made = () => (existsSync(path.join(film, "objects3d")) ? readdirSync(path.join(film, "objects3d")).sort() : []);
  const linked = () => {
    const file = path.join(root, "private.glb");
    writeFileSync(file, GOOD);
    return file;
  };

  beforeEach(() => writeFileSync(path.join(film, "obj_crane.py"), "THE CRANE"));

  it("does not fail when the same object is asked for twice at once", async () => {
    plan({ object: good });
    expect((await Promise.all([job(CRANE), job(CRANE)])).map((r) => r.code)).toEqual([0, 0]);
    expect(made()).toEqual(["crane.glb", "crane.jpg", "crane.json"]);
  });

  it("brings out the checked model file, the picture and what is known, and removes its boxes", async () => {
    plan({ object: good });
    expect(await job(CRANE)).toMatchObject({ code: 0 });
    expect(runs().map((r) => [r.mode, ...r.rest])).toEqual([["object", "crane"]]);
    expect(made()).toEqual(["crane.glb", "crane.jpg", "crane.json"]);
    expect(readFileSync(path.join(film, "objects3d", "crane.glb"))).toEqual(GOOD);
    expect(JSON.parse(readFileSync(path.join(film, "objects3d", "crane.json"), "utf8"))).toEqual(INFO);
    expect(boxes()).toEqual([]);
  });

  const outside = Buffer.from('{"asset":{"version":"2.0"},"buffers":[{"uri":"http://example.com/x"}]}'.padEnd(72));
  const withUri = Buffer.concat([Buffer.from("676c5446020000000000000048000000" + "4a534f4e", "hex"), outside, Buffer.from("0000000042494e00", "hex")]);
  withUri.writeUInt32LE(withUri.length, 8);

  it.each([
    ["a link", () => ({ ...good, glb: undefined, link: linked() })],
    ["a folder", () => ({ ...good, glb: undefined, folder: true })],
    ["over 1 MB", () => ({ ...good, glb: Buffer.concat([GOOD, Buffer.alloc(1_048_577)]).toString("base64") })],
    ["a link outside itself", () => ({ ...good, glb: withUri.toString("base64") })],
    ["not there", () => ({ info: INFO })],
    ["described out of range", () => ({ ...good, info: { ...INFO, size: [99, 1, 1] } })],
    ["described with more than we know", () => ({ ...good, info: { ...INFO, run: "x" } })],
    ["described in words that are not JSON", () => ({ ...good, info: "{" })],
    ["without a picture", () => ({ ...good, noPicture: true })],
  ])("takes nothing when the model is %s, and says why", async (_, object) => {
    plan({ object: object() });
    expect(await job(CRANE)).toMatchObject({ code: 1, timedOut: false });
    expect(made()).toEqual([]);
    expect(lines.filter((l) => l.startsWith("FILM ERROR:"))).toHaveLength(1);
    expect(boxes()).toEqual([]);
  });

  it("leaves nothing of an earlier try after a failed one", async () => {
    plan({ object: good });
    await job(CRANE);
    plan({ object: good, exit: 3 });
    expect(await job(CRANE)).toMatchObject({ code: 3 });
    expect(made()).toEqual([]);
  });

  it("never removes through a linked objects3d folder", async () => {
    const dir = path.join(root, "private");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "crane.glb"), "mine");
    symlinkSync(dir, path.join(film, "objects3d"));
    plan({ object: good });
    await job(CRANE);
    expect(readFileSync(path.join(dir, "crane.glb"), "utf8")).toBe("mine"); // the link went, not what it pointed at
    expect(readdirSync(dir)).toEqual(["crane.glb"]);
  });

  it.each([CRANE, { kind: "b_stills", times: [1] }, { kind: "b_frames", from: 1, to: 1, total: 1 }] as BlenderJob[])("refuses a third object file ($kind)", async (j) => {
    writeFileSync(path.join(film, "obj_roller.py"), "x");
    writeFileSync(path.join(film, "obj_digger.py"), "x");
    plan({ object: good });
    expect((await job(j)).error).toMatch(/at most 2 new objects/);
    expect(runs()).toEqual([]);
  });
});

describe("kept objects in the box", () => {
  const kept = (files: Record<string, string>) => {
    mkdirSync(path.join(film, "kept3d"), { recursive: true });
    for (const [name, body] of Object.entries(files)) writeFileSync(path.join(film, "kept3d", name), body);
  };
  const inBox = async () => {
    let seen: string[] = [];
    const base = deps();
    await job({ kind: "b_stills", times: [1] }, { deps: deps({ command: (box, script, args) => { seen = (readdirSync(path.join(box, "world"), { recursive: true }) as string[]).filter((f) => f.startsWith("mine")).sort(); return base.command(box, script, args); } }) });
    return seen;
  };
  const key = async () => {
    await job({ kind: "b_frames", from: 1, to: 1, total: 1 });
    return keys();
  };

  it("puts the film's copy of the kept objects under world/mine", async () => {
    kept({ "catalog.json": '{"crane":{}}', "crane.glb": "CRANE", "notes.txt": "no", "Bad_Name.glb": "no" });
    expect(await inBox()).toEqual(["mine", path.join("mine", "catalog.json"), path.join("mine", "crane.glb")]);
  });
  it("adds nothing, and keeps the same frames, for a film with no kept objects", async () => {
    const before = await key();
    kept({ "catalog.json": "{}" });
    expect(await inBox()).toEqual([]);
    expect(await key()).toEqual(before);
  });
});

describe("what the AI cannot write", () => {
  // The data folder is on a Mac disk, where Kept3d and kept3d are one folder.
  it.each(["kept3d", "objects3d", "Kept3d", "OBJECTS3D", "Frames3d"])("refuses a %s folder in the AI's film", async (name) => {
    const work = path.join(root, "work");
    mkdirSync(path.join(work, "film", name), { recursive: true });
    writeFileSync(path.join(work, "film", name, "catalog.json"), "{}");
    await expect(syncFilm(work, film)).rejects.toThrow(/made by the app/);
  });
});
