import { describe, it } from "vitest";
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
});
