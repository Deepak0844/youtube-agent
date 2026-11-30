// A scripted stand-in for the AI of a Mango film (stage tests). argv[2] is a folder holding plan.json: one action per run,
// in order. { write: { "film/x": "..." }, then: "ok" | "limit" | "nosession" | "hang" }. Each run appends what it was given
// to log.jsonl: its arguments, its prompt and its input files. Never used outside tests.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const dir = process.argv[2];
let prompt = "";
process.stdin.on("data", (c) => (prompt += c));
process.stdin.on("end", () => {
  const log = path.join(dir, "log.jsonl");
  const n = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0;
  const action = JSON.parse(readFileSync(path.join(dir, "plan.json"), "utf8"))[n] ?? { then: "ok" };
  const inputs = existsSync("input") ? Object.fromEntries(readdirSync("input").map((f) => [f, readFileSync(path.join("input", f), "utf8")])) : {};
  const had = existsSync("film") ? readdirSync("film").sort() : [];
  appendFileSync(log, `${JSON.stringify({ args: process.argv.slice(3), prompt, inputs, had })}\n`);
  for (const [rel, text] of Object.entries(action.write ?? {})) {
    mkdirSync(path.dirname(rel), { recursive: true });
    writeFileSync(rel, text);
  }
  const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
  out({ type: "system", subtype: "init", model: "claude-sonnet-5-5" });
  const usage = { input_tokens: 1000, output_tokens: 1000 };
  if (action.then === "hang") setInterval(() => {}, 1000);
  else if (action.then === "spend") {
    // one very long reply (about $5), then it keeps going until the rupee stop ends it
    out({ type: "assistant", message: { id: "big", model: "claude-sonnet-5-5", content: [{ type: "text", text: "drawing" }], usage: { input_tokens: 10, output_tokens: 500000 } } });
    setInterval(() => {}, 1000);
  }
  else if (action.then === "limit") out({ type: "result", subtype: "success", is_error: true, result: "You've hit your limit · resets 8pm (Asia/Kolkata)", num_turns: 1, total_cost_usd: 0.01, usage });
  else if (action.then === "nosession") { out({ type: "result", subtype: "error_during_execution", is_error: true, num_turns: 0, total_cost_usd: 0, usage: {}, errors: ["No conversation found with session ID: x"] }); process.exitCode = 1; }
  else out({ type: "result", subtype: "success", is_error: false, result: "done", num_turns: 2, total_cost_usd: 0.25, usage });
});
