// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { YouBuildView } from "@/server/db/you-build";
import { YouBuildCards } from "@/app/(app)/videos/[id]/you-build-cards";

afterEach(cleanup);
const view: YouBuildView = {
  script: { sha256: "a".repeat(64), value: { lines: [{ id: "l01", text: "<img src=x onerror=alert(1)> You build it." }], sources: [{ claim: "Opened 1914", confidence: "weak", url: "https://example.org/a" }], invented: ["the rock road"] } },
  scriptUnreadable: false, scriptApproved: false, still: { sha256: "b".repeat(64) }, stillApproved: false, says: [],
};
const show = (over: Partial<YouBuildView> = {}, running = true) => render(<YouBuildCards videoId="v1" view={{ ...view, ...over }} running={running} action={() => {}} pending={false} />);
const button = (name: string) => screen.queryByRole("button", { name }) as HTMLButtonElement | null;
const hidden = (root: HTMLElement, intent: string) => root.querySelector(`input[value="${intent}"]`)!.closest("form")!;

describe("You build cards", () => {
  it("shows the lines as plain text, each source with how sure we are, and what was invented", () => {
    const { container } = show();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)> You build it.");
    expect(container.querySelectorAll("img")).toHaveLength(1); // only the sample picture
    const link = screen.getByRole("link", { name: "https://example.org/a" });
    expect([link.getAttribute("rel"), link.getAttribute("target")]).toEqual(["noreferrer", "_blank"]);
    expect(container.textContent).toContain("Opened 1914");
    expect(container.textContent).toContain("weak");
    expect(container.textContent).toContain("the rock road");
    expect(container.textContent).toContain("To ask for changes, send a reply");
  });
  it("sends the fingerprint of what is shown, and holds the picture until the script is approved", () => {
    const { container } = show();
    expect((hidden(container, "approve_script").querySelector('input[name="seen"]') as HTMLInputElement).value).toBe("a".repeat(64));
    expect((hidden(container, "approve_still").querySelector('input[name="seen"]') as HTMLInputElement).value).toBe("b".repeat(64));
    expect(button("Approve script")!.disabled).toBe(false);
    expect(button("Approve picture")!.disabled).toBe(true);
    expect(screen.getByRole("img", { name: "Sample picture" }).getAttribute("src")).toBe(`/api/lemo/v1/file?path=youbuild%2Fstill.png&v=${"b".repeat(64)}`);
  });
  it("says Approved instead of offering the button, and can tell lemo again", () => {
    const { container } = show({ scriptApproved: true });
    expect(button("Approve script")).toBeNull();
    expect(container.textContent).toContain("Approved");
    expect(button("Approve picture")!.disabled).toBe(false);
    expect(button("Tell lemo to continue")).not.toBeNull();
    cleanup();
    show({ scriptApproved: true }, false);
    expect(button("Tell lemo to continue")).toBeNull();
  });
  it("lists every different spoken spelling, and says when the script cannot be read", () => {
    const a = show({ says: [{ id: "l01", text: "A bascule.", say: "A baskyool." }] });
    expect(a.container.textContent).toContain('l01: "A bascule." is spoken as "A baskyool."');
    cleanup();
    const b = show({ script: null, scriptUnreadable: true, still: null });
    expect(b.container.textContent).toContain("The script is not readable yet.");
    expect(button("Approve script")).toBeNull();
    cleanup();
    expect(show({ script: null, still: null }).container.textContent).toContain("No script yet.");
  });
});
