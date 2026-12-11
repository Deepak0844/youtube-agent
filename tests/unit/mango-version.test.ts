import { existsSync, mkdtempSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyKept, retimeFilm, writeSeedFiles } from "@/server/mango/version";

// A language version brings the main film's drawing over and moves its time to the new voice, without any AI run.

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "mango-version-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const put = async (file: string, text: string) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
};
const seed = { lines: [{ id: "n01", text: "Hi." }, { id: "n02", text: "Bye." }], treatment: "# Plan", facts: "- fact", turns: { name: "TURNS.json", text: '{"turns":[]}' }, texts: { tap: "Tap" } };

async function world() {
  const src = path.join(root, "src");
  const work = path.join(root, "work");
  const film = path.join(root, "film");
  const listed = ["film.js", "mix.py", "lines.json", "FACTS.md", "TREATMENT.md", "TURNS.json", "cues.json"];
  await put(path.join(src, ".synced.json"), JSON.stringify(listed));
  for (const f of listed) await put(path.join(src, f), `main ${f}`);
  await put(path.join(src, "events.json"), JSON.stringify({ dur: 8, ev: [], lines: { n01: 1, n02: 4 } }));
  await put(path.join(work, "film", "lines.json"), JSON.stringify([{ id: "n01", text: "வணக்கம்." }, { id: "n02", text: "போயிட்டு வரேன்." }]));
  await put(path.join(work, "film", "labels.json"), '{"tap":"குழாய்"}');
  await mkdir(film, { recursive: true });
  return { src, work, film };
}
const asked = (w: Awaited<ReturnType<typeof world>>, over: Partial<Parameters<typeof retimeFilm>[0]> = {}) => ({ sourceDir: w.src, workDir: w.work, filmDir: w.film, seed, sourceDurations: { n01: 2.5, n02: 2 }, durations: { n01: 6, n02: 2 }, ...over });

describe("retimeFilm", () => {
  it("brings the main film's drawing into the work folder, but not its words, and keeps the new lines and labels", async () => {
    const w = await world();
    await retimeFilm(asked(w));
    expect(await readFile(path.join(w.work, "film", "film.js"), "utf8")).toBe("main film.js");
    expect(await readFile(path.join(w.work, "film", "mix.py"), "utf8")).toBe("main mix.py");
    expect(await readFile(path.join(w.work, "film", "cues.json"), "utf8")).toBe("main cues.json");
    expect(JSON.parse(await readFile(path.join(w.work, "film", "lines.json"), "utf8"))[0].text).toBe("வணக்கம்.");
    expect(await readFile(path.join(w.work, "film", "labels.json"), "utf8")).toBe('{"tap":"குழாய்"}');
    expect(await readFile(path.join(w.work, "film", "TURNS.json"), "utf8")).toBe('{"turns":[]}');
  });

  it("saves the drawing, the new words and the labels in the film folder, with the time warp beside them", async () => {
    const w = await world();
    await retimeFilm(asked(w));
    expect(await readFile(path.join(w.film, "film.js"), "utf8")).toBe("main film.js");
    expect(JSON.parse(await readFile(path.join(w.film, "labels.json"), "utf8"))).toEqual({ tap: "குழாய்" });
    expect(JSON.parse(await readFile(path.join(w.film, "warp.json"), "utf8"))).toEqual({ anchors: [[0, 0], [1, 1], [7.5, 4], [9.5, 6], [11.5, 8]] });
  });

  it("an Anything in 3D version gets its warp as page-warp.json (the app wraps the AI's page), never warp.json", async () => {
    const w = await world();
    await put(path.join(w.src, "assets", "models", "sketchfab-8d1d.glb"), "glb");
    await put(path.join(w.src, ".synced.json"), JSON.stringify(["index.html", "assets/models/sketchfab-8d1d.glb", "lines.json"]));
    await put(path.join(w.src, "index.html"), "<html>");
    await retimeFilm(asked(w, { open: true }));
    expect(JSON.parse(await readFile(path.join(w.film, "page-warp.json"), "utf8"))).toEqual({ anchors: [[0, 0], [1, 1], [7.5, 4], [9.5, 6], [11.5, 8]] });
    expect(existsSync(path.join(w.film, "warp.json"))).toBe(false);
    expect(await readFile(path.join(w.film, "assets", "models", "sketchfab-8d1d.glb"), "utf8")).toBe("glb");
  });

  it("brings the app's own record of the downloads, so the version credits the same models", async () => {
    const w = await world();
    const main = path.join(root, "videos", "main", "mango");
    const mine = path.join(root, "videos", "version", "mango");
    await cp(w.src, main, { recursive: true });
    await put(path.join(main, ".synced.json"), JSON.stringify(["film.js", "lines.json"]));
    await mkdir(mine, { recursive: true });
    await put(path.join(main, "..", "models-used.json"), '[{"id":"a"}]');
    await put(path.join(main, "..", "box-hosts.json"), '["example.org"]');
    await retimeFilm(asked(w, { sourceDir: main, filmDir: mine, open: true }));
    expect(await readFile(path.join(mine, "..", "models-used.json"), "utf8")).toBe('[{"id":"a"}]');
    expect(await readFile(path.join(mine, "..", "box-hosts.json"), "utf8")).toBe('["example.org"]');
  });

  it("a Cartoon World version keeps warp.json only, read by its own page", async () => {
    const w = await world();
    await retimeFilm(asked(w));
    expect(existsSync(path.join(w.film, "page-warp.json"))).toBe(false);
  });

  it("refuses when the new labels are not the main film's labels, before it changes anything", async () => {
    const w = await world();
    await writeFile(path.join(w.work, "film", "labels.json"), '{"other":"x"}');
    await expect(retimeFilm(asked(w))).rejects.toThrow(/labels/);
    expect(existsSync(path.join(w.film, "warp.json"))).toBe(false);
    expect(existsSync(path.join(w.work, "film", "film.js"))).toBe(false);
  });

  it("refuses when the main film has not been drawn", async () => {
    const w = await world();
    await rm(path.join(w.src, "events.json"));
    await expect(retimeFilm(asked(w))).rejects.toThrow(/main film/);
  });
});

describe("writeSeedFiles", () => {
  it("puts the main film's facts, plan and sidecar in film/ and replaces what is there", async () => {
    const work = path.join(root, "work");
    await put(path.join(work, "film", "FACTS.md"), "old");
    await writeSeedFiles(work, seed);
    expect(await readFile(path.join(work, "film", "FACTS.md"), "utf8")).toBe("- fact");
    expect(await readFile(path.join(work, "film", "TREATMENT.md"), "utf8")).toBe("# Plan");
    expect(await readFile(path.join(work, "film", "TURNS.json"), "utf8")).toBe('{"turns":[]}');
  });
});

describe("copyKept", () => {
  it("gives a language version the models its main film used, and does not replace its own", async () => {
    const src = path.join(root, "src");
    const film = path.join(root, "film");
    await put(path.join(src, "kept3d", "catalog.json"), "{}");
    await put(path.join(src, "kept3d", "crane.glb"), "glb");
    await copyKept(src, film);
    expect(await readFile(path.join(film, "kept3d", "crane.glb"), "utf8")).toBe("glb");
    await put(path.join(src, "kept3d", "crane.glb"), "changed");
    await copyKept(src, film);
    expect(await readFile(path.join(film, "kept3d", "crane.glb"), "utf8")).toBe("glb");
  });
  it("does nothing when the main film kept nothing", async () => {
    await copyKept(path.join(root, "none"), path.join(root, "film"));
    expect(existsSync(path.join(root, "film", "kept3d"))).toBe(false);
  });
});
