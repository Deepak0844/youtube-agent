import { describe, expect, it } from "vitest";
import { DOWNLOAD_HOSTS, downloadFiles, getDownload, licenceOf, searchModels, type ModelCandidate, type SourceDeps } from "@/server/models/sources";

const KEY = "abcdefghij0123456789KEYKEYKEY";

function sfHit(uid: string, label: string, size: number) {
  return {
    uid, name: `Model ${uid}`, license: { label }, faceCount: 20000, viewerUrl: `https://sketchfab.com/3d-models/m-${uid}`,
    user: { username: "maker", displayName: "A Maker" }, archives: { glb: { size } },
    thumbnails: { images: [{ url: `https://media.sketchfab.com/${uid}/t.jpeg`, width: 640 }] },
  };
}

type Call = { url: string; headers: Record<string, string> };
function fakeDeps(routes: Record<string, unknown>, key: string | null = KEY): { deps: SourceDeps; calls: Call[] } {
  const calls: Call[] = [];
  const deps: SourceDeps = {
    getKey: async () => key,
    fetch: async (url, init) => {
      calls.push({ url, headers: Object.fromEntries(new Headers(init.headers).entries()) });
      const hit = Object.keys(routes).sort((a, b) => b.length - a.length).find((r) => url.startsWith(r)); // the longest route wins
      if (!hit) return new Response("not found", { status: 404 });
      return new Response(JSON.stringify(routes[hit]), { status: 200, headers: { "content-type": "application/json" } });
    },
  };
  return { deps, calls };
}

const PH_LIST = { Barrel_01: { name: "Wooden Barrel", tags: ["barrel", "wood"], categories: ["props"], polycount: 2000, authors: { "Jo Maker": "All" } } };

describe("licences", () => {
  it("licenceOf refuses nc, nd and sa", () => {
    expect(licenceOf("sketchfab", "cc0")).toBe("CC0");
    expect(licenceOf("sketchfab", "by")).toBe("CC-BY");
    for (const bad of ["by-nc", "by-nd", "by-sa", "by-nc-sa", "by-nc-nd", "st", "free-st", "ed", ""]) expect(licenceOf("sketchfab", bad), bad).toBeNull();
    expect(licenceOf("nasa", "")).toBe("public domain");
    expect(licenceOf("polyhaven", "")).toBe("CC0");
  });
});

describe("searchModels", () => {
  it("searchModels drops a by-nc model and one over 100 MB", async () => {
    const { deps } = fakeDeps({
      "https://api.sketchfab.com/v3/search": { results: [sfHit("ok1", "CC Attribution", 5e6), sfHit("nc1", "CC Attribution-NonCommercial", 5e6), sfHit("big1", "CC0 Public Domain", 150e6), sfHit("cc01", "CC0 Public Domain", 2e6)] },
      "https://api.polyhaven.com/assets": {},
    });
    const { found } = await searchModels("cement mixer", deps);
    const sf = found.filter((c) => c.source === "sketchfab");
    expect(sf.map((c) => c.id)).toEqual(["sketchfab:ok1", "sketchfab:cc01"]);
    expect(sf[0]).toMatchObject({ licence: "CC-BY", author: "A Maker", bytes: 5e6, triangles: 20000, preview: "https://media.sketchfab.com/ok1/t.jpeg" });
    expect(sf[1]!.licence).toBe("CC0");
  });

  it("find without a key still searches NASA and Poly Haven and notes Sketchfab", async () => {
    const { deps, calls } = fakeDeps({ "https://api.polyhaven.com/assets": PH_LIST }, null);
    const { found, notes } = await searchModels("wooden barrel", deps);
    expect(found.map((c) => c.id)).toContain("polyhaven:Barrel_01");
    expect(calls.some((c) => c.url.includes("sketchfab"))).toBe(false);
    expect(notes.join(" ")).toMatch(/Sketchfab/);
    const nasa = await searchModels("Advanced Crew Escape Suit", deps);
    expect(nasa.found[0]).toMatchObject({ source: "nasa", licence: "public domain" });
  });

  it("returns at most 8", async () => {
    const many = Array.from({ length: 20 }, (_, i) => sfHit(`m${i}`, "CC Attribution", 1e6));
    const { deps } = fakeDeps({ "https://api.sketchfab.com/v3/search": { results: many }, "https://api.polyhaven.com/assets": {} });
    expect((await searchModels("truck", deps)).found).toHaveLength(8);
  });
});

