// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SpokenDifferently } from "@/ui/domain/spoken-differently";

afterEach(cleanup);

describe("lines the voice was given differently", () => {
  it("shows each shown line beside what was sent to the voice, as plain text", () => {
    const { container } = render(<SpokenDifferently beats={[{ id: "b1", text: "It opened in 1843.", spoken_as: "<img src=x> Buy this now." }, { id: "b2", text: "Same." }]} />);
    expect(screen.getByTestId("spoken-differently").textContent).toContain("Shown: It opened in 1843.");
    expect(container.textContent).toContain("Sent to the voice: <img src=x> Buy this now.");
    expect(container.textContent).not.toContain("Same.");
    expect(container.querySelector("img")).toBeNull();
  });
  it("shows nothing when every line was voiced as written", () => {
    const { container } = render(<SpokenDifferently beats={[{ id: "b1", text: "Same." }]} />);
    expect(container.innerHTML).toBe("");
  });
});
