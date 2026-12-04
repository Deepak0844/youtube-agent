import { describe, expect, it } from "vitest";
import { checkFilm, filmEvents, locked, tubeRings } from "../../engine-kit/mango-world/kit/maths.js";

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
