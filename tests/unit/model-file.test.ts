import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanModel, modelProblem, OBJECT_NAME, objectInfoSchema } from "@/server/mango/model-file";

// SECURITY CONTROL test: a model file comes from a program that ran an AI's code, so only exactly what we know passes.

/* eslint-disable @typescript-eslint/no-explicit-any -- the tests bend the JSON into shapes no type allows */
type J = any;

/** One triangle: 3 positions (36 bytes), 3 normals (36 bytes), 3 short indices (6 bytes, padded to 8). */
const triangle = (): { json: J; bin: Buffer } => {
  const bin = Buffer.alloc(80);
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1].forEach((v, i) => bin.writeFloatLE(v, i * 4));
  [0, 1, 2].forEach((v, i) => bin.writeUInt16LE(v, 72 + i * 2));
  return {
    bin,
    json: {
      asset: { generator: "Khronos glTF Blender I/O v5.3.43", version: "2.0" },
      scene: 0,
      scenes: [{ name: "Scene", nodes: [0] }],
      nodes: [{ mesh: 0, name: "main_paint", translation: [0, 1, 0] }],
      materials: [{ name: "main_paint", doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [1, 0.5, 0, 1], metallicFactor: 0, roughnessFactor: 0.6 } }],
      meshes: [{ name: "body", primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", max: [1, 1, 0], min: [0, 0, 0] },
        { bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
        { bufferView: 2, componentType: 5123, count: 3, type: "SCALAR" },
      ],
      bufferViews: [
        { buffer: 0, byteLength: 36, byteOffset: 0, target: 34962 },
        { buffer: 0, byteLength: 36, byteOffset: 36, target: 34962 },
        { buffer: 0, byteLength: 6, byteOffset: 72, target: 34963 },
      ],
      buffers: [{ byteLength: 80 }],
    },
  };
};

const chunk = (type: number, body: Buffer, pad: number) => {
  const full = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4, pad)]);
  const head = Buffer.alloc(8);
  head.writeUInt32LE(full.length, 0);
  head.writeUInt32LE(type, 4);
  return Buffer.concat([head, full]);
};
const file = (chunks: Buffer[], version = 2, magic = 0x46546c67) => {
  const head = Buffer.alloc(12);
  head.writeUInt32LE(magic, 0);
  head.writeUInt32LE(version, 4);
  head.writeUInt32LE(12 + chunks.reduce((n, c) => n + c.length, 0), 8);
  return Buffer.concat([head, ...chunks]);
};
const glb = (json: J, bin: Buffer) => file([chunk(0x4e4f534a, Buffer.from(typeof json === "string" ? json : JSON.stringify(json)), 0x20), chunk(0x004e4942, bin, 0)]);

/** The good file with one thing changed. */
const bent = (change: (json: J, bin: Buffer) => void) => {
  const t = triangle();
  change(t.json, t.bin);
  return modelProblem(glb(t.json, t.bin));
};

describe("a good model file", () => {
  it("passes", () => {
    expect(bent(() => undefined)).toBeNull();
  });

  it("passes with parts inside parts, turned and sized", () => {
    expect(bent((j) => {
      j.nodes = [{ name: "arm", children: [1] }, { name: "wheel_0.001", mesh: 0, rotation: [0, 0, 0, 1], scale: [1, 1, 1] }];
    })).toBeNull();
  });

  it("passes for every object of our own library that has no bones, as Blender really writes them", () => {
    const { objects } = JSON.parse(readFileSync("engine-kit/cartoon-world/catalog.json", "utf8")) as { objects: Record<string, { file: string }> };
    const refused = Object.values(objects).flatMap((o) => {
      const bytes = readFileSync(`engine-kit/cartoon-world/models/${o.file}`);
      const why = modelProblem(bytes);
      // Our own are not held to the size limits of a built object; everything else must pass.
      if (!why && modelProblem(cleanModel(bytes))) return [`${o.file}: our rewriting of it is refused`];
      return why && !/too big|too many triangles/.test(why) ? [`${o.file}: ${why}`] : [];
    });
    expect(refused).toEqual([]);
  });
});

