// The film's captions, made by the app and written over before every drawing job.
// English: one spoken word at a time, white, in a black box in the upper half.
// Tamil: the spoken line at the top. Part names are the page's window.TEXTS, not these captions.
// In your page: import { drawCaption } from "./app/captions.js"; and call drawCaption(t) in window.render(t).
const clean = new URLSearchParams(location.search).has("clean");
const words = await fetch("./words.json").then((r) => (r.ok ? r.json() : []), () => []);
const cues = await fetch("./cues.json").then((r) => (r.ok ? r.json() : []), () => []);
await document.fonts.ready;

const tamil = Array.isArray(cues) && cues.some((c) => /[\u0B80-\u0BFF]/.test(c.text || ""));
const box = document.createElement("div");
box.style.cssText = tamil
  ? "position:fixed;left:6%;right:6%;top:8%;text-align:center;pointer-events:none;z-index:10;" +
    "font:700 5.2vmin/1.25 system-ui,'Noto Sans Tamil',sans-serif;color:#fff;background:rgba(0,0,0,.72);border-radius:1.2vmin;padding:.45em .7em;"
  : "position:fixed;left:0;right:0;top:18%;text-align:center;pointer-events:none;z-index:10;font:900 11vmin/1.05 system-ui,sans-serif;color:#fff;";
const chip = document.createElement("span");
if (!tamil) chip.style.cssText = "display:inline-block;background:#111;color:#fff;border-radius:1.6vmin;padding:.08em .28em;";
box.append(chip);
document.body.append(box);
if (typeof window.TEXTS !== "function") window.TEXTS = () => [];
window.APP_CAPTIONS = true; // tells readcheck the captions are the app's, so a page with no labels of its own passes

export function drawCaption(page) {
  // A film made again in another language: the app runs the page in its old time and gives the new voice's time here.
  const t = typeof window.APP_VOICE_T === "number" ? window.APP_VOICE_T : page;
  if (clean) { chip.textContent = ""; chip.style.display = "none"; return; }
  const hit = tamil
    ? cues.find((c) => t >= c.t0 && t < c.t1)
    : words.find((w) => t >= w.t0 && t < w.t1);
  chip.textContent = hit ? hit.text : "";
  chip.style.display = hit ? "" : "none"; // an empty box would show as a dark dash
}
