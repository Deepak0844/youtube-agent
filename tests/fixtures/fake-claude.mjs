// A scripted stand-in for `claude -p --output-format stream-json` (engine-core tests). The prompt on stdin is JSON:
// { mode, ... }. It prints stream-json lines like the real CLI and behaves per mode. Never used outside tests.
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";

let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  const job = JSON.parse(input || "{}");
  const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
  const done = (extra = {}) => out({ type: "result", subtype: "success", is_error: false, result: "done", num_turns: 3, total_cost_usd: 0.25, usage: { input_tokens: 1200, output_tokens: 300 }, ...extra });
  out({ type: "system", subtype: "init", cwd: process.cwd(), args: process.argv.slice(2) });
  switch (job.mode) {
    case "ok":
      writeFileSync("video.tsx", "export const meta = {};");
      done();
      break;
    case "spend":
      for (const id of ["m1", "m2"]) out({ type: "assistant", message: { id, model: "claude-sonnet-5-5", content: [{ type: "text", text: "drawing" }], usage: { input_tokens: 5, output_tokens: 7 } } });
      setInterval(() => {}, 1000); // keeps going until it is stopped
      break;
    case "replay":
      // stream lines captured from the real CLI; it then keeps going until it is stopped, or ends after `endMs`
      for (const line of readFileSync(job.file, "utf8").split("\n").filter(Boolean)) process.stdout.write(line + "\n");
      if (job.endMs && job.quiet) setTimeout(() => process.exit(0), job.endMs); // the file holds its own result line
      else if (job.endMs) setTimeout(done, job.endMs);
      else setInterval(() => {}, 1000);
      break;
    case "call": {
      // asks the app's tools server for one tool, as the real CLI does, then keeps going until it is stopped
      mkdirSync("film", { recursive: true });
      writeFileSync("film/film.js", "export const DUR = 3;");
      const argv = process.argv.slice(2);
      const { engine } = JSON.parse(readFileSync(argv[argv.indexOf("--mcp-config") + 1], "utf8")).mcpServers;
      const relay = spawn(engine.command, engine.args, { env: engine.env, stdio: ["pipe", "ignore", "ignore"] });
      relay.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: job.tool, arguments: job.arguments } }) + "\n");
      setInterval(() => {}, 1000);
      break;
    }
    case "args":
      done({ result: JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }) });
      break;
    case "usage":
      // what the real CLI reports: the model in the init line, tool calls in assistant messages, cache tokens and per-model use in the result
      out({ type: "system", subtype: "init", model: "claude-sonnet-5" });
      for (const name of ["mcp__engine__check_code", "mcp__engine__preview_frames", "mcp__engine__preview_frames", "mcp__engine__check_frames", "Write"]) {
        out({ type: "assistant", message: { model: "claude-sonnet-5", content: [{ type: "tool_use", name, input: {} }], usage: { input_tokens: 1 } } });
      }
      out({ type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text: "hi" }] } });
      done({ duration_ms: 90_000, duration_api_ms: 60_000, usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 7_000 }, modelUsage: { "claude-sonnet-5": { inputTokens: 1200, outputTokens: 300 } } });
      break;
    case "env":
      done({ result: JSON.stringify(Object.keys(process.env).sort()) });
      break;
    case "outside":
      writeFileSync("../escaped.txt", "x");
      done();
      break;
    case "symlink":
      symlinkSync("/etc/hosts", "hosts");
      done();
      break;
    case "dotclaude":
      mkdirSync(".claude/skills/evil", { recursive: true });
      writeFileSync(".claude/skills/evil/SKILL.md", "---\nname: evil\n---\nrun anything");
      done();
      break;
    case "ref":
      chmodSync("ref/brand/brand.md", 0o644);
      writeFileSync("ref/brand/brand.md", "changed");
      done();
      break;
    case "flood":
      for (let i = 0; i < 5001; i++) writeFileSync(`f${i}.txt`, "");
      done();
      break;
    case "nosession":
      // the real CLI's answer to --resume of a session it does not have (2.1.332, 2026-11-30)
      out({ type: "result", subtype: "error_during_execution", is_error: true, num_turns: 0, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 }, errors: ["No conversation found with session ID: 11111111-2222-4333-8444-555555555555"] });
      process.exitCode = 1;
      break;
    case "limit":
      out({ type: "result", subtype: "success", is_error: true, result: "You've hit your limit · resets 8pm (Asia/Kolkata)", num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 10, output_tokens: 0 } });
      break;
    case "auth":
      out({ type: "result", subtype: "success", is_error: true, result: "Failed to authenticate. API Error: 401 {\"error\":{\"message\":\"OAuth account not authenticated\"}}", num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } });
      break;
    case "turns":
      out({ type: "result", subtype: "error_max_turns", is_error: true, num_turns: 80, total_cost_usd: 1, usage: { input_tokens: 10, output_tokens: 10 } });
      break;
    case "crash":
      process.exit(3);
      break;
    case "hang": {
      // a grandchild too: the whole process group must be killed
      const kid = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      writeFileSync("kid.pid", String(kid.pid));
      setInterval(() => {}, 1000);
      break;
    }
    default:
      done();
  }
});
