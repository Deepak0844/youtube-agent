// A scripted stand-in for `opencode run --format json`. The prompt (stdin) is a JSON job:
// {"fixture": name} replays tests/fixtures/opencode/<name>.jsonl; "write" writes a file; "hang" never ends.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  const job = JSON.parse(input);
  writeFileSync("seen.json", JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd(), prompt: input }));
  if (job.write) writeFileSync(job.write, "x");
  if (job.hang) return setInterval(() => {}, 1000);
  const text = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "opencode", `${job.fixture}.jsonl`), "utf8");
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
  process.exitCode = text.includes('"type":"error"') ? 1 : 0;
});
