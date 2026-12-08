// The film's captions, made by the app: one word at a time from words.json, in time with the voice. Written over before every
// drawing job. In your page: import { drawCaption } from "./app/captions.js"; and call drawCaption(t) in window.render(t).
const clean = new URLSearchParams(location.search).has("clean");
const words = await fetch("./words.json").then((r) => (r.ok ? r.json() : []), () => []);
await document.fonts.ready;

const box = document.createElement("div");
box.style.cssText = "position:fixed;left:0;right:0;bottom:24%;text-align:center;pointer-events:none;z-index:10;" +
  "font:900 11vmin/1.2 system-ui,'Noto Sans Tamil',sans-serif;color:#fff;-webkit-text-stroke:1.4vmin #111;paint-order:stroke fill";
document.body.appendChild(box);

export function drawCaption(t) {
  const word = clean ? undefined : words.find((w) => t >= w.t0 && t < w.t1);
  box.textContent = word ? word.text : "";
}
