import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OpeningCheck } from "@/app/(app)/videos/[id]/opening-check";

describe("OpeningCheck", () => {
  it("shows the film at 0, 1 and 2 seconds with the three questions", () => {
    const html = renderToStaticMarkup(createElement(OpeningCheck, { src: "/media/film.mp4?sig=a" }));
    for (const t of ["0.01", "1", "2"]) expect(html).toContain(`film.mp4?sig=a#t=${t}"`);
    expect(html).toContain("sound off");
    expect(html).toContain("moving");
    expect(html).toContain("surprise");
  });
  it("says so plainly when there is no film file", () => {
    expect(renderToStaticMarkup(createElement(OpeningCheck, { src: null }))).toContain("no finished film");
  });
});
