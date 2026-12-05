// The film page's one script, written by the app: loads ../../film.js, builds it, and sets what the drawing tools read
// (window.DUR, EV, render, READY). A film cannot write over those, and its Math.random is the same every time.
import { Kit } from "./kit.js";
import { checkFilm, filmEvents, locked } from "./maths.js";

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
const kit = new Kit(film.TEXTS);
kit.clean = new URLSearchParams(location.search).get("clean") === "1"; // set by the app for the Reel cover's pictures: no captions or labels
await kit.ready();
seed();
await module.build(kit);
kit.checkAllPlaced();

page.DUR = film.DUR;
page.EV = filmEvents(film);
page.render = (t) => {
  seed();
  if (module.update(t, kit)?.then) throw new Error("update(t, kit) must not be async: load and make everything in build(kit).");
  kit.draw(t);
};
page.render(0);
page.READY = true;
