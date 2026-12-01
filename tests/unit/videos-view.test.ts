import { describe, expect, it } from "vitest";
import { ageLabel, libraryHref, parseLibraryQuery } from "@/server/core/videos-view";

describe("parseLibraryQuery", () => {
  it("reads known filters and the page", () => {
    expect(parseLibraryQuery({ format: "short", status: "waiting", language: "ta", kind: "collage", page: "3" })).toEqual({ format: "short", status: "waiting", language: "ta", kind: "collage", page: 3 });
  });
  it("ignores unknown values, arrays take the first, bad pages become 1", () => {
    expect(parseLibraryQuery({ status: "nope", language: ["hi", "en"], page: "-2" })).toEqual({ format: undefined, status: undefined, language: "hi", kind: undefined, page: 1 });
    expect(parseLibraryQuery({ page: "1.5" }).page).toBe(1);
    expect(parseLibraryQuery({ page: "abc" }).page).toBe(1);
  });
});

describe("libraryHref", () => {
  it("keeps filters, drops page 1 and empties", () => {
    const f = parseLibraryQuery({ status: "done", page: "2" });
    expect(libraryHref(f)).toBe("/videos?status=done&page=2");
    expect(libraryHref(f, { page: 1 })).toBe("/videos?status=done");
    expect(libraryHref(f, { status: undefined, page: undefined })).toBe("/videos");
  });
});

describe("ageLabel", () => {
  const now = new Date("2026-01-02T12:00:00Z");
  it("is coarse", () => {
    expect(ageLabel(new Date("2026-01-02T11:59:50Z"), now)).toBe("just now");
    expect(ageLabel(new Date("2026-01-02T11:30:00Z"), now)).toBe("30 min ago");
    expect(ageLabel(new Date("2026-01-02T07:00:00Z"), now)).toBe("5 h ago");
    expect(ageLabel(new Date("2025-12-30T12:00:00Z"), now)).toBe("3 d ago");
  });
});
