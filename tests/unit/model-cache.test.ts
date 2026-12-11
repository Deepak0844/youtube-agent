import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { modelCache, type KeptModel } from "@/server/models/cache";

let root: string, src: string;
const meta = (id = "sketchfab:abc123", name = "Cement Mixer Truck"): KeptModel => ({ id, source: "sketchfab", name, licence: "CC-BY", author: "A Maker", url: "https://sketchfab.com/3d-models/abc123", triangles: 40000, bytes: 6, keptAt: "2026-12-11T00:00:00.000Z" });

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "model-cache-"));
  src = path.join(mkdtempSync(path.join(tmpdir(), "model-src-")), "in.glb");
  writeFileSync(src, Buffer.from("glTF12"));
});

describe("the model cache", () => {
  it("put then get returns the same bytes and meta", async () => {
    const cache = modelCache(root);
    expect(await cache.get("sketchfab:abc123")).toBeNull();
    const file = await cache.put("sketchfab:abc123", src, meta());
    const got = await cache.get("sketchfab:abc123");
    expect(got?.file).toBe(file);
    expect(readFileSync(got!.file).toString()).toBe("glTF12");
    expect(got?.meta).toEqual(meta());
    expect(file).toBe(path.join(root, "models", "sketchfab", "abc123", "model.glb"));
  });

  it("two puts of the same id leave one whole file", async () => {
    const big = Buffer.alloc(3_000_000, 7);
    writeFileSync(src, big);
    const cache = modelCache(root);
    await Promise.all([cache.put("sketchfab:abc123", src, meta()), cache.put("sketchfab:abc123", src, meta())]);
    const dir = path.join(root, "models", "sketchfab", "abc123");
    expect(statSync(path.join(dir, "model.glb")).size).toBe(big.length);
    expect(readdirSync(dir).sort()).toEqual(["meta.json", "model.glb"]);
  });

  it("an id with / or .. cannot leave the cache folder", async () => {
    const cache = modelCache(root);
    for (const bad of ["sketchfab:../../x", "sketchfab:a/b", "../x:y", "sketchfab:..", "nasa:", "nosource"]) {
      await expect(cache.put(bad, src, meta(bad)), bad).rejects.toThrow();
      await expect(cache.get(bad), bad).rejects.toThrow();
    }
    expect(readdirSync(root)).toEqual([]);
  });

  it("search finds a kept model by a word of its name", async () => {
    const cache = modelCache(root);
    await cache.put("sketchfab:abc123", src, meta());
    await cache.put("nasa:rover", src, { ...meta("nasa:rover", "Perseverance Rover"), source: "nasa", licence: "public domain", author: "NASA" });
    const found = await cache.search("mixer");
    expect(found.map((c) => c.id)).toEqual(["kept:sketchfab:abc123"]);
    expect(found[0]).toMatchObject({ source: "kept", licence: "CC-BY", author: "A Maker", preview: null });
    expect(await cache.search("submarine")).toEqual([]);
    expect(await modelCache(path.join(root, "none")).search("mixer")).toEqual([]);
  });
});
