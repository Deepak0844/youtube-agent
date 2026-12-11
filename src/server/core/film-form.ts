import { z } from "zod";
import { isAnimiStyle } from "@/server/animi/jobs";
import { VOICE_NAME_MAX } from "@/server/core/voice-profiles";
import type { FilmBrief } from "@/server/mango/prompts";

// The New video form for a Mango film. Pure: no IO.

export const FILM_SIZES = [
  { id: "1080x1920", label: "Tall, 1080×1920 (a Short)" },
  { id: "1920x1080", label: "Wide, 1920×1080 (a long video)" },
  { id: "720x1280", label: "Tall, 720×1280 (a Short, 720p)" },
  { id: "1280x720", label: "Wide, 1280×720 (a long video, 720p)" },
] as const;
export type FilmSize = (typeof FILM_SIZES)[number]["id"];
export const frameOf = (size: FilmSize): { width: number; height: number } => {
  const [width, height] = size.split("x").map(Number) as [number, number];
  return { width, height };
};
export const is720 = (size: FilmSize): boolean => Math.min(...Object.values(frameOf(size))) === 720;
/** A wide film is a long video; a tall one is a Short. */
export const isWide = (size: FilmSize): boolean => frameOf(size).width > frameOf(size).height;
/** The lengths on offer. The studio's final Check stops at 180 s, so the longest ends well under it. */
export const FILM_LENGTHS = [
  { id: "30-60", label: "30 to 60 seconds", seconds: [30, 60] },
  { id: "60-90", label: "60 to 90 seconds", seconds: [60, 90] },
  /** A quick hook: explain or a two-turn ladder (kids stories start at 15 seconds). */
  { id: "12-18", label: "12 to 18 seconds (a quick hook)", seconds: [12, 18] },
  /** Kids stories only. */
  { id: "15-30", label: "15 to 30 seconds (kids story)", seconds: [15, 30] },
  /** Over 90 seconds: 2D looks only (see lengthsFor). */
  { id: "90-120", label: "90 to 120 seconds", seconds: [90, 120] },
  { id: "120-150", label: "120 to 150 seconds", seconds: [120, 150] },
] as const;
export const FILM_LANGUAGES = [{ id: "en", label: "English" }, { id: "ta", label: "Tamil" }] as const;
/** The film styles in the kit (engine-kit/mango/styles/<id>; the 3D files are engine-kit/blender and engine-kit/mango-world). A film saved without one is isometric. */
export const FILM_STYLES = [
  { id: "iso-infographic", label: "Isometric Infographic", note: "Line diagrams" },
  { id: "whiteboard", label: "Whiteboard", note: "Drawn live on a board" },
  { id: "blender-3d", label: "3D Cartoon World (Blender)", note: "People and places, tall only, slower to make" },
  { id: "cartoon-world", label: "3D Cartoon World (Mango)", note: "People and places, tall only, quicker than Blender" },
  { id: "anything-3d", label: "Anything in 3D", note: "The AI builds any scene itself and can use the internet; tall only" },
  { id: "scifi-toon", label: "Sci-Fi Sitcom Toon", note: "Cartoon comedy with a cast" },
  { id: "isometric-picture-book", label: "Isometric People Scene", note: "Isometric picture book of everyday rules and queues" },
  { id: "rubber-hose", label: "1930s Rubber Hose Cartoon", note: "Cartoon where everything swings" },
  { id: "crayon-book", label: "Crayon Picture Book", note: "Picture book and bedtime stories" },
  { id: "risograph", label: "Risograph Print", note: "Two-ink print look" },
  { id: "urban-sketch", label: "Urban Sketch (pen and wash)", note: "Sketch of cities and travel" },
  { id: "watercolor", label: "Watercolor Brush", note: "Painted nature and science" },
  { id: "sketchnote", label: "Sketchnote", note: "Visual notes drawn stroke by stroke" },
  { id: "stick-explainer", label: "Stick-figure Explainer", note: "Stick people on a system line" },
  { id: "flat-space-explainer", label: "Scale Zoom Explainer", note: "Flat shapes, changing scale" },
  { id: "cel-anime-80s", label: "80s Cel Anime", note: "Neon-city anime, hand-painted cels" },
  { id: "midcentury-toon", label: "50s Flat Cartoon", note: "Flat 1950s classroom-film cartoon" },
  { id: "crayon-world", label: "Crayon World 3D", note: "3D flight over a crayon-drawn world" },
  { id: "impasto", label: "Impasto Oil Painting", note: "Thick oil paint in motion" },
  { id: "colored-pencil", label: "Colored Pencil", note: "Pencil science illustration" },
  { id: "paper-lantern", label: "Paper-cut Light Box", note: "Layered paper cuts lit from behind" },
  { id: "paper-popup", label: "Paper Pop-up Book", note: "A pop-up book opening into paper worlds" },
  { id: "shadow-puppet", label: "Shadow Puppetry", note: "Leather puppets on a lit screen" },
  { id: "ink-wash", label: "Chinese Ink Wash", note: "Brush and ink on rice paper" },
  { id: "papercut-red", label: "Red Paper-cut", note: "Red folk paper-cut on a lit window" },
  { id: "brick-toy", label: "Brick Toy", note: "Everything built from toy bricks" },
  { id: "tilt-shift", label: "Tilt-Shift Miniature", note: "A real scene that looks like a tiny model" },
  { id: "pixel-rpg", label: "16-bit Pixel RPG", note: "Retro game screens and menus" },
  { id: "hd-2d", label: "2.5D Pixel Art", note: "Pixel sprites in a lit scene with depth" },
  { id: "chalkboard", label: "Chalkboard", note: "Chalk written and wiped on a board" },
  // Stop-motion looks: every puppet and set is a picture the image model draws, so each film costs real money (see pictureBudgetInr).
  { id: "clay", label: "Clay Stop-motion", note: "Oil-clay puppets, squash and stretch; the funniest of the lot. Paid pictures" },
  { id: "papercraft", label: "Papercraft Stop-motion", note: "Cut-paper puppets and sets. Paid pictures" },
  { id: "tin", label: "Tin Toy Stop-motion", note: "Wind-up tin toys (the sample is a drawing, not a frame). Paid pictures" },
  { id: "felt", label: "Felt Stop-motion", note: "Soft felt puppets and sets. Paid pictures" },
  { id: "cardboard", label: "Cardboard Stop-motion", note: "Cardboard-box puppets and sets. Paid pictures" },
  { id: "wood", label: "Wooden Puppet Stop-motion", note: "Jointed wooden puppets under an oil lamp. Paid pictures" },
  { id: "crochet", label: "Crochet Stop-motion", note: "Yarn dolls in a small hooked world. Paid pictures" },
  { id: "fabric", label: "Patchwork Fabric Stop-motion", note: "Rag dolls and countryside sewn from cloth. Paid pictures" },
] as const;
export type FilmStyle = (typeof FILM_STYLES)[number]["id"];
/** What the owner may set aside for the pictures of one stop-motion film, in rupees. The hard cap in dollars is in the film's wiring. */
export const PICTURE_BUDGET_INR = { min: 100, max: 1500, usual: 600 } as const;
/** The two 3D looks share one world: Blender draws one, the browser draws the other. */
export const isBlender = (style: string | undefined): boolean => style === "blender-3d";
export const isCartoonWorld = (style: string | undefined): boolean => style === "cartoon-world";
export const is3d = (style: string | undefined): boolean => isBlender(style) || isCartoonWorld(style);
/** Free-form 3D: the AI writes the whole page and has a sealed terminal. Not one of the two kit looks. */
export const isOpen3d = (style: string | undefined): boolean => style === "anything-3d";
/** The looks a film can also be made in the other language: the pictures are kept, only the words and voice change. */
export const versionOk = (style: string | undefined): boolean => isCartoonWorld(style) || isOpen3d(style);
/** Films over 90 seconds are for the looks drawn in the browser as flat pictures: not 3D, not paid stop-motion. */
export const longLook = (style: string | undefined): boolean => !is3d(style) && !isOpen3d(style) && !isAnimiStyle(style);
/** The lengths the form offers for a look and script type. The schema refuses the same ones. */
export const lengthsFor = (style: string, shape: ScriptShape) =>
  FILM_LENGTHS.filter((l) => (l.id === "15-30" ? shape === "story" : l.id === "12-18" ? shape !== "story" && shape !== "tale" : l.seconds[1] <= 90 || (shape !== "story" && (longLook(style) || isOpen3d(style)))));
