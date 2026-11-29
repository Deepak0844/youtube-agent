import { describe, expect, it } from "vitest";
import { recommendStyles } from "../../helper/recommend.mjs";

const styles = [
  { slug: "iso-infographic", name: "Isometric Infographic", category: "Line Diagrams", uses: ["Process explainers"] },
  { slug: "blueprint", name: "Blueprint", category: "Line Diagrams", uses: ["Engineering"] },
  { slug: "whiteboard", name: "Whiteboard Explainer", category: "Sketch", uses: ["Science"] },
  { slug: "watercolor", name: "Watercolor Brush", category: "Painting", uses: [] },
];
const asked: string[] = [];
const answer = (text: string) => async (prompt: string) => (asked.push(prompt), text);

describe("style recommendation", () => {
  it("asks with the topic and every style, and returns up to three known styles with a reason", async () => {
    const text = 'Here:\n[{"slug":"blueprint","why":"Shows the inside."},{"slug":"made-up","why":"x"},{"slug":"whiteboard","why":"Step by step."},{"slug":"blueprint","why":"again"},{"slug":"watercolor","why":"c"},{"slug":"iso-infographic","why":"d"}]';
    const picks = await recommendStyles({ topic: "How a microwave heats food", notes: "inside view", styles }, answer(text));
    expect(picks.map((p: { slug: string }) => p.slug)).toEqual(["blueprint", "whiteboard", "watercolor"]);
    expect(picks[0]).toEqual({ slug: "blueprint", why: "Shows the inside." });
    expect(asked[0]).toContain("How a microwave heats food");
    expect(asked[0]).toContain("inside view");
    for (const s of styles) expect(asked[0]).toContain(s.slug);
  });
  it("refuses an answer with no usable style, and a request without a topic or styles", async () => {
    await expect(recommendStyles({ topic: "t", styles }, answer("no idea"))).rejects.toMatchObject({ status: 502 });
    await expect(recommendStyles({ topic: "", styles }, answer("[]"))).rejects.toMatchObject({ status: 400 });
    await expect(recommendStyles({ topic: "t", styles: [] }, answer("[]"))).rejects.toMatchObject({ status: 400 });
  });
});
