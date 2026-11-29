import { describe, expect, it } from "vitest";
import { activityOf } from "../../helper/activity.mjs";

const T = Date.parse("2026-11-28T10:00:00Z");
const at = (s: number) => new Date(T + s * 1000).toISOString();
const say = (s: number, stop: string, ...content: object[]) => JSON.stringify({ type: "assistant", timestamp: at(s), message: { id: `m${s}`, stop_reason: stop, content } });
const result = (s: number, content: unknown) => JSON.stringify({ type: "user", timestamp: at(s), message: { content } });
const use = (name: string, input: object, id = "t1") => ({ type: "tool_use", id, name, input });
const text = (t: string) => ({ type: "text", text: t });
const noise = JSON.stringify({ type: "system", timestamp: at(99) });
const now = T + 200_000;

describe("what a lemo session is doing", () => {
  it("is starting before anything was said", () => {
    expect(activityOf([], now, T)).toMatchObject({ state: "starting", step: "", lastText: "", quietS: 200 });
  });
  it("is working while a tool runs, and says which step", () => {
    const a = activityOf([say(10, "tool_use", use("Bash", { description: "Render review stills" }))], now, T);
    expect(a).toMatchObject({ state: "working", step: "Render review stills", quietS: 190 });
    expect(activityOf([say(10, "tool_use", use("Write", { file_path: "/a/b/film.js" })), result(20, [{ type: "tool_result", tool_use_id: "t1" }])], now, T)).toMatchObject({ state: "working", step: "Write film.js" });
  });
  it("is waiting when lemo ended its turn, with its last words", () => {
    const a = activityOf([say(10, "tool_use", use("Bash", { description: "x" })), result(20, [{ type: "tool_result" }]), say(80, "end_turn", text("Which story do you want?")), noise, "{half"], now, T);
    expect(a).toMatchObject({ state: "waiting", lastText: "Which story do you want?", lastId: "m80", quietS: 120 });
  });
  it("is still working when lemo ended its turn but a background job is running", () => {
    const lines = [say(10, "tool_use", use("Bash", { description: "Render the film", run_in_background: true }, "bg1")), result(11, [{ type: "tool_result", tool_use_id: "bg1" }]), say(12, "end_turn", text("Rendering; I will continue when it ends."))];
    expect(activityOf(lines, now, T).state).toBe("working");
    expect(activityOf([...lines, result(60, "<task-notification><tool-use-id>bg1</tool-use-id></task-notification>"), say(70, "end_turn", text("Done."))], now, T).state).toBe("waiting");
  });
  it("counts a background job as ended when its notice arrived while lemo was busy", () => {
    // Claude Code saves that notice as an attachment, not as a user message.
    const queued = JSON.stringify({ type: "attachment", timestamp: at(12), attachment: { type: "queued_command", commandMode: "task-notification", prompt: "<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>bg1</tool-use-id>\n</task-notification>" } });
    const lines = [say(10, "tool_use", use("Bash", { description: "Voice", run_in_background: true }, "bg1")), result(11, [{ type: "tool_result", tool_use_id: "bg1" }]), queued, say(13, "end_turn", text("The film is finished."))];
    expect(activityOf(lines, now, T).state).toBe("waiting");
  });

  it("does not take a message the owner queued as the end of a job", () => {
    const typed = JSON.stringify({ type: "attachment", timestamp: at(12), attachment: { type: "queued_command", commandMode: "prompt", prompt: "<tool-use-id>bg1</tool-use-id>" } });
    const lines = [say(10, "tool_use", use("Bash", { description: "Voice", run_in_background: true }, "bg1")), typed, say(13, "end_turn", text("Still waiting."))];
    expect(activityOf(lines, now, T).state).toBe("working");
  });

  it("says a choice list is open, which only the terminal can answer", () => {
    expect(activityOf([say(10, "tool_use", use("AskUserQuestion", {}))], now, T).state).toBe("choosing");
  });
});
