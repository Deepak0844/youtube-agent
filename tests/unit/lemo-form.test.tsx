// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/videos/new/lemo-actions", () => ({
  createLemoAction: async () => ({}),
  recommendStylesAction: async () => ({ picks: [{ slug: "blueprint", why: "Shows the inside." }] }),
}));
const { LemoForm } = await import("@/app/(app)/videos/new/lemo-form");

afterEach(cleanup);
const styles = [{ slug: "whiteboard", name: "Whiteboard Explainer", category: "Sketch & Board" }];
const value = (label: string) => (screen.getByLabelText(label) as HTMLSelectElement).value;

describe("Lemo tab form", () => {
  it("starts on Sonnet, medium, tall, English, VoiceStudio and lemo music, with the routed voice", () => {
    render(<LemoForm styles={styles} ideas={[]} blocked={null} routedVoice={{ provider: "voicestudio", voice: "Demo Voice" }} />);
    expect([value("Shape"), value("Language"), value("Voice from"), value("Music"), value("Model"), value("Effort"), value("Voice name"), value("Longest")]).toEqual(["tall", "en", "voicestudio", "lemo", "claude-sonnet-5-5", "medium", "Demo Voice", "90"]);
  });
  it("fills the topic from an idea and clears a voice that belongs to the other provider", async () => {
    const u = userEvent.setup();
    render(<LemoForm styles={styles} ideas={[{ id: "i1", topic: "Why the sky is blue", notes: "hook" }]} blocked={null} routedVoice={{ provider: "voicestudio", voice: "Demo Voice" }} />);
    await u.selectOptions(screen.getByLabelText("Start from an idea (optional)"), "i1");
    expect(value("Topic")).toBe("Why the sky is blue");
    await u.selectOptions(screen.getByLabelText("Voice from"), "elevenlabs");
    expect(value("Voice name")).toBe("");
  });
  it("recommends styles for the topic and selects the one clicked", async () => {
    const u = userEvent.setup();
    render(<LemoForm styles={[...styles, { slug: "blueprint", name: "Blueprint", category: "Line Diagrams" }]} ideas={[]} blocked={null} routedVoice={null} />);
    const button = screen.getByRole("button", { name: "Recommend style" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true); // no topic yet
    await u.type(screen.getByLabelText("Topic"), "How a microwave heats food");
    await u.selectOptions(screen.getByLabelText("Style"), "whiteboard");
    await u.click(button);
    await u.click(await screen.findByRole("button", { name: /Blueprint/ }));
    expect(value("Style")).toBe("blueprint");
  });
  it("says why and cannot be submitted when the helper is not there", () => {
    render(<LemoForm styles={[]} ideas={[]} blocked="The Mac helper is not running. Run helper/mac/setup.sh." routedVoice={null} />);
    expect(screen.getByRole("alert").textContent).toContain("helper/mac/setup.sh");
    expect((screen.getByRole("button", { name: "Create film" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
