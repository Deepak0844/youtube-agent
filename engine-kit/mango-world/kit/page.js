// The film page's one script, written by the app: loads ../../film.js, builds it, and sets what the drawing tools read
// (window.DUR, EV, render, READY). A film cannot write over those, and its Math.random is the same every time.
import { Kit } from "./kit.js";
import { applyLabels, checkFilm, checkWarp, filmEvents, locked, warpMap } from "./maths.js";

const page = {};
locked(window, { DUR: () => page.DUR, EV: () => page.EV, render: () => page.render, READY: () => page.READY });

/** Chance starts again, so a frame does not depend on the frames drawn before it. */
function seed() {
  let n = 1;
  Math.random = () => (n = (n * 48271) % 2147483647) / 2147483647;
}

seed();
const module = await import(new URL("../../film.js", import.meta.url).href);
const film = checkFilm(module);
// A film made again in another language: the app writes warp.json (its time moves to the new voice) and labels.json (its
// labels in the new language). Without them nothing changes.
const made = async (name) => {
  const res = await fetch(new URL(`../../${name}`, import.meta.url));
  return res.ok ? res.json() : null;
};
const wanted = await made("warp.json");
const warp = warpMap(wanted ? checkWarp(wanted) : []);
film.TEXTS = applyLabels(film.TEXTS, await made("labels.json").catch(() => null));
const kit = new Kit(film.TEXTS);
kit.clean = new URLSearchParams(location.search).get("clean") === "1"; // set by the app for the Reel cover's pictures: no captions or labels
await kit.ready();
seed();
await module.build(kit);
kit.checkAllPlaced();

page.DUR = warp.toNew(film.DUR);
page.EV = filmEvents(film).map((e) => ({ ...e, t: warp.toNew(e.t), ...(e.t1 === undefined ? {} : { t1: warp.toNew(e.t1) }) }));
// update(t, kit) and the labels live in the film's own time; the spoken words are in the time of the voice.
page.render = (T) => {
  const t = warp.toOld(T);
  seed();
  if (module.update(t, kit)?.then) throw new Error("update(t, kit) must not be async: load and make everything in build(kit).");
  kit.draw(t, T);
};
page.render(0);
page.READY = true;