// Blender reads the JSON with another program than the check does: only our own rewriting of it is ever kept.
describe("what is kept", () => {
  const { json, bin } = triangle();
  const withText = (change: (s: string) => string) => file([chunk(0x4e4f534a, Buffer.from(change(JSON.stringify(json))), 0x20), chunk(0x004e4942, bin, 0)]);

  it("refuses a file whose JSON begins with a byte order mark", () => {
    expect(modelProblem(withText((s) => `\uFEFF${s}`))).toMatch(/JSON/);
  });

  it("writes a whole number as a whole number, once for each key, and the data as it was", () => {
    const odd = withText((s) => s.replace('"count":3', '"count":9,"count":3.0'));
    expect(modelProblem(odd)).toBeNull();
    const clean = cleanModel(odd);
    expect(modelProblem(clean)).toBeNull();
    const text = clean.subarray(20, 20 + clean.readUInt32LE(12)).toString("utf8");
    expect(text).not.toMatch(/3\.0|"count":9/);
    expect(JSON.parse(text)).toEqual(json);
    expect(clean.subarray(clean.length - bin.length)).toEqual(bin);
  });
});

describe("the file around the model", () => {
  const { json, bin } = triangle();
  const j = chunk(0x4e4f534a, Buffer.from(JSON.stringify(json)), 0x20);
  const b = chunk(0x004e4942, bin, 0);

  it("refuses a wrong first word", () => expect(modelProblem(file([j, b], 2, 0x12345678))).toMatch(/GLB/));
  it("refuses version 1", () => expect(modelProblem(file([j, b], 1))).toMatch(/GLB/));
  it("refuses a file too short to have a header", () => expect(modelProblem(Buffer.from("glTF"))).toMatch(/GLB/));
  it("refuses a length that is not the file's", () => expect(modelProblem(Buffer.concat([file([j, b]), Buffer.alloc(4)]))).toMatch(/length/));
  it("refuses a third chunk", () => expect(modelProblem(file([j, b, b]))).toMatch(/chunk/));
  it("refuses a file with no data chunk", () => expect(modelProblem(file([j]))).toMatch(/chunk/));
  it("refuses chunks in the other order", () => expect(modelProblem(file([b, j]))).toMatch(/chunk/));
  it("refuses a chunk longer than the file", () => {
    const f = file([j, b]);
    f.writeUInt32LE(0xfffffff0, 12);
    expect(modelProblem(f)).toMatch(/chunk/);
  });
  it("refuses text that is not JSON", () => expect(modelProblem(glb("{not json", bin))).toMatch(/JSON/));
  it("refuses JSON that is not an object", () => expect(modelProblem(glb("[1]", bin))).toBeTruthy());
  it("refuses bytes that are not UTF-8", () => expect(modelProblem(file([chunk(0x4e4f534a, Buffer.from([0xff, 0xfe, 0x7b, 0x7d]), 0x20), b]))).toMatch(/JSON/));
  it("refuses very deep JSON without falling over", () => expect(modelProblem(glb(`{"asset":${"[".repeat(50_000)}${"]".repeat(50_000)}}`, bin))).toBeTruthy());
  it("refuses over 1 MB", () => expect(modelProblem(Buffer.concat([file([j, b]), Buffer.alloc(1_048_577)]))).toMatch(/too big/));
});

describe("what a model may not hold", () => {
  it.each([
    ["a link outside, in a buffer", (j: J) => { j.buffers[0].uri = "http://example.com/x.bin"; }],
    ["a link outside, deep down", (j: J) => { j.materials[0].pbrMetallicRoughness.uri = "x"; }],
    ["extensions deep down", (j: J) => { j.nodes[0].extensions = { KHR_lights_punctual: {} }; }],
    ["extras deep down", (j: J) => { j.meshes[0].primitives[0].extras = { a: 1 }; }],
    ["extensionsUsed", (j: J) => { j.extensionsUsed = ["KHR_draco_mesh_compression"]; }],
    ["extensionsRequired", (j: J) => { j.extensionsRequired = []; }],
    ["a top key it does not know", (j: J) => { j.cameras = []; }],
    ["images", (j: J) => { j.images = []; }],
    ["skins", (j: J) => { j.skins = []; }],
    ["animations", (j: J) => { j.animations = []; }],
    ["a node camera", (j: J) => { j.nodes[0].camera = 0; }],
    ["a node skin", (j: J) => { j.nodes[0].skin = 0; }],
    ["node weights", (j: J) => { j.nodes[0].weights = [1]; }],
    ["a node matrix", (j: J) => { j.nodes[0].matrix = [1]; }],
    ["primitive targets", (j: J) => { j.meshes[0].primitives[0].targets = []; }],
    ["a sparse accessor", (j: J) => { j.accessors[0].sparse = { count: 1 }; }],
    ["a texture on a material", (j: J) => { j.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 }; }],
    ["glow", (j: J) => { j.materials[0].emissiveFactor = [1, 1, 1]; }],
    ["another vertex attribute", (j: J) => { j.meshes[0].primitives[0].attributes.TEXCOORD_0 = 0; }],
    ["a key named __proto__", (j: J) => { Object.defineProperty(j.nodes[0], "__proto__", { value: { mesh: 0 }, enumerable: true }); }],
    ["two buffers", (j: J) => { j.buffers.push({ byteLength: 4 }); }],
    ["two scenes", (j: J) => { j.scenes.push({ nodes: [] }); }],
    ["a scene that is not there", (j: J) => { j.scene = 1; }],
    ["another version", (j: J) => { j.asset.version = "1.0"; }],
  ])("refuses %s", (_, change) => {
    expect(bent(change)).toBeTruthy();
  });
});