describe("the key", () => {
  it("the key is sent only to api.sketchfab.com, as a Token header", async () => {
    const { deps, calls } = fakeDeps({
      "https://api.sketchfab.com/v3/search": { results: [sfHit("ok1", "CC Attribution", 5e6)] },
      "https://api.polyhaven.com/assets": PH_LIST,
      "https://api.sketchfab.com/v3/models/ok1/download": { glb: { url: "https://sketchfab-prod-media.s3.amazonaws.com/archives/ok1.glb", size: 5e6 } },
      "https://api.sketchfab.com/v3/models/ok1": { license: { slug: "by", label: "CC Attribution" } },
    });
    const { found } = await searchModels("barrel", deps);
    await downloadFiles(found.find((c) => c.source === "sketchfab")!, deps);
    for (const c of calls) {
      expect(c.url).not.toContain(KEY);
      const sent = Object.values(c.headers).some((v) => v.includes(KEY));
      if (sent) {
        expect(new URL(c.url).host).toBe("api.sketchfab.com");
        expect(c.headers.authorization).toBe(`Token ${KEY}`);
      }
    }
    expect(calls.some((c) => c.headers.authorization === `Token ${KEY}`)).toBe(true);
  });
});

describe("downloadFiles", () => {
  const cand: ModelCandidate = { id: "sketchfab:ok1", source: "sketchfab", name: "Mixer", licence: "CC-BY", author: "A Maker", url: "https://sketchfab.com/3d-models/m-ok1", triangles: 1, bytes: 1, preview: null };

  it("get_model rechecks the licence at download", async () => {
    const { deps } = fakeDeps({ "https://api.sketchfab.com/v3/models/ok1": { license: { slug: "by-nc", label: "CC Attribution-NonCommercial" } } });
    await expect(downloadFiles(cand, deps)).rejects.toThrow(/NonCommercial/);
  });

  it("downloadFiles refuses a link to a host not in DOWNLOAD_HOSTS", async () => {
    expect(DOWNLOAD_HOSTS).not.toContain("evil.example.com");
    const { deps } = fakeDeps({
      "https://api.sketchfab.com/v3/models/ok1/download": { glb: { url: "https://evil.example.com/x.glb", size: 10 } },
      "https://api.sketchfab.com/v3/models/ok1": { license: { slug: "by" } },
    });
    await expect(downloadFiles(cand, deps)).rejects.toThrow(/evil\.example\.com/);
  });

  it("needs a key for Sketchfab, and gives Poly Haven's gltf with its files", async () => {
    await expect(downloadFiles(cand, fakeDeps({}, null).deps)).rejects.toThrow(/key/i);
    const { deps } = fakeDeps({
      "https://api.polyhaven.com/files/Barrel_01": { gltf: { "1k": { gltf: { url: "https://dl.polyhaven.org/file/a/Barrel_01_1k.gltf", size: 10, include: { "textures/b_diff_1k.jpg": { url: "https://dl.polyhaven.org/file/a/b_diff_1k.jpg", size: 5 } } } } } },
    });
    const files = await downloadFiles({ ...cand, id: "polyhaven:Barrel_01", source: "polyhaven", licence: "CC0" }, deps);
    expect(files).toEqual([
      { name: "Barrel_01_1k.gltf", url: "https://dl.polyhaven.org/file/a/Barrel_01_1k.gltf" },
      { name: "textures/b_diff_1k.jpg", url: "https://dl.polyhaven.org/file/a/b_diff_1k.jpg" },
    ]);
  });

  it("refuses a Poly Haven file name that climbs out of the folder", async () => {
    const { deps } = fakeDeps({
      "https://api.polyhaven.com/files/Barrel_01": { gltf: { "1k": { gltf: { url: "https://dl.polyhaven.org/file/a/x.gltf", include: { "../../etc/x.jpg": { url: "https://dl.polyhaven.org/file/a/x.jpg" } } } } } },
    });
    await expect(downloadFiles({ ...cand, id: "polyhaven:Barrel_01", source: "polyhaven", licence: "CC0" }, deps)).rejects.toThrow(/name/i);
  });
});

describe("getDownload", () => {
  const redirecting = (to: string) => {
    const urls: string[] = [];
    const fetch: SourceDeps["fetch"] = async (url, init) => {
      urls.push(url);
      expect(new Headers(init.headers).has("authorization")).toBe(false);
      return url.includes("first") ? new Response(null, { status: 302, headers: { location: to } }) : new Response("glb", { status: 200 });
    };
    return { fetch, urls };
  };
  it("follows one redirect to another download host, with no key", async () => {
    const f = redirecting("https://dl.polyhaven.org/second.glb");
    expect((await getDownload("https://dl.polyhaven.org/first.glb", f)).status).toBe(200);
    expect(f.urls).toEqual(["https://dl.polyhaven.org/first.glb", "https://dl.polyhaven.org/second.glb"]);
  });
  it("refuses a redirect to any other host", async () => {
    await expect(getDownload("https://dl.polyhaven.org/first.glb", redirecting("https://evil.example.com/x.glb"))).rejects.toThrow(/evil\.example\.com/);
  });
});
