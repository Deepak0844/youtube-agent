#!/usr/bin/env node
// ./lemo-voice lines.json out_dir — the same job as lemo's core/tts/tts.py, but the app voices the lines (VoiceStudio or ElevenLabs).
// Writes out_dir/<id>.wav and out_dir/dur.json. Copied into each film folder; plain CommonJS so it runs without an extension.
/* eslint-disable @typescript-eslint/no-require-imports -- runs without an extension inside a film folder, where only require works */
const fs = require("node:fs");
const path = require("node:path");

async function main() {
  const [linesFile, out] = process.argv.slice(2);
  if (!linesFile || !out) throw new Error("usage: ./lemo-voice lines.json out_dir");
  const info = JSON.parse(fs.readFileSync(path.join(__dirname, ".lemo-session.json"), "utf8"));
  const lines = JSON.parse(fs.readFileSync(linesFile, "utf8")).map((l) => ({ id: String(l.id), text: String(l.text), ...(l.say ? { say: String(l.say) } : {}) }));
  const headers = { authorization: `Bearer ${info.voiceToken}`, "content-type": "application/json" };
  const json = async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || body.error || `the app answered ${res.status}`);
    return body;
  };
  const folder = path.relative(__dirname, path.resolve(out));
  const { run } = await json(await fetch(info.voiceUrl, { method: "POST", headers, body: JSON.stringify({ lines, out: folder }) }));
  const every = Number(process.env.LEMO_VOICE_POLL_MS || 3000);
  const giveUp = Date.now() + 15 * 60_000;
  for (;;) {
    const state = await json(await fetch(`${info.voiceUrl}?run=${encodeURIComponent(run)}`, { headers }));
    if (state.status === "done") return (state.lines || []).forEach((l) => console.log(`${l.id} ${l.seconds}${l.warning ? `  CHECK: ${l.warning}` : ""}`));
    if (state.status === "failed") throw new Error(state.message || "the voice step failed");
    if (Date.now() > giveUp) throw new Error("the app did not finish the voice in 15 minutes");
    await new Promise((r) => setTimeout(r, every));
  }
}

main().catch((e) => {
  console.error(`lemo-voice: ${e.message}`);
  process.exit(1);
});