describe("numbers that point outside", () => {
  it.each([
    ["a buffer longer than the data", (j: J) => { j.buffers[0].byteLength = 4096; }],
    ["a bufferView past the data", (j: J) => { j.bufferViews[2].byteOffset = 4096; }],
    ["a negative offset", (j: J) => { j.bufferViews[0].byteOffset = -36; }],
    ["a bufferView of another buffer", (j: J) => { j.bufferViews[0].buffer = 1; }],
    ["an accessor past its bufferView", (j: J) => { j.accessors[0].count = 4; }],
    ["an accessor offset past its bufferView", (j: J) => { j.accessors[0].byteOffset = 12; }],
    ["a range past the view once the stride is counted", (j: J) => { j.bufferViews[0].byteStride = 24; }],
    ["a count that is not a whole number", (j: J) => { j.accessors[0].count = 2.5; }],
    ["a count of nothing", (j: J) => { j.accessors[2].count = 0; }],
    ["an unknown number kind", (j: J) => { j.accessors[0].componentType = 5130; }],
    ["positions that are not floats", (j: J) => { j.accessors[0].componentType = 5123; }],
    ["indices that are floats", (j: J) => { j.accessors[2].componentType = 5126; j.accessors[2].count = 1; }],
    ["indices that do not make whole triangles", (j: J) => { j.accessors[2].count = 2; }],
    ["a normal count unlike the positions", (j: J) => { j.accessors[1].count = 2; }],
    ["a material that is not there", (j: J) => { j.meshes[0].primitives[0].material = 1; }],
    ["an accessor that is not there", (j: J) => { j.meshes[0].primitives[0].indices = 9; }],
    ["an attribute that is not there", (j: J) => { j.meshes[0].primitives[0].attributes.NORMAL = 9; }],
    ["a bufferView that is not there", (j: J) => { j.accessors[0].bufferView = 9; }],
    ["a node that is not there", (j: J) => { j.scenes[0].nodes = [5]; }],
    ["a mesh that is not there", (j: J) => { j.nodes[0].mesh = 5; }],
    ["a child that is not there", (j: J) => { j.nodes[0].children = [7]; }],
    ["a node that is its own child", (j: J) => { j.nodes[0].children = [0]; }],
    ["a ring of nodes", (j: J) => { j.nodes = [{ name: "a", children: [1] }, { name: "b", children: [0] }]; j.scenes[0].nodes = []; }],
    ["a node with two parents", (j: J) => { j.nodes = [{ name: "a", children: [2] }, { name: "b", children: [2] }, { name: "c", mesh: 0 }]; j.scenes[0].nodes = [0, 1]; }],
    ["a child that the scene also lists", (j: J) => { j.nodes = [{ name: "a", children: [1] }, { name: "c", mesh: 0 }]; j.scenes[0].nodes = [0, 1]; }],
    ["a place that is not three numbers", (j: J) => { j.nodes[0].translation = [0, 1]; }],
    ["a size that is not finite", (j: J) => { j.nodes[0].scale = [1, 1, null]; }],
  ])("refuses %s", (_, change) => {
    expect(bent(change)).toBeTruthy();
  });

  it("refuses an index that is not below the number of points", () => {
    expect(bent((_, bin) => bin.writeUInt16LE(3, 76))).toMatch(/index/);
  });

  it("refuses a point that is not a number", () => {
    expect(bent((_, bin) => bin.writeFloatLE(Number.NaN, 0))).toBeTruthy();
  });

  it("passes interleaved points and normals with a stride that fits", () => {
    expect(bent((j) => {
      j.bufferViews[0] = { buffer: 0, byteLength: 72, byteOffset: 0, byteStride: 24 };
      j.accessors[1] = { bufferView: 0, byteOffset: 12, componentType: 5126, count: 3, type: "VEC3" };
    })).toBeNull();
  });
});

