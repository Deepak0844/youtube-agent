// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LemoSessionView } from "@/server/db/lemo-session";
import { LemoSession } from "@/app/(app)/videos/[id]/lemo-session";

vi.mock("@/app/(app)/videos/[id]/lemo-actions", () => ({ lemoSessionAction: async () => ({}) }));
vi.mock("@/app/(app)/videos/[id]/lemo-terminal", () => ({ LemoTerminal: () => null }));
afterEach(cleanup);

const view = (state: object): LemoSessionView => ({ state: { sessionId: "s", costUsd: null, ...state } as LemoSessionView["state"], spentInr: null, capInr: 500, stills: [], youBuild: null, hasFinal: false, busyWith: null });
const show = (state: object) => render(<LemoSession videoId="v1" initial={view(state)} />);

describe("a lemo session whose cost cannot be worked out", () => {
  it("says it was stopped, names the model, and offers no Resume", () => {
    const { container } = show({ status: "unpriced", unknownModel: "claude-new-9" });
    expect(screen.getByTestId("lemo-status").textContent).toBe("Stopped: cost unknown");
    expect(container.textContent).toContain("The app has no price for claude-new-9, so the ₹500 limit cannot be checked. This film cannot be resumed until that price is added.");
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  });
  it("says the same for a stopped film an older helper left behind", () => {
    const { container } = show({ status: "stopped", unknownModel: "claude-new-9" });
    expect(container.textContent).toContain("The app has no price for claude-new-9");
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  });
});
