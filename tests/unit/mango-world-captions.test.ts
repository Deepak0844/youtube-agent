import { describe, expect, it } from "vitest";
import { allPlaced, cardAt, cardTall, faceBehind, wordPx } from "../../engine-kit/mango-world/kit/maths.js";

// Where captions and labels may go: the rules of engine-kit/blender/kit/kit.py, in the 1080x1920 layout.

const TEXTS = [
  { id: "tap", text: "Tap" },
  { id: "pump", text: "Pump" },
];
const card = { w: 300, h: 90 };

describe("a card's place", () => {
  it("is given as the Blender kit's half sizes", () => {
    expect(cardAt(TEXTS, new Set(), "tap", card, 0, 0.66)).toEqual({ w: 300 / 1080, h: 90 / 1920 });
  });
  it("is refused outside the picture", () => {
    const no = '"tap" does not fit the picture there: shorten it or move it towards the middle.';
    expect(() => cardAt(TEXTS, new Set(), "tap", card, 0.8, 0)).toThrow(no);
    expect(() => cardAt(TEXTS, new Set(), "tap", card, 0, -0.95)).toThrow(no);
    expect(() => cardAt(TEXTS, new Set(), "tap", { w: 1020, h: 90 }, 0, 0)).toThrow(no);
  });
  it("is for a text of TEXTS, once", () => {
    expect(() => cardAt(TEXTS, new Set(), "valve", card, 0, 0)).toThrow('"valve" is not in TEXTS: list every text there.');
    expect(() => cardAt(TEXTS, new Set(["tap"]), "tap", card, 0, 0)).toThrow('"tap" is placed twice: place each text once in build().');
  });
  it("is asked of every text", () => {
    expect(() => allPlaced(TEXTS, new Set(["tap"]))).toThrow("These TEXTS are never placed with kit.caption or kit.label: pump.");
    expect(() => allPlaced(TEXTS, new Set(["tap", "pump"]))).not.toThrow();
  });
});

describe("a card's size", () => {
  it("refuses one over 400 pixels tall", () => {
    expect(() => cardTall("tap", 400)).not.toThrow();
    expect(() => cardTall("tap", 401)).toThrow('Caption "tap" is too long: shorten it.');
  });
  it("makes a long word smaller, to 60, and further only if it is still wider than 1000", () => {
    const width = (each: number) => (px: number) => each * px;
    expect(wordPx(width(10))).toBe(84);
    expect(wordPx(width(13))).toBe(Math.floor((84 * 960) / (13 * 84)));
    expect(wordPx(width(16))).toBe(60); // 960 wide
    expect(wordPx(width(20))).toBe(50); // 60 would be 1200 wide
  });
});

describe("a word caption", () => {
  // half sizes of a card in the middle at height 0.6; places run from -1 to 1
  const [w, h, y] = [0.4, 0.05, 0.6];
  it("moves only for a head behind it", () => {
    expect(faceBehind([{ x: 0, y: 0.6, reach: 0.08 }], w, h, y)).toBe(true);
    expect(faceBehind([{ x: 0, y: 0.48, reach: 0.08 }], w, h, y)).toBe(true); // its top reaches the card
    expect(faceBehind([{ x: 0, y: 0.4, reach: 0.08 }], w, h, y)).toBe(false);
    expect(faceBehind([{ x: 0.6, y: 0.6, reach: 0.08 }], w, h, y)).toBe(false);
    expect(faceBehind([], w, h, y)).toBe(false);
  });
});
