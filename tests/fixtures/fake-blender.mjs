// A stand-in for Blender in the helper's tests: does what the file named by FAKE_PLAN says.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const [box, mode, ...rest] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(process.env.FAKE_PLAN, "utf8"));
const out = path.join(box, "out");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAF0lEQVR4nGP8x0AaYCFR/aiGUQ1DSAMAaw8BPJLkRBUAAAAASUVORK5CYII=", "base64"); // a real 16x16 picture
const png = (rel, body = PNG) => { mkdirSync(path.dirname(path.join(out, rel)), { recursive: true }); writeFileSync(path.join(out, rel), body); };
if (plan.log) appendFileSync(plan.log, `${JSON.stringify({ box, mode, rest, pid: process.pid, kit: readFileSync(path.join(box, "run.py"), "utf8"), env: Object.keys(process.env) })}\n`);
mkdirSync(out, { recursive: true });
if (mode === "meta") writeFileSync(path.join(out, "meta.json"), JSON.stringify(plan.meta));
if (mode === "stills") for (const t of rest) png(`stills/t_${t}.png`);
if (mode === "frames") {
  const [from, to] = rest.map(Number);
  const skip = existsSync(path.join(out, "skip.json")) ? JSON.parse(readFileSync(path.join(out, "skip.json"), "utf8")) : [];
  for (let n = from; n <= to; n++) {
    if (skip.includes(n)) continue;
    if (plan.hangAt === n) { console.log("hanging"); setInterval(() => {}, 1000); await new Promise(() => {}); }
    png(`frames/f_${String(n).padStart(4, "0")}.png`);
    console.log(`@@ frame ${n} 0.1s`);
  }
}
if (mode === "object") {
  const o = plan.object ?? {};
  console.log(`object ${rest[0]}`);
  const glb = path.join(out, "object.glb");
  if (o.link) symlinkSync(o.link, glb);
  else if (o.folder) mkdirSync(glb);
  else if (o.glb !== undefined) writeFileSync(glb, Buffer.from(o.glb, "base64"));
  if (o.info !== undefined) writeFileSync(path.join(out, "object.json"), typeof o.info === "string" ? o.info : JSON.stringify(o.info));
  if (!o.noPicture) png("object.png");
}
if (plan.evil) {
  png("frames/f_9999.png");
  png("frames/evil.sh", Buffer.from("#!/bin/sh"));
  rmSync(path.join(out, "frames", "f_0002.png"), { force: true });
  symlinkSync("/etc/hosts", path.join(out, "frames", "f_0002.png"));
  png("frames/f_0003.png", Buffer.concat([PNG, Buffer.alloc(13 * 1024 * 1024)]));
  png("frames/f_0004.png", Buffer.from("not a picture"));
}
// A film that swaps a folder of the box for a shortcut to a folder outside it.
if (plan.shortcut) {
  const at = plan.shortcut.at === "out" ? out : path.join(out, plan.shortcut.at);
  rmSync(at, { recursive: true, force: true });
  symlinkSync(plan.shortcut.to, at);
}
if (plan.fill) { writeFileSync(path.join(box, "big.bin"), Buffer.alloc(plan.fill)); setInterval(() => {}, 1000); await new Promise(() => {}); }
if (plan.hang) { setInterval(() => {}, 1000); await new Promise(() => {}); }
if (plan.exit) process.exit(plan.exit);
