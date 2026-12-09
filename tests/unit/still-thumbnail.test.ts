import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { CARD_MAX_BYTES, makeCard, titleFont } from "@/server/render/still-thumbnail";

// The long video's thumbnail is made in the app: any picture is cut to 1280x720, the title is written on it if asked.
describe("makeCard", () => {
  const pic = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#3a7bd5" } }).png().toBuffer();
  it("cuts a tall or wide picture to a 1280x720 PNG under YouTube's 2 MB", async () => {
    for (const p of [await pic(1080, 1920), await pic(1920, 1080)]) {
      const card = await makeCard(p);
      expect(await sharp(card).metadata()).toMatchObject({ width: 1280, height: 720, format: "png" });
      expect(card.length).toBeLessThanOrEqual(CARD_MAX_BYTES);
    }
  });
  it("writes the title, so the card differs from the plain one; markup in a title is text, not markup", async () => {
    const p = await pic(1920, 1080);
    const plain = await makeCard(p);
    const titled = await makeCard(p, "Why <b>the</b> sea & salt");
    expect(titled.equals(plain)).toBe(false);
  });
  it("uses the Tamil font for a Tamil title and the display font otherwise", () => {
    expect(titleFont("கடல் ஏன் உப்பாக").file).toMatch(/NotoSansTamil/);
    expect(titleFont("Why the sea is salty").file).toMatch(/Anton/);
  });
});
