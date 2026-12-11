import { beforeAll, describe, expect, it, vi } from "vitest";

// labels.js runs in the film page: it loads ./labels.json once (a language version's words) and records every part name.
let label: (id: string, english: string) => string;
const win: Record<string, unknown> = {};
beforeAll(async () => {
  vi.stubGlobal("window", win);
  vi.stubGlobal("fetch", async (url: string) => (url === "./labels.json" ? Response.json({ drum: "டிரம்", blank: "  ", long: "x".repeat(201) }) : new Response("no", { status: 404 })));
  ({ label } = await import("../../engine-kit/anything-3d/kit/labels.js"));
});

describe("label()", () => {
  it("gives the translated words when the film has them", () => expect(label("drum", "Drum")).toBe("டிரம்"));
  it("keeps the English when a translation is missing, blank or too long", () => {
    expect(label("chute", "Chute")).toBe("Chute");
    expect(label("blank", "Blank")).toBe("Blank");
    expect(label("long", "Long")).toBe("Long");
  });
  it("records every name in English, read-only, for the app", () => {
    const names = win.APP_LABELS as Record<string, string>;
    expect(names).toMatchObject({ drum: "Drum", chute: "Chute" });
    (win.APP_LABELS as Record<string, string>).drum = "changed";
    expect((win.APP_LABELS as Record<string, string>).drum).toBe("Drum");
  });
  it("refuses an id that is not small letters, numbers, - and _", () => expect(() => label("Bad Id", "x")).toThrow(/id/));
});
