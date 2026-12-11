// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/videos/[id]/subject-actions", () => ({
  searchSubjectAction: vi.fn(),
  trySubjectAction: vi.fn(),
  confirmSubjectAction: vi.fn(),
  codeSubjectAction: vi.fn(),
  clearSubjectAction: vi.fn(),
}));
import { SubjectPicker, SubjectResults } from "@/app/(app)/videos/[id]/subject-picker";

afterEach(cleanup);

const VID = "01890000-0000-7000-8000-000000000003";
const model = { id: "sketchfab:8d1d", source: "sketchfab" as const, name: "Concrete Mixer Truck", author: "doty", licence: "CC-BY" as const, url: "https://x", triangles: 44310, size: [9, 3.5, 2.5] as [number, number, number], pieces: [{ n: 1, node: 13, triangles: 20000, size: [4, 2, 2] as [number, number, number], center: [0, 1, 0] as [number, number, number] }, { n: 2, node: 17, triangles: 9000, size: [2.5, 2.4, 2.4] as [number, number, number], center: [-2, 2, 0] as [number, number, number] }], smallPieces: 3, pictures: [] };
const picker = (state: Parameters<typeof SubjectPicker>[0]["subject"]["state"], approved = false, pictures: string[] = []) =>
  render(<SubjectPicker videoId={VID} approved={approved} subject={{ needed: true, words: "concrete mixer truck", state, pictures }} />);
const button = (name: string) => screen.queryByRole("button", { name });

describe("the subject picker", () => {
  it("with no pick: a words box with the topic's words, Search, and Build in code", () => {
    picker(null);
    expect((screen.getByRole("textbox", { name: "Search words" }) as HTMLInputElement).value).toBe("concrete mixer truck");
    expect(button("Search")).toBeTruthy();
    expect(button("Build in code")).toBeTruthy();
  });
  it("while preparing: says so, with nothing to press", () => {
    picker({ status: "trying", id: "sketchfab:8d1d", words: "concrete mixer truck", stageRunId: "r" });
    expect(document.body.textContent).toContain("Preparing");
    expect(document.body.textContent).toContain("about a minute");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
  it("when ready: the pieces pictures, the piece list, Use this model and Pick another", () => {
    picker({ status: "ready", model }, false, ["/media/a?sig=1", "/media/b?sig=1", "/media/c?sig=1"]);
    expect(screen.getAllByRole("img")).toHaveLength(3);
    expect(document.body.textContent).toContain("4 × 2 × 2 m");
    expect(document.body.textContent).toContain("3 small pieces");
    expect(button("Use this model")).toBeTruthy();
    expect(button("Pick another")).toBeTruthy();
  });
  it("when it failed: the reason and Search again", () => {
    picker({ status: "failed", id: "sketchfab:8d1d", message: "The model could not be slimmed in the box." });
    expect(document.body.textContent).toContain("could not be slimmed");
    expect(button("Search again")).toBeTruthy();
  });
  it("when chosen or code: a summary and Change, until the script is approved", () => {
    picker({ status: "chosen", model });
    expect(document.body.textContent).toContain("Concrete Mixer Truck");
    expect(button("Change")).toBeTruthy();
    cleanup();
    picker({ status: "code", reason: "none fit" });
    expect(document.body.textContent).toContain("Build in code");
    expect(button("Change")).toBeTruthy();
    cleanup();
    picker({ status: "chosen", model }, true);
    expect(button("Change")).toBeNull();
  });
});

describe("the search results", () => {
  const found = [
    { id: "sketchfab:8d1d", name: "Concrete Mixer Truck", author: "doty", licence: "CC-BY", triangles: 44310, previewUrl: "data:image/jpeg;base64,AAAA" },
    { id: "nasa:rover", name: "Rover", author: "NASA", licence: "public domain", triangles: null, previewUrl: "https://evil.example/x.jpg" },
  ];
  it("Use this one posts only the id and the words", () => {
    render(<SubjectResults videoId={VID} words="concrete mixer truck" found={found} />);
    const forms = document.querySelectorAll("form");
    expect(forms).toHaveLength(2);
    const sent = Object.fromEntries(new FormData(forms[0]!).entries());
    expect(sent).toEqual({ videoId: VID, id: "sketchfab:8d1d", words: "concrete mixer truck" });
    expect(screen.getAllByRole("button", { name: /Use this one/ })).toHaveLength(2);
  });
  it("shows only data: previews", () => {
    render(<SubjectResults videoId={VID} words="x" found={found} />);
    const imgs = screen.getAllByRole("img") as HTMLImageElement[];
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.getAttribute("src")).toMatch(/^data:image\//);
  });
});