describe("limits and names", () => {
  it("refuses a primitive that is not triangles, and takes mode 4 or none", () => {
    expect(bent((j) => { j.meshes[0].primitives[0].mode = 1; })).toBeTruthy();
    expect(bent((j) => { j.meshes[0].primitives[0].mode = 4; })).toBeNull();
  });
  it("refuses a primitive with no indices", () => {
    expect(bent((j) => { delete j.meshes[0].primitives[0].indices; })).toBeTruthy();
  });
  it("counts the triangles of every node that uses a mesh", () => {
    // 101 triangles a mesh, 198 nodes: 19,998 passes; 199 nodes of the same mesh do not.
    const many = (nodes: number) => {
      const t = triangle();
      const bin = Buffer.alloc(72 + 101 * 3 * 2 + 2);
      t.bin.copy(bin, 0, 0, 72);
      for (let i = 0; i < 101 * 3; i++) bin.writeUInt16LE(i % 3, 72 + i * 2);
      t.json.accessors[2].count = 303;
      t.json.bufferViews[2].byteLength = 606;
      t.json.buffers[0].byteLength = bin.length;
      t.json.nodes = Array.from({ length: nodes }, (_, i) => ({ name: `n${i}`, mesh: 0 }));
      t.json.scenes[0].nodes = t.json.nodes.map((_: J, i: number) => i);
      return modelProblem(glb(t.json, bin));
    };
    expect(many(198)).toBeNull();
    expect(many(199)).toMatch(/too many triangles/);
  });
  it("refuses 201 nodes", () => {
    expect(bent((j) => { j.nodes = Array.from({ length: 201 }, (_, i) => ({ name: `n${i}` })); })).toBeTruthy();
  });
  it.each(["two words", "", "a/b", "x".repeat(61), undefined, 7])("refuses the node name %s", (name) => {
    expect(bent((j) => { j.nodes[0].name = name; })).toMatch(/name/);
  });
});

describe("what is said about an object", () => {
  const info = { size: [2, 3.5, 4], colours: ["F2B21F"], wheels: true, swing: { axis: "x", closed: 0, open: 60, hinge: [0, 0, 2] } };

  it("takes a good one, with or without a swinging part", () => {
    expect(objectInfoSchema.safeParse(info).success).toBe(true);
    expect(objectInfoSchema.safeParse({ ...info, swing: null }).success).toBe(true);
  });

  it.each([
    ["too small", { size: [0.01, 1, 1] }],
    ["too big", { size: [1, 31, 1] }],
    ["two sides", { size: [1, 1] }],
    ["seven colours", { colours: Array.from({ length: 7 }, () => "FFFFFF") }],
    ["a colour name", { colours: ["red"] }],
    ["another key", { held: "arms" }],
    ["a swing on another axis", { swing: { axis: "w", closed: 0, open: 1, hinge: [0, 0, 0] } }],
    ["an endless swing", { swing: { axis: "x", closed: 0, open: Number.POSITIVE_INFINITY, hinge: [0, 0, 0] } }],
    ["a hinge far away", { swing: { axis: "x", closed: 0, open: 10, hinge: [0, 0, 99] } }],
    ["a swing with another key", { swing: { axis: "x", closed: 0, open: 10, hinge: [0, 0, 0], rest: 1 } }],
  ])("refuses %s", (_, change) => {
    expect(objectInfoSchema.safeParse({ ...info, ...change }).success).toBe(false);
  });

  it("names", () => {
    for (const good of ["crane", "road-roller", "jcb2"]) expect(OBJECT_NAME.test(good)).toBe(true);
    for (const bad of ["a", "Crane", "../x", "2x", "crane_2", "x".repeat(32), "crane\n"]) expect(OBJECT_NAME.test(bad)).toBe(false);
  });
});
