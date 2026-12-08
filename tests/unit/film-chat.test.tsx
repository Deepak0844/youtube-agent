// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FilmChat } from "@/app/(app)/videos/[id]/film-chat";

vi.mock("@/app/(app)/queue/actions", () => ({ sendBackAction: async () => ({}) }));
afterEach(cleanup);

const money = { usedInr: 120, limitInr: 500 };
const fields = { videoId: "v", gate: "video", seenHash: "h", seenVersions: "s" };
const messages = [{ gate: "video" as const, note: "add ramps", reply: "<img src=x> Added two ramps." }];

describe("the chat about a film", () => {
  it("shows each note and answer as plain text, and the money used", () => {
    const { container } = render(<FilmChat messages={messages} pending={null} fields={fields} money={money} />);
    expect(container.textContent).toContain("add ramps");
    expect(container.textContent).toContain("<img src=x> Added two ramps.");
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("₹120 of ₹500");
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect([...container.querySelectorAll<HTMLInputElement>("input[type=hidden]")].map((i) => `${i.name}=${i.value}`)).toEqual(["videoId=v", "gate=video", "seenHash=h", "seenVersions=s"]);
  });
  it("has no box to type in while the film is working or cannot be changed", () => {
    const { container } = render(<FilmChat messages={messages} pending="brighter" money={money} />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(container.textContent).toContain("brighter");
    expect(container.textContent).toContain("Working on it");
  });
});
