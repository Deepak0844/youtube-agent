import { lstat, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ToolMessage, type McpTool } from "@/server/engine/mcp/protocol";
import { ownServicePorts } from "@/server/core/local-services";
import { safeFetch } from "@/server/net/safe-fetch";

// SECURITY CONTROL: the only download a film can ask for. It goes to two Google Fonts hosts, with no redirects, only for
// families under the SIL Open Font License, takes only woff2 files within a size cap, and writes its own stylesheet from
// the few values it checks: nothing downloaded is passed on as text.

/** Google Fonts families under the SIL Open Font License 1.1. */
export const FONT_FAMILIES: readonly string[] = [
  "Albert Sans", "Architects Daughter", "Archivo", "Archivo Black", "Barlow", "Bebas Neue", "Caveat", "Crimson Pro", "DM Sans", "DM Serif Display", "Figtree", "Fraunces", "Fredoka",
  "IBM Plex Mono", "IBM Plex Sans", "Inter", "JetBrains Mono", "Jost", "Kalam", "Karla", "Lexend", "Libre Baskerville", "Lora", "Manrope", "Merriweather",
  "Montserrat", "Noto Sans", "Noto Sans Devanagari", "Noto Sans Kannada", "Noto Sans Malayalam", "Noto Sans Mono", "Noto Sans Tamil", "Noto Sans Telugu", "Noto Serif",
  "Nunito", "Onest", "Open Sans", "Oswald", "Outfit", "Overpass", "Patrick Hand", "Playfair Display", "Plus Jakarta Sans", "Poppins", "Public Sans", "Quicksand",
  "Red Hat Display", "Rubik", "Sora", "Source Sans 3", "Source Serif 4", "Space Grotesk", "Space Mono", "Syne", "Urbanist", "Work Sans",
];

const MAX_FILE = 5 * 1024 * 1024;
const MAX_TOTAL = 20 * 1024 * 1024;
const MAX_FILES = 60;
const WEIGHTS = new Set([100, 200, 300, 400, 500, 600, 700, 800, 900]);
// Google Fonts answers with woff2 only to a current browser. A generic one: nothing about this computer or its owner.
const BROWSER = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const FONT_URL = /^https:\/\/fonts\.gstatic\.com\/[A-Za-z0-9/_.=?&-]{1,600}$/;
const RANGE = /^[Uu0-9A-Fa-f+?, -]{1,2000}$/;

type Fetcher = typeof safeFetch;

async function get(fetcher: Fetcher, url: string, max: number): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetcher(url, { headers: { "user-agent": BROWSER } }, { mode: "indirect", maxRedirects: 0, timeoutMs: 20_000, ownServices: [...ownServicePorts()].map((port) => ({ host: "127.0.0.1", port })) });
  } catch {
    throw new ToolMessage("The font could not be downloaded.");
  }
  if (!res.ok || !res.body) throw new ToolMessage("The font could not be downloaded (check the family and weights).");
  const parts: Uint8Array[] = [];
  let n = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    n += chunk.length;
    if (n > max) throw new ToolMessage("That font file is too big.");
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

export function fontTool(d: { filmDir: string; fetch?: Fetcher }): McpTool {
  const fetcher = d.fetch ?? safeFetch;
  return {
    name: "fetch_font",
    description: `Download an open-licence Google font into the film (fonts/). family: one of ${FONT_FAMILIES.join(", ")}. weights: up to 6 of 100..900. text: optional, only these characters (for Tamil, Chinese and other large scripts).`,
    inputSchema: { type: "object", properties: { family: { type: "string" }, weights: { type: "array", items: { type: "integer" }, minItems: 1, maxItems: 6 }, text: { type: "string", maxLength: 2000 } }, required: ["family", "weights"], additionalProperties: false },
    async run(args) {
      const a = (typeof args === "object" && args !== null ? args : {}) as { family?: unknown; weights?: unknown; text?: unknown };
      if (typeof a.family !== "string" || !FONT_FAMILIES.includes(a.family)) throw new ToolMessage(`family must be one of: ${FONT_FAMILIES.join(", ")}.`);
      const weights = a.weights;
      if (!Array.isArray(weights) || weights.length < 1 || weights.length > 6 || !weights.every((w) => WEIGHTS.has(w as number))) throw new ToolMessage("weights must be 1 to 6 of 100, 200 ... 900.");
      if (a.text !== undefined && (typeof a.text !== "string" || a.text.length === 0 || a.text.length > 2000)) throw new ToolMessage("text must be 1 to 2000 characters.");
      const dir = path.join(d.filmDir, "fonts");
      await mkdir(dir, { recursive: true }).catch(() => undefined);
      if (!(await lstat(dir)).isDirectory()) throw new ToolMessage("The film's fonts folder is not a plain folder.");

      const list = [...new Set(weights as number[])].sort((x, y) => x - y);
      const url = `https://fonts.googleapis.com/css2?family=${a.family.replace(/ /g, "+")}:wght@${list.join(";")}&display=block${typeof a.text === "string" ? `&text=${encodeURIComponent(a.text)}` : ""}`;
      const css = (await get(fetcher, url, 512 * 1024)).toString("utf8");
      const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => {
        const body = m[1]!;
        return { weight: Number(/font-weight:\s*(\d{3})\s*;/.exec(body)?.[1]), url: /src:\s*url\(([^)]+)\)/.exec(body)?.[1] ?? "", range: /unicode-range:\s*([^;]+);?/.exec(body)?.[1]?.trim() };
      });
      if (faces.length === 0 || faces.length > MAX_FILES || !faces.every((f) => WEIGHTS.has(f.weight) && FONT_URL.test(f.url) && (f.range === undefined || RANGE.test(f.range)))) {
        throw new ToolMessage("The font service did not answer with a usable font.");
      }
      const name = a.family.replace(/ /g, "");
      const files: Array<{ file: string; body: Buffer; weight: number; range?: string }> = [];
      let total = 0;
      for (const [i, f] of faces.entries()) {
        const body = await get(fetcher, f.url, MAX_FILE);
        if (body.subarray(0, 4).toString("latin1") !== "wOF2") throw new ToolMessage("What came back is not a font file.");
        total += body.length;
        if (total > MAX_TOTAL) throw new ToolMessage("These fonts together are too big: ask for fewer weights, or give text.");
        files.push({ file: `${name}-${f.weight}-${i}.woff2`, body, weight: f.weight, range: f.range });
      }
      // Everything is checked and in memory: only now is anything written.
      for (const f of files) {
        await rm(path.join(dir, f.file), { force: true });
        await writeFile(path.join(dir, f.file), f.body, { flag: "wx" });
      }
      const sheet = files.map((f) => `@font-face{font-family:'${a.family}';font-style:normal;font-weight:${f.weight};font-display:block;src:url('${f.file}') format('woff2');${f.range ? `unicode-range:${f.range};` : ""}}`).join("\n");
      const credit = `Font: ${a.family}, Google Fonts, SIL Open Font License 1.1 (fonts/).`;
      for (const [file, body] of [[`${name}.css`, `${sheet}\n`], [`CREDITS-${name}.txt`, `${credit}\n`]] as const) {
        await rm(path.join(dir, file), { force: true });
        await writeFile(path.join(dir, file), body, { flag: "wx" });
      }
      return [{ type: "text", text: `Saved ${a.family} ${list.join(", ")}. In index.html add <link rel="stylesheet" href="fonts/${name}.css">, load it with document.fonts.load before window.READY, and put this line in CREDITS: ${credit}` }];
    },
  };
}