/** Whether the film stops for the owner at test pictures: a Blender film always, a browser 3D film when asked. */
export const hasLookGate = (brief: { style?: string; checkPictures?: boolean } | undefined): boolean => isBlender(brief?.style) || ((isCartoonWorld(brief?.style) || isOpen3d(brief?.style)) && brief?.checkPictures === true);
/**
 * Which script types a style is built for: a hint in the form, never a block. Judged from each style's own guide (what it says it
 * is for) and unproven until a film is made in it. A style not listed suits no script type but the plain explainer.
 */
export const STYLE_SUITS: Partial<Record<FilmStyle, readonly Exclude<ScriptShape, "explain">[]>> = {
  "iso-infographic": ["ladder"], whiteboard: ["ladder"], "blender-3d": ["ladder"], "cartoon-world": ["ladder"], "anything-3d": ["ladder"], "isometric-picture-book": ["ladder"],
  sketchnote: ["ladder"], "stick-explainer": ["ladder"], "flat-space-explainer": ["ladder"],
  "crayon-book": ["story", "tale"], "rubber-hose": ["story", "tale"], "scifi-toon": ["story", "tale"],
  "shadow-puppet": ["tale"], "ink-wash": ["tale"], "papercut-red": ["tale"], "paper-lantern": ["tale"], "cel-anime-80s": ["tale"],
  clay: ["story"], felt: ["story"], crochet: ["story"], fabric: ["story"],
};
export type ScriptShape = "explain" | "ladder" | "story" | "tale" | "riddle";
/** An explainer or a riddle suits every style. */
export const suitsShape = (style: string, shape: ScriptShape): boolean => shape === "explain" || shape === "riddle" || (STYLE_SUITS[style as FilmStyle] ?? []).includes(shape);
/** The styles as the form lists them: for a ladder or a story the ones that suit it come first. */
export function stylesFor(shape: ScriptShape): Array<(typeof FILM_STYLES)[number] & { suits: boolean }> {
  const all = FILM_STYLES.map((s) => ({ ...s, suits: suitsShape(s.id, shape) }));
  return shape === "explain" || shape === "riddle" ? all : [...all.filter((s) => s.suits), ...all.filter((s) => !s.suits)];
}
/** A search box match: every word typed is found in the style's name or its short description, ignoring case. An empty search matches all. */
export const matchesLook = (s: { label: string; note: string }, q: string): boolean => {
  const hay = `${s.label} ${s.note}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};
/** Where a style's small sample frame is served from (public/film-styles/<id>.jpg, a 480 px copy of the style's own poster). */
export const stylePoster = (id: string): string => `/film-styles/${id}.jpg`;

/** The listed style, or undefined for a value that is not in the list: it names a folder, so nothing else is ever used. */
export const filmStyle = (id: string = FILM_STYLES[0].id) => FILM_STYLES.find((s) => s.id === id);

/** "N% slower": every narration line lasts N% longer. Applied by the app, so it works with any voice. Normal is saved as nothing. */
export const FILM_PACES = [10, 15, 20] as const;
export type SlowerPct = (typeof FILM_PACES)[number];

/** The moral a kids story is built around. `moral` is what the story prompt is told. */
export const STORY_THEMES = [
  { id: "kindness", label: "Kindness", moral: "kindness: a kind act comes back to you" },
  { id: "honesty", label: "Honesty", moral: "honesty: telling the truth, even when it is hard" },
  { id: "courage", label: "Courage", moral: "courage: doing the right thing while afraid" },
  { id: "habits", label: "Healthy habits", moral: "healthy habits: small daily habits keep you well (any health claim in the story must be sourced)" },
] as const;
export type StoryTheme = (typeof STORY_THEMES)[number]["id"];

/** The genres of the story script type. `rules` is what the story prompt is told. */
export const GENRES = [
  { id: "horror", label: "Horror", rules: "Open on a warning or something wrong. Dread builds through small signs, and a rule the viewer can wait for. End on one chilling image, nothing shown in gore. Dim warm light, deep shadows, a low drone, silence before each scare." },
  { id: "mystery", label: "Mystery / thriller", rules: "Open on the puzzle. Give one clue at a time, each changing what we think. End with a fair twist the clues allowed. Cool light, tight framing, a ticking pulse." },
  { id: "folk", label: "Folk tale / myth", rules: "Open on the old saying or the wonder. Tell it as a village elder would, in clear steps. End on why people still say it, as a saying and never as fact. Warm earthy light, local instruments." },
  { id: "comedy", label: "Comedy", rules: "Open mid-trouble. Each try makes it worse in a bigger way. End on a punchline the opening set up. Bright light, bouncy music, a beat of pause before each laugh." },
  { id: "drama", label: "Emotional drama", rules: "Open on a small act that raises a question. Let one relationship carry it, shown through what people do. End on a quiet turn that changes how the opening reads. Soft light, sparse gentle music." },
] as const;
export type GenreId = (typeof GENRES)[number]["id"];

/** The other language a film also asks for, and the channel it should go to (null: made, but not uploaded). */
export interface AlsoLang { lang: "en" | "ta"; channelId: string | null; /** Its VoiceStudio profile; absent = the default voice route. */ voice?: string }

export const TOPIC_MAX = 300;
export const NOTES_MAX = 4000;

export const filmRequestSchema = z.object({
  topic: z.string().trim().min(1, "Enter a topic.").max(TOPIC_MAX, `Keep the topic to ${TOPIC_MAX} characters or fewer.`),
  size: z.enum(FILM_SIZES.map((s) => s.id) as [FilmSize, ...FilmSize[]], "Pick a shape: tall or wide."),
  seconds: z.union([z.tuple([z.literal(12), z.literal(18)]), z.tuple([z.literal(15), z.literal(30)]), z.tuple([z.literal(30), z.literal(60)]), z.tuple([z.literal(60), z.literal(90)]), z.tuple([z.literal(90), z.literal(120)]), z.tuple([z.literal(120), z.literal(150)])], "Pick a length."),
  lang: z.enum(["en", "ta"], "Pick English or Tamil."),
  notes: z.string().trim().max(NOTES_MAX, `Keep the notes to ${NOTES_MAX} characters or fewer.`).optional(),
  channelId: z.string().max(200).nullable(),
  /** Made once each time the form is opened: one id starts at most one film. */
  requestId: z.uuid("Reload the page and try again."),
  style: z.enum(FILM_STYLES.map((s) => s.id) as [FilmStyle, ...FilmStyle[]], "Pick a style from the list.").optional(),
  /** "Show me test pictures first": read only for the browser cartoon world. */
  checkPictures: z.boolean().optional(),
  slowerPct: z.literal(FILM_PACES, "Pick a voice pace from the list.").optional(),
  shape: z.enum(["explain", "ladder", "story", "tale", "riddle"], "Pick a script shape from the list.").optional(),
  genre: z.enum(GENRES.map((g) => g.id) as [GenreId, ...GenreId[]], "Pick a genre from the list.").optional(),
  niche: z.enum(["objects", "tech", "science-history", "money"], "Pick a topic area from the list.").optional(),
  /** A VoiceStudio profile name chosen for this film; absent = the default voice route. */
  voice: z.string().trim().min(1).max(VOICE_NAME_MAX, "That voice name is too long.").optional(),
  theme: z.enum(STORY_THEMES.map((t) => t.id) as [StoryTheme, ...StoryTheme[]], "Pick a story theme from the list.").optional(),
  /** Stop-motion styles only: the most this film may spend on pictures. The owner's approval of that money is this number. */
  pictureBudgetInr: z.number().int("Give the picture budget in whole rupees.").min(PICTURE_BUDGET_INR.min, `The picture budget is at least ₹${PICTURE_BUDGET_INR.min}.`).max(PICTURE_BUDGET_INR.max, `The picture budget is at most ₹${PICTURE_BUDGET_INR.max}.`).optional(),
  /** One other language the same film is also made in, started when the owner approves this film. */
  also: z.array(z.object({ lang: z.enum(["en", "ta"], "Pick English or Tamil."), channelId: z.string().max(200).nullable(), voice: z.string().trim().min(1).max(VOICE_NAME_MAX, "That voice name is too long.").optional() })).max(1, "Only one extra language for now.").optional(),
  hook: z.object({ text: z.string().trim().min(1, "The hook cannot be empty.").max(200, "Keep the hook to 200 characters or fewer."), textEn: z.string().trim().min(1).max(200, "Keep the English hook to 200 characters or fewer.").optional(), formula: z.string().trim().min(1, "Pick a hook from the list.").max(60) }).optional(),
}).refine((f) => !(is3d(f.style) || isOpen3d(f.style)) || !isWide(f.size), "A 3D film is tall only.")
  .refine((f) => !isAnimiStyle(f.style) || f.pictureBudgetInr !== undefined, "A stop-motion film needs a picture budget: the most it may spend on pictures.")
  .refine((f) => isAnimiStyle(f.style) || f.pictureBudgetInr === undefined, "Only a stop-motion film has a picture budget.")
  .refine((f) => !isAnimiStyle(f.style) || f.lang === "en", "Stop-motion films are English only for now.")
  .refine((f) => (!f.hook && !f.niche) || f.shape === "ladder", "A topic area or a hook needs the ladder shape.")
  .refine((f) => !f.also?.length || versionOk(f.style), "An extra language is only available for 3D Cartoon World and Anything in 3D films yet.")
  .refine((f) => !f.also?.some((a) => a.lang === f.lang), "Pick the other language for the extra film.")
  .refine((f) => !f.theme || f.shape === "story", "A story theme needs the kids story shape.")
  .refine((f) => f.seconds[0] !== 15 || f.shape === "story", "A 15 to 30 second film must be a kids story.")
  .refine((f) => f.seconds[0] !== 12 || f.shape !== "story", "A 12 to 18 second film cannot be a kids story.")
  .refine((f) => f.seconds[1] <= 90 || longLook(f.style) || isOpen3d(f.style), "Films over 90 seconds are for 2D looks only.")
  .refine((f) => f.seconds[1] <= 90 || f.shape !== "story", "A kids story is at most 90 seconds.")
  .refine((f) => f.shape !== "tale" || f.genre !== undefined, "Pick a genre for the story.")
  .refine((f) => !f.genre || f.shape === "tale", "A genre needs the story script type.")
  .refine((f) => f.shape !== "tale" || longLook(f.style), "A story needs a 2D look.")
  .refine((f) => f.shape !== "tale" || f.seconds[0] >= 30, "A story is at least 30 seconds.");
export type FilmRequest = FilmBrief & { channelId: string | null; requestId: string; also?: AlsoLang[] };

export function parseFilmRequest(raw: unknown): { ok: true; value: FilmRequest } | { ok: false; message: string } {
  const r = filmRequestSchema.safeParse(raw);
  if (!r.success) return { ok: false, message: r.error.issues[0]?.message ?? "Check the form and try again." };
  const { notes, seconds, checkPictures, also, ...rest } = r.data;
  return { ok: true, value: { ...rest, seconds: [seconds[0], seconds[1]], ...(notes ? { notes } : {}), ...(checkPictures && (isCartoonWorld(rest.style) || isOpen3d(rest.style)) ? { checkPictures } : {}), ...(also?.length ? { also } : {}) } };
}

export function parseFilmForm(form: FormData): { ok: true; value: FilmRequest } | { ok: false; message: string } {
  const g = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string) : "");
  let also: unknown;
  if (g("also")) {
    try {
      also = JSON.parse(g("also"));
    } catch {
      return { ok: false, message: "The extra language did not arrive. Reload the page and try again." };
    }
  }
  return parseFilmRequest({ also, topic: g("topic"), size: g("size"), seconds: FILM_LENGTHS.find((l) => l.id === g("length"))?.seconds, lang: g("lang"), style: g("style") || undefined, checkPictures: g("checkPictures") ? true : undefined, slowerPct: g("pace") ? Number(g("pace")) : undefined, pictureBudgetInr: g("pictureBudgetInr") ? Number(g("pictureBudgetInr")) : undefined, notes: g("notes") || undefined, shape: g("shape") || undefined, niche: g("niche") || undefined, theme: g("theme") || undefined, genre: g("genre") || undefined, voice: g("voice") || undefined, hook: g("hookText").trim() ? { text: g("hookText"), ...(g("hookTextEn").trim() ? { textEn: g("hookTextEn") } : {}), formula: g("hookFormula") } : undefined, channelId: g("channel") || null, requestId: g("requestId") });
}
