// What a session is doing, read from its own transcript, so the app can show it without a terminal.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const stepOf = (b) => {
  if (b.input?.description) return String(b.input.description);
  const file = b.input?.file_path;
  return file ? `${b.name} ${String(file).split("/").pop()}` : b.name;
};

/**
 * state: "starting" (nothing said yet), "working", "waiting" (lemo ended its turn: it asked something or finished), "choosing" (a choice
 * list is open in the terminal). A turn that ends while a background job runs is still "working": the job's end wakes it.
 */
export function activityOf(lines, now, startedAt) {
  let state = "starting";
  let step = "";
  let lastText = "";
  let lastId = "";
  let at = startedAt;
  const background = new Set();
  const ended = (text) => {
    for (const m of text.matchAll(/<tool-use-id>([^<]+)<\/tool-use-id>/g)) background.delete(m[1]);
  };
  for (const line of lines) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    // A job that ends while lemo is busy is handed over as a queued notice, not as a user message.
    if (e.type === "attachment" && e.attachment?.type === "queued_command" && e.attachment.commandMode === "task-notification") ended(String(e.attachment.prompt ?? ""));
    if (e.type !== "assistant" && e.type !== "user") continue;
    const content = e.message?.content;
    at = Math.max(at, Date.parse(e.timestamp) || 0);
    if (e.type === "user") {
      const text = typeof content === "string" ? content : "";
      ended(text);
      state = "working";
      continue;
    }
    for (const b of Array.isArray(content) ? content : []) {
      if (b.type === "text" && b.text.trim()) {
        lastText = b.text.trim();
        lastId = e.message.id;
      }
      if (b.type !== "tool_use") continue;
      step = stepOf(b);
      if (b.input?.run_in_background) background.add(b.id);
      state = b.name === "AskUserQuestion" ? "choosing" : "working";
    }
    if (e.message?.stop_reason === "end_turn") {
      state = background.size > 0 ? "working" : "waiting";
      lastId = e.message.id;
    }
  }
  return { state, step: step.slice(0, 200), lastText: lastText.slice(0, 2000), lastId, quietS: Math.max(0, Math.round((now - at) / 1000)) };
}

export async function readActivity(projectsDir, sessionId, startedAt, now = Date.now()) {
  let text = "";
  for (const project of await readdir(projectsDir).catch(() => [])) {
    text = await readFile(path.join(projectsDir, project, `${sessionId}.jsonl`), "utf8").catch(() => "");
    if (text) break;
  }
  return activityOf(text.split("\n").filter(Boolean), now, startedAt);
}
