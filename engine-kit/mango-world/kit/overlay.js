// Captions and labels over the canvas: HTML cards and SVG pointer lines in a 1080x1920 layout, scaled to the window.
// Their sizes, colours and faces are those of the Blender look (helper/blender/captions.ts and kit/overlay.py).
// SECURITY: the words are the AI's; they are only ever set as textContent.
import { cardTall, wordPx } from "./maths.js";

const SIZE = { caption: 68, label: 52, word: 84 };
const SVG = "http://www.w3.org/2000/svg";
const EDGE = "rgb(10,15,23)"; // behind a white pointer, so that it shows on a bright sky

/** Tamil where the computer has none of the first faces (Windows, Linux). */
export async function loadFonts() {
  const face = new FontFace("KitTamil", `url(${new URL("fonts/NotoSansTamil-Variable.ttf", import.meta.url).href})`, { weight: "100 900" });
  document.fonts.add(await face.load());
}

export class Overlay {
  constructor() {
    this.root = document.createElement("div");
    this.root.style.cssText = `position:fixed;left:0;top:0;width:1080px;height:1920px;overflow:hidden;pointer-events:none;transform-origin:0 0;transform:scale(${innerWidth / 1080})`;
    this.lines = document.createElementNS(SVG, "svg");
    this.lines.setAttribute("viewBox", "0 0 1080 1920");
    this.lines.setAttribute("width", "1080");
    this.lines.setAttribute("height", "1920");
    this.lines.style.cssText = "position:absolute;left:0;top:0";
    this.root.append(this.lines);
    document.body.append(this.root);
  }

  /** A hidden card, measured: {el, w, h}. style: "caption", "label" or "word". */
  card(id, text, style, room = 960) {
    const el = document.createElement("div");
    el.textContent = text;
    this.root.append(el);
    const dress = (px) => {
      const wrap = style === "word" ? "white-space:nowrap;z-index:1" : `max-width:${room}px;white-space:pre-line;overflow-wrap:anywhere`;
      el.style.cssText = `position:absolute;left:0;top:0;width:max-content;box-sizing:border-box;${wrap};text-align:center;font:700 ${px}px/1.38 'Tamil Sangam MN','Arial Rounded MT Bold','KitTamil',sans-serif;color:#fff;background:#0B0F16;border-radius:${px * 0.45}px;padding:${px * 0.32}px ${px * 0.55}px`;
      return el.offsetWidth;
    };
    dress(style === "word" ? wordPx(dress) : SIZE[style] ?? SIZE.label);
    const size = { el, w: el.offsetWidth, h: el.offsetHeight };
    cardTall(id, size.h);
    el.style.display = "none";
    return size;
  }

  /** Shows these and nothing else: [{card: {el, w, h}, x, y, end: [x, y] or null}], the first undermost. */
  show(shown) {
    for (const el of this.root.children) if (el !== this.lines) el.style.display = "none";
    this.lines.replaceChildren();
    const to = (x, y) => [((x + 1) / 2) * 1080, ((1 - y) / 2) * 1920];
    for (const { card, x, y, end } of shown) {
      const [cx, cy] = to(x, y);
      card.el.style.left = `${Math.round(cx - card.w / 2)}px`;
      card.el.style.top = `${Math.round(cy - card.h / 2)}px`;
      card.el.style.display = "block";
      if (end) this.pointer(to(x, y + (end[1] > y ? 1 : -1) * (card.h / 1920)), to(...end));
    }
  }

  /** A line from a to b with a dot at b. */
  pointer([x1, y1], [x2, y2]) {
    for (const [colour, opacity, line, dot] of [[EDGE, 0.55, 4.6, 11], ["#FFFFFF", 1, 2.6, 8]]) {
      const g = document.createElementNS(SVG, "g");
      g.setAttribute("opacity", opacity);
      const stroke = document.createElementNS(SVG, "line");
      for (const [k, v] of Object.entries({ x1, y1, x2, y2, stroke: colour, "stroke-width": line * 2, "stroke-linecap": "round" })) stroke.setAttribute(k, v);
      const end = document.createElementNS(SVG, "circle");
      for (const [k, v] of Object.entries({ cx: x2, cy: y2, r: dot, fill: colour })) end.setAttribute(k, v);
      g.append(stroke, end);
      this.lines.append(g);
    }
  }
}
