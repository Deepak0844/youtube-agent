import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { needAble, needHeld, needSpout, needStand, stroke, swingPoint } from "../../engine-kit/mango-world/kit/maths.js";

// What things can do (cast.Thing and Person.hand_over in engine-kit/blender/kit/cast.py), read from the real catalogue.

const { objects } = JSON.parse(readFileSync("engine-kit/cartoon-world/catalog.json", "utf8")) as { objects: Record<string, object> };

describe("what a thing can do", () => {
  it("names the things that can, for one that cannot", () => {
    expect(() => needAble(objects, "car", "open")).toThrow('"car" cannot open. Objects that can: drill-lorry, house-a, house-c, hand-pump.');
    expect(() => needAble(objects, "house-a", "reach")).toThrow('"house-a" cannot reach. Objects that can: drill-lorry.');
    expect(() => needAble(objects, "drill-lorry", "reach")).not.toThrow();
  });
  it("holds only what can be held", () => {
    expect(() => needHeld(objects, "car")).toThrow('"car" cannot be held. Objects that can: bucket, pot, hand-pump, pipe, pipe-bend, shovel, hammer.');
    expect(() => needHeld(objects, "shovel")).not.toThrow();
  });
  it("pours only from a spout", () => {
    expect(() => needSpout(objects, "pot")).toThrow('"pot" has no spout. Objects that have one: hand-pump.');
  });
  it("stands an engine only on a thing with a stand", () => {
    expect(() => needStand(objects, "table")).toThrow('"table" has no stand. Objects that have one: workshop.');
    expect(() => needStand(objects, "workshop")).not.toThrow();
  });
});

describe("moving parts", () => {
  it("moves a hand pump's handle up and down once in 1.5 s", () => {
    expect(stroke(0)).toBeCloseTo(1);
    expect(stroke(0.75)).toBeCloseTo(0);
    expect(stroke(2, 2)).toBeCloseTo(1);
    expect(stroke(1, 2)).toBeCloseTo(1); // not before it starts
  });
  it("turns a part about its hinge", () => {
    // a quarter turn about x, hinge at [0, 1, 0]: a point 1 further along y comes to stand 1 above the hinge
    const [x, y, z] = swingPoint([0, 2, 0], [0, 1, 0], "x", 90);
    expect([x, y, z].map((v) => +v.toFixed(6) + 0)).toEqual([0, 1, 1]);
  });
});
