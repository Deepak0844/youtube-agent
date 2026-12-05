import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkWaterHome, takeGround } from "../../engine-kit/mango-world/kit/maths.js";
import * as rules from "../../engine-kit/mango-world/kit/piece-rules.js";
import { hasPython, twoKits } from "./two-kits";

const { both, bothThrow } = twoKits("piece_rules", rules as unknown as Record<string, unknown>);

describe.skipIf(!hasPython)("the cut-open pieces' rules, the same in both looks", () => {
  it("works out home water", () => {
    both("water_state", [{ sump: 0, tank: 0.5, pump: true, tap: 0 }], { pump: false, rising: 0, falling: 1, tap: 0, drain: 0 });
    both("water_state", [{ sump: 0.8, tank: 0, pump: true, tap: 1 }], { pump: true, rising: 1, falling: 0, tap: 0, drain: 0 });
    both("water_state", [{ sump: 0.8, tank: 1, pump: true, tap: 0 }], { pump: false, rising: 0, falling: 1, tap: 0, drain: 0 });
    bothThrow("water_state", [{ sump: 3, tank: 0.5, pump: false, tap: 0 }], "sump must be from 0 to 1.");
    bothThrow("water_state", [{ sump: 0.8, tank: 0.5, pump: false, tap: -1 }], "tap must be from 0 to 1.");
    both("water_state", [{ sump: 0.8, tank: 0.5, pump: false, tap: 1, drain: 0.2 }], { pump: false, rising: 0, falling: 1, tap: 1, drain: 0.2 });
  });
  it("places points and knows part names", () => {
    both("placed", [[1, 0, 2], [3, 0, 0], 2], [5, 0, 4]);
    bothThrow("known", ["water-home", ["sump", "tap"], "pipe"], '"pipe" is not a part of water-home. Parts: sump, tap.');
    both("known", ["water-home", ["sump", "tap"], "tap"], "tap");
  });
  it("finds points along a flow path", () => {
    const path = [[0, 0, 0], [0, 0, 2], [3, 0, 2]];
    both("path_length", [path], 5);
    both("at_distance", [path, 3], [1, 0, 2]);
    both("at_distance", [path, 9], [3, 0, 2]);
    both("beads", [path, 0, 1, 2], [[[0, 0, 0], [0, 0, 1]], [[0.5, 0, 2], [1, 0, 0]]]);
    both("beads", [path, 1, 1, 1], [[[0, 0, 0.9], [0, 0, 1]]]);
    both("beads", [path, 7, 0, 1], [[[0, 0, 0], [0, 0, 1]]]);
  });
});

describe("home water in both kits", () => {
  const read = (f: string) => readFileSync(f, "utf8");
  it("ships its files into the Blender box", () => {
    for (const f of ["piece_rules.py", "piece.py", "piece_water.py", "piece_computer.py"]) expect(read("helper/blender/box.ts")).toContain(`"${f}"`);
    expect(read("engine-kit/blender/kit/kit.py")).toContain("def computer(self");
    expect(read("engine-kit/mango-world/kit/kit.js")).toContain("async computer(");
    expect(read("engine-kit/blender/kit/kit.py")).toContain("def water_home(self");
    expect(read("engine-kit/mango-world/kit/kit.js")).toContain("async waterHome(");
  });
  it("says what is wrong in both looks", () => {
    const py = read("engine-kit/blender/kit/kit.py") + read("engine-kit/blender/kit/piece_water.py");
    for (const m of ["kit.water_home needs a kit.place(..., cut=2) or more before it.", "kit.water_home works in a place with the default around and size.", "kit.water_home draws the ground itself: use no kit.borewell or kit.ground with it."]) expect(py).toContain(m);
  });
  it("refuses a place it cannot stand in", () => {
    const place = (o: object) => ({ cut: 3, around: [0, 0, 0], size: 1, ...o });
    expect(() => checkWaterHome(null)).toThrow("kit.waterHome needs a kit.place(..., { cut: 2 }) or more before it.");
    expect(() => checkWaterHome(place({ cut: 0 }))).toThrow("or more before it.");
    expect(() => checkWaterHome(place({ size: 2 }))).toThrow("kit.waterHome works in a place with the default around and size.");
    expect(() => checkWaterHome(place({}))).not.toThrow();
  });
  it("shares the ground with nobody, in either order", () => {
    const msg = "kit.waterHome draws the ground itself: use no kit.borewell or kit.ground with it.";
    expect(() => takeGround("borewell", "water")).toThrow(msg);
    expect(() => takeGround("ground", "water")).toThrow(msg);
    expect(() => takeGround("water", "borewell")).toThrow(msg);
    expect(() => takeGround("water", "ground")).toThrow(msg);
    expect(takeGround(null, "water")).toBe("water");
    expect(takeGround("borewell", "ground")).toBe("ground");
  });
});

describe.skipIf(!hasPython)("the computer's rules, the same in both looks", () => {
  it("works out what runs", () => {
    both("computer_state", [{ form: "server", open: 1, power: false, spun: 3, data: { "storage-memory": 1 }, heat: 1, out: 0.5 }], { open: 1, fan: 0, data: {}, heat: 0, out: 0.5 });
    both("computer_state", [{ form: "desktop", open: 0, power: true, spun: 0.25, data: { "storage-memory": -0.5 }, heat: 0, out: 0 }], { open: 0, fan: 90, data: { "storage-memory": -0.5 }, heat: 0, out: 0 });
    both("computer_state", [{ form: "desktop", power: true, spun: 1.5 }], { open: 0, fan: 180, data: {}, heat: 0, out: 0 });
    bothThrow("computer_state", [{ form: "server", open: 2, power: false, spun: 0, data: {}, heat: 0, out: 0 }], "open must be from 0 to 1.");
    bothThrow("computer_state", [{ form: "desktop", out: 1 }], "only a server slides out: leave out out=.");
    bothThrow("computer_state", [{ form: "laptop" }], 'computer form is "desktop" or "server", not "laptop".');
    bothThrow("computer_state", [{ form: "server", power: true, data: { wifi: 1 } }], '"wifi" is not a path of the computer. Paths: network-board, storage-memory, memory-processor, processor-network.');
  });
});
