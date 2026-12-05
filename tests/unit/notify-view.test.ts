import { describe, expect, it } from "vitest";
import { bellItem, browserPopups } from "@/server/core/notify-view";

const row = (o: Partial<Parameters<typeof bellItem>[0]> = {}) => ({ id: "1", at: new Date("2026-11-06T08:19:00Z"), event: "video_failed", videoId: "v1", title: "Video failed", text: "draft", readAt: null, ...o });

describe("bellItem", () => {
  it("a failure is a problem, names the step in words and links to its video", () => {
    expect(bellItem(row())).toEqual({ group: "problems", title: "Video failed", detail: "Step: Draft", href: "/videos/v1", unread: true });
  });
  it("an internal step id becomes its label", () => {
    expect(bellItem(row({ text: "reply_drafts" })).detail).toBe("Step: Reply drafts");
  });
  it("free text stays as it is", () => {
    expect(bellItem(row({ event: "breaker_hit", text: 'Stage "draft" is paused.' })).detail).toBe('Stage "draft" is paused.');
  });
  it("needs-you events link to the queue item; read ones are not unread", () => {
    const b = bellItem(row({ event: "script_review", text: null, readAt: new Date() }));
    expect(b).toMatchObject({ group: "needs_you", detail: null, href: "/queue?item=v1", unread: false });
  });
  it("no video: no link; unknown event counts as a problem", () => {
    expect(bellItem(row({ event: "something_new", videoId: null }))).toMatchObject({ group: "problems", href: null });
  });
});

describe("browserPopups", () => {
  const settings = { master: true, quietHours: { enabled: false, start: "22:00", end: "07:00", tz: "Asia/Kolkata" }, events: {} };
  const row = (id: string, event: string, over: { readAt?: Date } = {}) => ({ id, at: new Date("2026-10-27T06:30:00Z"), event, videoId: "v1", title: "T", text: "", readAt: over.readAt ?? null });

  it("shows new unread rows, oldest first, with the screen to open", () => {
    expect(browserPopups([row("3", "video_failed"), row("2", "script_review"), row("1", "script_review")], settings, 1)).toEqual([
      { id: "2", title: "T", body: "", href: "/queue?item=v1" },
      { id: "3", title: "T", body: "", href: "/videos/v1" },
    ]);
  });
  it("skips read rows, switched-off events, the master switch and quiet hours", () => {
    expect(browserPopups([row("2", "script_review", { readAt: new Date() }), row("3", "uploaded_private")], settings, 0)).toEqual([]);
    expect(browserPopups([row("2", "script_review")], { ...settings, master: false }, 0)).toEqual([]);
    expect(browserPopups([row("2", "script_review")], { ...settings, quietHours: { ...settings.quietHours, enabled: true, start: "11:00", end: "13:00" } }, 0)).toEqual([]);
  });
});
