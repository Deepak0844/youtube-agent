import { describe, expect, it } from "vitest";
import { applyLabels, checkFilm, checkWarp, filmEvents, locked, roomAt, tubeRings, warpMap } from "../../engine-kit/mango-world/kit/maths.js";

// What the app's film page does with film.js before anything is drawn. Drawing itself is checked by looking.

const film = {
  DUR: 6,
  LINES: { n02: 3, n01: 0.4 },
  EV: [{ t: 5, type: "ding" }],
  TEXTS: [{ id: "tap", text: "Tap", style: "label", t0: 1, t1: 4 }],
  build: () => {},
  update: () => {},
};

describe("the film page", () => {
  it("puts sounds, voice lines and texts in one list, by time", () => {
    expect(filmEvents(checkFilm(film))).toEqual([
      { t: 0.4, type: "line", id: "n01" },
      { t: 1, t1: 4, type: "text", id: "tap", text: "Tap", style: "label" },
      { t: 3, type: "line", id: "n02" },
      { t: 5, type: "ding" },
    ]);
  });
  it("names what film.js does not export", () => {
    const { build: _build, ...rest } = film;
    expect(() => checkFilm(rest)).toThrow("film.js must export build");
  });
  it("takes only plain data", () => {
    expect(() => checkFilm({ ...film, DUR: 121 })).toThrow("DUR is the film's seconds: more than 0 and at most 120.");
    expect(() => checkFilm({ ...film, EV: [{ type: "pop" }] })).toThrow('Every EV item needs a number t and a type, such as { t: 3.2, type: "pop" }.');
    expect(() => checkFilm({ ...film, LINES: { n01: "soon" } })).toThrow("LINES says the second each voice line starts: { n01: 0.4 }.");
    expect(() => checkFilm({ ...film, TEXTS: [{ id: "tap" }] })).toThrow("Every TEXTS item needs id, text, t0 and t1.");
    expect(() => checkFilm({ ...film, build: 1 })).toThrow("film.js must export build as a function");
  });
  it("cannot be written over by the film", () => {
    const window: Record<string, unknown> = {};
    const state: { EV?: unknown } = {};
    locked(window, { EV: () => state.EV });
    expect(() => {
      window.EV = [];
    }).toThrow(TypeError);
    expect(() => Object.defineProperty(window, "EV", { value: [] })).toThrow(TypeError);
    state.EV = [1];
    expect(window.EV).toEqual([1]);
  });
});

describe("a tube", () => {
  type P = [number, number, number];
  const far = (p: number[], a: P, b: P) => {
    const d = b.map((v, i) => v - a[i]!);
    const length = Math.hypot(...d);
    const along = p.reduce((s, v, i) => s + ((v - a[i]!) * d[i]!) / length, 0);
    return Math.hypot(...p.map((v, i) => v - a[i]! - (along * d[i]!) / length));
  };
  it("keeps its thickness round two corners", () => {
    const points: P[] = [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]];
    const rings = tubeRings(points, 0.1, 12);
    expect(rings).toHaveLength(4);
    rings.forEach((ring, i) => {
      for (const { point } of ring) {
        if (i > 0) expect(far(point, points[i - 1]!, points[i]!)).toBeCloseTo(0.1);
        if (i < 3) expect(far(point, points[i]!, points[i + 1]!)).toBeCloseTo(0.1);
      }
    });
  });
  it("does not blow up where it doubles back or two points meet", () => {
    const rings = tubeRings([[0, 0, 0], [0, 0, 1], [0, 0, 1], [0, 0, 0.2]], 0.1, 8);
    for (const ring of rings) for (const { point, normal } of ring) {
      expect(Math.hypot(point[0]!, point[1]!)).toBeLessThan(0.5);
      expect(Math.hypot(...normal)).toBeCloseTo(1);
    }
  });
});

// A film made again in another language keeps its pictures, and the app moves its time to the new voice.
describe("a film's time warped to another voice", () => {
  const anchors: Array<[number, number]> = [[0, 0], [10, 5], [20, 15]];
  it("maps new seconds to the old ones piece by piece, and back", () => {
    const { toOld, toNew } = warpMap(anchors);
    expect([toOld(0), toOld(10), toOld(20), toOld(5), toOld(15)]).toEqual([0, 5, 15, 2.5, 10]);
    expect([toNew(5), toNew(15), toNew(10)]).toEqual([10, 20, 15]);
  });
  it("goes on at the same pace outside its first and last point", () => {
    const { toOld, toNew } = warpMap(anchors);
    expect([toOld(25), toOld(-1), toNew(16), toNew(-2)]).toEqual([20, -1, 21, -2]);
  });
  it("leaves time alone with no anchors", () => {
    const { toOld, toNew } = warpMap([]);
    expect([toOld(7.5), toNew(7.5)]).toEqual([7.5, 7.5]);
  });
  it("takes only a list of ascending [new, old] pairs", () => {
    expect(checkWarp({ anchors })).toEqual(anchors);
    for (const bad of [null, {}, { anchors: [[0, 0]] }, { anchors: [[0, 0], [0, 1]] }, { anchors: [[0, 0], [1, 0]] }, { anchors: [[0, 0], [1, "2"]] }, { anchors: [[0, 0], [1, Infinity]] }, { anchors: [[0, 0, 1], [1, 1]] }, { anchors: Array.from({ length: 401 }, (_, i) => [i, i]) }]) {
      expect(() => checkWarp(bad)).toThrow("warp.json is { anchors: [[newSeconds, oldSeconds], ...] }");
    }
  });
  it("puts translated labels on the texts with the same id, and nothing else", () => {
    const texts = [{ id: "tap", text: "Tap", t0: 1, t1: 2 }, { id: "pump", text: "Pump", t0: 3, t1: 4 }];
    expect(applyLabels(texts, { tap: "குழாய்", unknown: "x", pump: 7 })).toEqual([{ id: "tap", text: "குழாய்", t0: 1, t1: 2, translated: true }, { id: "pump", text: "Pump", t0: 3, t1: 4 }]);
    expect(applyLabels(texts, null)).toEqual(texts);
    expect(applyLabels(texts, { tap: "x".repeat(201) })).toEqual(texts);
  });
  it("gives a translated card only the room that is left where it stands", () => {
    expect(roomAt(0)).toBe(960);
    expect(roomAt(-0.5)).toBe(507);
  });
});
