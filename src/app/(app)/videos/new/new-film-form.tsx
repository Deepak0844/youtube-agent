"use client";

import { useActionState, startTransition, useRef, useState } from "react";
import { isAnimiStyle } from "@/server/animi/jobs";
import { type FilmSize, FILM_LANGUAGES, FILM_LENGTHS, FILM_PACES, FILM_SIZES, FILM_STYLES, GENRES, is3d, lengthsFor, longLook, PICTURE_BUDGET_INR, isBlender, isCartoonWorld, isOpen3d, matchesLook, NOTES_MAX, STORY_THEMES, stylePoster, stylesFor, suitsShape, TOPIC_MAX, type ScriptShape } from "@/server/core/film-form";
import { cn, control, fade, focusRing } from "@/ui/lib/cn";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import type { FilmPrefill } from "@/server/db/ideas";
import type { HookChoice } from "@/server/core/hook-suggest";
import type { StoryIdea } from "@/server/core/story-ideas";
import { autoVoice, voiceFits } from "@/server/core/voice-profiles";
import type { VoiceChoices } from "@/server/db/voice-profiles";
import { startFilmAction, suggestHooksAction, suggestStoryIdeasAction, type NewFilmState } from "./actions";

const MAX_ATTEMPTS = 10;
import type { Locked } from "@/server/db/series-context";
type Shape = ScriptShape;
const SHAPES: ReadonlyArray<{ id: Shape; title: string; line: string; best: string }> = [
  { id: "explain", title: "Explainer", line: "Explains how a thing works, in order.", best: "The default, as before." },
  { id: "ladder", title: "Ladder", line: "If you…, but…, so… One thing is built step by step until the real one appears.", best: "Best for how things work." },
  { id: "riddle", title: "Riddle", line: "A question, a moment to guess, then the answer.", best: "Ends by asking viewers for their guess." },
  { id: "tale", title: "Story", line: "A told story: horror, mystery, folk tale, comedy or drama.", best: "2D looks only." },
  { id: "story", title: "Kids story", line: "A short fable with one character and a moral.", best: "Pick a look with a character." },
];
const NICHES = [{ id: "objects", label: "How objects work" }, { id: "tech", label: "Tech and software" }, { id: "science-history", label: "Science and history" }, { id: "money", label: "Money and finance" }] as const;
const NEXT = ["The film researches the topic and writes a plan.", "It stops for you to approve the plan and the narration.", "It draws the film and records the voice.", "It checks the finished video and waits for your approval."];

const selectClass = cn("w-full rounded-control border border-control bg-surface px-4 text-body text-text", control, fade, focusRing);
const areaClass = cn("w-full rounded-control border border-control bg-surface px-4 py-2 text-body text-text", control, fade, focusRing);

/** One choice of a radio group: the real input is hidden but stays in the form; the box next to it shows the state. */
function Choice({ name, value, checked, onChange, disabled, hidden, className, children }: { name: string; value: string; checked: boolean; onChange: () => void; disabled?: boolean; /** Out of sight but still in the form, so what is chosen is always sent. */ hidden?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <label hidden={hidden} className={cn("relative block min-w-0", disabled ? "cursor-not-allowed" : "cursor-pointer")}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} disabled={disabled} className="peer sr-only" />
      <span className={cn("flex min-h-11 w-full rounded-control border border-control bg-surface text-body text-text sm:min-h-8", fade, "peer-checked:border-text peer-checked:ring-1 peer-checked:ring-text peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-text peer-disabled:bg-raised", className)}>{children}</span>
    </label>
  );
}

const Section = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <section className="flex min-w-0 flex-col gap-4 rounded-card border border-border bg-surface p-pad">
    <div className="flex flex-col gap-1">
      <h2 className="m-0 text-body font-semibold">{title}</h2>
      {hint ? <p className="m-0 text-small text-muted">{hint}</p> : null}
    </div>
    {children}
  </section>
);

/** `prefill` fills the form in when it was opened from Ideas or a series (`from` says which); nothing starts until Start film is pressed. */
export function NewFilmForm({ requestId, limitInr, channels, prefill = null, from = {}, threeDProblem = null, voices, series = null }: { /** Opened from a series part: 2D tall only, with the series' genre and Part 1's settings. */ series?: { genre: string | null; locked: Locked | null } | null; /** Why 3D cannot be chosen now, or null. */ threeDProblem?: string | null; /** The voice profiles on offer (empty when narration does not come from VoiceStudio or it did not answer). */ voices: VoiceChoices; requestId: string; limitInr: number; channels: ReadonlyArray<{ channelId: string; title: string; language?: string }>; prefill?: FilmPrefill | null; from?: Record<string, string> }) {
  const [state, run, pending] = useActionState<NewFilmState, FormData>(startFilmAction, {});
  const lock = series?.locked ?? null;
  const [style, setStyle] = useState<string>(lock?.style ?? FILM_STYLES[0].id);
  const [search, setSearch] = useState("");
  const three = is3d(style) || isOpen3d(style); // all tall only
  const [checkPictures, setCheckPictures] = useState(false);
  const [pictureBudget, setPictureBudget] = useState<number>(PICTURE_BUDGET_INR.usual);
  const stopMotion = isAnimiStyle(style);
  const styleNote = threeDProblem !== null || three;
  const formRef = useRef<HTMLFormElement>(null);
  const [shape, setShape] = useState<Shape>(lock?.shape ?? (series?.genre ? "tale" : (prefill?.shape ?? "explain")));
  const [niche, setNiche] = useState<string>("objects");
  const [length, setLength] = useState<string>(FILM_LENGTHS[0].id);
  const [orient, setOrient] = useState<"tall" | "wide">("tall");
  const [quality, setQuality] = useState<"1080" | "720">(lock?.size?.startsWith("720") ? "720" : "1080");
  const [hooks, setHooks] = useState<HookChoice[]>([]);
  const [hookText, setHookText] = useState(prefill?.hook ?? "");
  const [hookEn, setHookEn] = useState(prefill?.hook ?? "");
  const [hookFormula, setHookFormula] = useState("");
  const [hookNote, setHookNote] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [lang, setLang] = useState<string>(lock?.lang ?? prefill?.lang ?? "en");
  // The same film in the other language, made when this film is approved (3D Cartoon World only). null: the first channel of that language.
  const [alsoOn, setAlsoOn] = useState(false);
  const [alsoChannel, setAlsoChannel] = useState<string | null>(null);
  const otherLang = lang === "en" ? "ta" : "en";
  const otherLabel = FILM_LANGUAGES.find((l) => l.id === otherLang)!.label;
  const alsoChannels = channels.filter((c) => c.language === otherLang);
  const alsoChannelNow = alsoChannel !== null && (alsoChannel === "" || alsoChannels.some((c) => c.channelId === alsoChannel)) ? alsoChannel : (alsoChannels[0]?.channelId ?? "");
  const alsoNow = alsoOn && isCartoonWorld(style);
  // null: not picked, so the voice follows the language.
  const [voicePick, setVoice] = useState<string | null>(lock ? (lock.voice ?? "") : null);
  const [alsoVoicePick, setAlsoVoice] = useState<string | null>(null);
  const voice = voicePick ?? autoVoice(voices, lang === "ta" ? "ta" : "en");
  const alsoVoice = alsoVoicePick ?? autoVoice(voices, otherLang);
  const [topic, setTopic] = useState(prefill?.topic ?? "");
  const [notes, setNotes] = useState(prefill?.notes ?? "");
  const [theme, setTheme] = useState<string>(prefill?.theme ?? STORY_THEMES[0].id);
  const [genre, setGenre] = useState<string>(series?.genre ?? GENRES[0].id);
  const [ideas, setIdeas] = useState<StoryIdea[]>([]);
  const [ideaTitle, setIdeaTitle] = useState("");
  const [ideaNote, setIdeaNote] = useState<string | null>(null);
  const [askingIdeas, setAskingIdeas] = useState(false);
  const [ideaAttempt, setIdeaAttempt] = useState(0);
  // Hooks are written for one topic and language: a change of either makes them stale.
  const clearHooks = () => { setHooks([]); setHookText(""); setHookEn(""); setHookFormula(""); setHookNote(null); };
  const suggest = async () => {
    if (!formRef.current) return;
    if (attempt >= MAX_ATTEMPTS) { setHookNote("That is enough tries for this form. Reload the page to ask again."); return; }
    const data = new FormData(formRef.current);
    data.set("hookAttempt", String(attempt));
    setAsking(true);
    setHookNote(null);
    const r = await suggestHooksAction(data).catch(() => ({ ok: false as const, message: "Writing hooks failed. Try again." }));
    setAsking(false);
    setAttempt((n) => n + 1);
    if (r.ok) setHooks(r.hooks);
    else setHookNote(r.message);
  };
  // Story ideas are written for one theme and language: a change of either makes them stale.
  const clearIdeas = () => { setIdeas([]); setIdeaTitle(""); setIdeaNote(null); };
  const suggestIdeas = async () => {
    if (!formRef.current) return;
    if (ideaAttempt >= MAX_ATTEMPTS) { setIdeaNote("That is enough tries for this form. Reload the page to ask again."); return; }
    const data = new FormData(formRef.current);
    data.set("storyAttempt", String(ideaAttempt));
    setAskingIdeas(true);
    setIdeaNote(null);
    const r = await suggestStoryIdeasAction(data).catch(() => ({ ok: false as const, message: "Writing story ideas failed. Try again." }));
    setAskingIdeas(false);
    setIdeaAttempt((n) => n + 1);
    if (r.ok) { setIdeas(r.ideas); setIdeaTitle(""); } else setIdeaNote(r.message);
  };
  // Picking an idea fills the topic and the notes (the owner can still edit both).
  const pickIdea = (i: StoryIdea) => {
    setIdeaTitle(i.title);
    setTopic(i.title.slice(0, TOPIC_MAX));
    setNotes((i.source === "fable" ? `Retell this public-domain fable in our own words; do not copy a published translation: ${i.line}` : `An original story: ${i.line}`).slice(0, NOTES_MAX));
  };
  const pick = (h: HookChoice) => { setHookText(h.text); setHookEn(h.textEn); setHookFormula(h.formula); };
  // Submitted by hand: a form `action` is cleared when it returns, and a refusal must not wipe the topic and notes.
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => run(data));
  };

  // What is on offer now: a story alone gets the shortest length, 3D is tall only, and the looks are ordered by script type, then searched.
  const lengths = lengthsFor(style, shape);
  const orientNow = three ? "tall" : orient; // 3D is tall only
  const sizeNow = (orientNow === "tall" ? (quality === "720" ? "720x1280" : "1080x1920") : quality === "720" ? "1280x720" : "1920x1080") as FilmSize;
  const lengthNow = lengths.some((l) => l.id === length) ? length : FILM_LENGTHS[0].id;
  // A story and a series need a 2D look; a later part keeps Part 1's.
  const ordered = stylesFor(shape).filter((s) => (lock ? s.id === lock.style : (shape !== "tale" && !series) || longLook(s.id)));
  const shown = ordered.filter((s) => matchesLook(s, search)).length;
  const current = FILM_STYLES.find((s) => s.id === style)!;
  const shapeNow = SHAPES.find((s) => s.id === shape)!;
  // The voice that will read the film: the pick, else the default route's profile. A profile in the other language reads badly.
  const voiceName = voice || voices.defaultName;
  const voiceProfile = voices.profiles.find((p) => p.name === voiceName);
  const voiceMisfit = voiceProfile && !voiceFits(voiceProfile.language, lang === "ta" ? "ta" : "en") ? voiceProfile : null;
  const showVoice = voices.defaultName !== null;
  const alsoProfile = voices.profiles.find((p) => p.name === (alsoVoice || voices.defaultName));
  const alsoMisfit = alsoProfile && !voiceFits(alsoProfile.language, otherLang) ? alsoProfile : null;

  return (
    <form ref={formRef} onSubmit={submit} className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-start">
      <input type="hidden" name="requestId" value={requestId} />
      {Object.entries(from).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}

      <div className="flex min-w-0 flex-col gap-4">
        <Section title="What is it about?">
          <div className="flex flex-col gap-2">
            <Label htmlFor="film-topic">Topic</Label>
            <Input id="film-topic" name="topic" value={topic} onChange={(e) => { setTopic(e.target.value); clearHooks(); }} required maxLength={TOPIC_MAX} autoComplete="off" placeholder="How a microwave heats food" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="film-notes">Notes for the director (optional)</Label>
            <textarea id="film-notes" name="notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={NOTES_MAX} className={areaClass} />
          </div>
        </Section>

        <Section title="How should the script go?" hint="The script type decides how the narration is built and checked.">
          <div role="radiogroup" aria-label="Script type" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SHAPES.filter((s) => !series || (lock ? s.id === (lock.shape ?? "explain") : series.genre ? s.id === "tale" : s.id !== "tale")).map((s) => (
              <Choice key={s.id} name="shape" value={s.id} checked={shape === s.id} onChange={() => { setShape(s.id); if (s.id === "tale" && !longLook(style)) setStyle(FILM_STYLES[0].id); }} className="flex-col items-start gap-1 p-3 text-left">
                <span className="font-semibold">{s.title}</span>
                <span className="text-small text-muted">{s.line}</span>
                <span className="mt-1 text-small text-muted">{s.best}</span>
              </Choice>
            ))}
          </div>
          {shape === "tale" ? (
            <div className="flex flex-col gap-2">
              <span id="film-genre-label" className="text-small font-medium">Genre</span>
              <div role="radiogroup" aria-labelledby="film-genre-label" className="flex flex-wrap gap-2">
                {GENRES.filter((g) => !series?.genre || g.id === series.genre).map((g) => <Choice key={g.id} name="genre" value={g.id} checked={genre === g.id} onChange={() => setGenre(g.id)} className="items-center rounded-full px-4">{g.label}</Choice>)}
              </div>
            </div>
          ) : null}
          {shape === "story" ? (
            <div className="flex flex-col gap-4 border-t border-rule pt-4">
              <div className="flex flex-col gap-2">
                <span id="film-theme-label" className="text-small font-medium">Story theme <span className="font-normal text-muted">(the moral the story is built around)</span></span>
                <div role="radiogroup" aria-labelledby="film-theme-label" className="flex flex-wrap gap-2">
                  {STORY_THEMES.map((t) => <Choice key={t.id} name="theme" value={t.id} checked={theme === t.id} onChange={() => { setTheme(t.id); clearIdeas(); }} className="items-center rounded-full px-4">{t.label}</Choice>)}
                </div>
              </div>
              <div data-testid="film-story-ideas" className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-small font-medium">Story ideas</span>
                  <Button type="button" variant="secondary" loading={askingIdeas} onClick={() => void suggestIdeas()}>Suggest story ideas</Button>
                  <span className="text-small text-muted">One short model call, a few cents at most. Optional.</span>
                </div>
                {ideaNote ? <p role="alert" className="m-0 text-body text-pill-negative-ink [overflow-wrap:anywhere]">{ideaNote}</p> : null}
                {ideas.length > 0 ? (
                  <div role="radiogroup" aria-label="Story ideas" className="flex min-w-0 flex-col gap-2">
                    {ideas.map((i) => (
                      <Choice key={i.title} name="storyIdea" value={i.title} checked={ideaTitle === i.title} onChange={() => pickIdea(i)} className="items-start justify-between gap-3 p-3 text-left">
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          <span className="block text-body font-medium">{i.title}</span>
                          <span className="block text-small text-muted">{i.line}</span>
                        </span>
                        <span className="shrink-0 rounded-full bg-pill-neutral-bg px-2 text-small font-medium text-pill-neutral-ink">{i.source === "fable" ? "Public-domain fable" : "Original"}</span>
                      </Choice>
                    ))}
                  </div>
                ) : null}
                <p className="m-0 text-small text-muted">Picking one fills the topic and the notes. Fables are retold in our own words. Stories get no spoken-hook score: they open with the character and the problem.</p>
              </div>
              <p data-testid="film-story-note" className="m-0 max-w-prose rounded-control bg-raised p-3 text-small text-muted">
                A short story with one character and a moral. The app leaves the made-for-kids setting at &quot;not for kids&quot;. YouTube asks you to answer it honestly for children&apos;s content (it turns off comments and personalised ads), so check it before you publish.
              </p>
            </div>
          ) : null}
          {shape === "ladder" ? (
            <div className="flex flex-col gap-4 border-t border-rule pt-4">
              <div className="flex flex-col gap-2">
                <span id="film-niche-label" className="text-small font-medium">Topic area</span>
                <div role="radiogroup" aria-labelledby="film-niche-label" className="flex flex-wrap gap-2">
                  {NICHES.map((n) => <Choice key={n.id} name="niche" value={n.id} checked={niche === n.id} onChange={() => setNiche(n.id)} className="items-center rounded-full px-4">{n.label}</Choice>)}
                </div>
              </div>
              <div data-testid="film-hooks" className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-small font-medium">Opening hook</span>
                  <Button type="button" variant="secondary" loading={asking} onClick={() => void suggest()}>Suggest hooks</Button>
                  <span className="text-small text-muted">One short model call, a few cents at most. Optional: you can start without a hook.</span>
                </div>
                {hookNote ? <p role="alert" className="m-0 text-body text-pill-negative-ink [overflow-wrap:anywhere]">{hookNote}</p> : null}
                {hooks.length > 0 ? (
                  <div role="radiogroup" aria-label="Suggested hooks" className="flex min-w-0 flex-col gap-2">
                    {hooks.map((h) => (
                      <Choice key={h.text} name="hookChoice" value={h.text} checked={hookText === h.text} onChange={() => pick(h)} className="items-start justify-between gap-3 p-3 text-left">
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          <span className="block text-body">{h.text}</span>
                          <span className="block text-small text-muted">{h.formulaName}</span>
                        </span>
                        <span className={cn("shrink-0 rounded-full px-2 text-small font-medium", h.belowFloor ? "bg-pill-warning-bg text-pill-warning-ink" : "bg-pill-info-bg text-pill-info-ink")}>score {h.score}{h.belowFloor ? ", look again" : ""}</span>
                      </Choice>
                    ))}
                  </div>
                ) : null}
                {hooks.length > 0 || hookText ? (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="film-hook">Opening line (you can edit it)</Label>
                    <Input id="film-hook" name="hookText" value={hookText} onChange={(e) => { setHookText(e.target.value); setHookEn(lang === "en" ? e.target.value : ""); }} maxLength={200} autoComplete="off" />
                    <input type="hidden" name="hookTextEn" value={hookEn} />
                    <input type="hidden" name="hookFormula" value={hookFormula || "other"} />
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </Section>

        <Section title="Pick a look" hint={shape === "explain" ? "All looks work for an explainer." : "The looks built for this script type come first. Any look still works."}>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
              <Label htmlFor="film-look-search">Search looks</Label>
              <Input id="film-look-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Try cartoon, sketch, picture book or 3D" autoComplete="off" />
            </div>
            <span className="pb-2 text-small text-muted" aria-live="polite">{search.trim() ? `${shown} of ${FILM_STYLES.length} looks` : `${FILM_STYLES.length} looks`}</span>
          </div>
          {shown === 0 ? <p data-testid="film-look-empty" className="m-0 rounded-control border border-dashed border-control p-4 text-body text-muted">No look matches that search. Try a shorter word, such as &quot;sketch&quot; or &quot;cartoon&quot;.</p> : null}
          <div role="radiogroup" aria-label="Look" aria-describedby={styleNote ? "film-style-note" : undefined} tabIndex={0} className={cn("grid max-h-[28rem] grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] content-start gap-3 overflow-y-auto rounded-control border border-border bg-raised p-1", focusRing)}>
            {ordered.map((s) => (
              <Choice key={s.id} name="style" value={s.id} checked={style === s.id} onChange={() => { setStyle(s.id); if (isOpen3d(s.id)) setCheckPictures(true); if (isAnimiStyle(s.id)) { setLang("en"); setVoice(null); setAlsoVoice(null); } }} disabled={isBlender(s.id) && threeDProblem !== null} hidden={!matchesLook(s, search)} className="flex-col overflow-hidden">
                <img src={stylePoster(s.id)} alt="" loading="lazy" className="block aspect-video w-full bg-raised object-cover" />
                <span className="flex flex-col gap-1 p-3">
                  <span className="text-small font-semibold">{s.label}{isBlender(s.id) && threeDProblem !== null ? " (not available now)" : ""}</span>
                  <span className="text-small text-muted">{s.note}</span>
                  {shape !== "explain" && s.suits ? <span className="self-start rounded-full bg-pill-info-bg px-2 text-small font-medium text-pill-info-ink">Suits this script type</span> : null}
                </span>
              </Choice>
            ))}
          </div>
          {shape !== "explain" && !suitsShape(style, shape) ? <p data-testid="film-style-fit" className="m-0 text-small text-muted">This look is not built for this script type. It still works, but may look odd; the ones marked &quot;suits this script type&quot; are safer.</p> : null}
          {threeDProblem !== null && !isCartoonWorld(style) && !isOpen3d(style) ? <p id="film-style-note" data-testid="film-3d-problem" className="m-0 text-small text-muted [overflow-wrap:anywhere]">{threeDProblem}</p> : null}
          {isBlender(style) && threeDProblem === null ? <p id="film-style-note" data-testid="film-3d-note" className="m-0 text-small text-muted">Stops for you at the plan and at test pictures. Rendering takes about 45 to 80 minutes on this Mac.</p> : null}
          {isOpen3d(style) ? (
            <div className="flex flex-col gap-2">
              <label className="flex min-h-11 items-center gap-2 text-body sm:min-h-8">
                <input type="checkbox" name="checkPictures" checked={checkPictures} onChange={(e) => setCheckPictures(e.target.checked)} className={cn("size-5 shrink-0 accent-[var(--text)]", focusRing)} />
                Show me test pictures first
              </label>
              <p id="film-style-note" data-testid="film-3d-note" className="m-0 text-small text-muted">The AI builds the scene itself. It can use the internet from a sealed box on this computer, which needs Docker. Slower, and results differ from film to film.</p>
            </div>
          ) : null}
          {isCartoonWorld(style) ? (
            <div className="flex flex-col gap-2">
              <label className="flex min-h-11 items-center gap-2 text-body sm:min-h-8">
                <input type="checkbox" name="checkPictures" checked={checkPictures} onChange={(e) => setCheckPictures(e.target.checked)} className={cn("size-5 shrink-0 accent-[var(--text)]", focusRing)} />
                Show me test pictures first
              </label>
              <p id="film-style-note" data-testid="film-3d-note" className="m-0 text-small text-muted">Drawn in the browser on this computer, which needs a graphics chip. {checkPictures ? "Stops for you at the plan and at test pictures." : "Stops for you at the plan."}</p>
            </div>
          ) : null}
          {stopMotion ? (
            <div className="flex flex-col gap-2" data-testid="film-picture-budget">
              <label htmlFor="film-picture-budget" className="text-small font-medium">Most to spend on pictures (₹)</label>
              <input id="film-picture-budget" name="pictureBudgetInr" type="number" inputMode="numeric" required min={PICTURE_BUDGET_INR.min} max={PICTURE_BUDGET_INR.max} step={50} value={pictureBudget} onChange={(e) => setPictureBudget(Number(e.target.value))} className={cn("min-h-11 w-40 rounded-control border border-control bg-surface px-3 text-body sm:min-h-8", focusRing)} aria-describedby="film-picture-note" />
              <p id="film-picture-note" className="m-0 max-w-prose text-small text-muted">This look draws every puppet and set as a picture with OpenAI&apos;s image model, paid from your OpenAI key (not your Claude subscription). A film needs about 20 to 26 pictures; each is counted at up to $0.25. The film stops making pictures when the next one would pass this amount, so it never spends more. English narration only.</p>
            </div>
          ) : null}
        </Section>
      </div>

      <aside className="flex min-w-0 flex-col gap-4">
        <section className="flex min-w-0 flex-col gap-4 rounded-card border border-border bg-raised p-pad">
          <h2 className="m-0 text-body font-semibold">Your film</h2>
          <figure className="m-0 flex flex-col gap-1">
            <img src={stylePoster(current.id)} alt="Sample frame of the chosen look" className="block aspect-video w-full rounded-control border border-border bg-surface object-cover" />
            <figcaption className="text-small text-muted">Sample frame of {current.label}, from the style&apos;s own demo.</figcaption>
          </figure>
          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-body">
            <dt className="text-muted">Script</dt><dd className="m-0 text-right">{shapeNow.title}{shape === "ladder" ? `, ${NICHES.find((n) => n.id === niche)!.label.toLowerCase()}` : ""}</dd>
            <dt className="text-muted">Look</dt><dd className="m-0 text-right">{current.label}</dd>
            <dt className="text-muted">Length</dt><dd className="m-0 text-right">{lengths.find((l) => l.id === lengthNow)!.label}</dd>
            <dt className="text-muted">Narration</dt><dd className="m-0 text-right">{FILM_LANGUAGES.find((l) => l.id === lang)?.label}</dd>
            {alsoNow ? <><dt className="text-muted">Also in</dt><dd className="m-0 text-right">{otherLabel}, after you approve this film</dd></> : null}
            {showVoice ? <><dt className="text-muted">Voice</dt><dd className="m-0 text-right">{voiceName ?? "Default"}</dd></> : null}
            <dt className="text-muted">Shape</dt><dd className="m-0 text-right">{FILM_SIZES.find((s) => s.id === sizeNow)!.label}</dd>
          </dl>

          <div className="flex flex-col gap-2">
            <span id="film-length-label" className="text-small font-medium">Length</span>
            <div role="radiogroup" aria-labelledby="film-length-label" className="flex flex-wrap gap-2">
              {lengths.map((l) => <Choice key={l.id} name="length" value={l.id} checked={lengthNow === l.id} onChange={() => setLength(l.id)} className="items-center px-3">{l.label}</Choice>)}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <span id="film-lang-label" className="text-small font-medium">Narration language</span>
            <div role="radiogroup" aria-labelledby="film-lang-label" className="flex flex-wrap gap-2">
              {FILM_LANGUAGES.filter((l) => !lock || l.id === lock.lang).map((l) => <Choice key={l.id} name="lang" value={l.id} checked={lang === l.id} disabled={stopMotion && l.id !== "en"} onChange={() => { setLang(l.id); setAlsoChannel(null); setVoice(null); setAlsoVoice(null); clearHooks(); clearIdeas(); }} className="items-center px-3">{l.label}</Choice>)}
            </div>
            {isCartoonWorld(style) ? (
              <div className="flex flex-col gap-2">
                <label className="flex min-h-11 items-center gap-2 text-body sm:min-h-8">
                  <input type="checkbox" data-testid="film-also" checked={alsoOn} onChange={(e) => setAlsoOn(e.target.checked)} className={cn("size-5 shrink-0 accent-[var(--text)]", focusRing)} />
                  Also make it in {otherLabel}
                </label>
                {alsoOn ? (
                  <>
                    <Label htmlFor="film-also-channel">{otherLabel} channel</Label>
                    <select id="film-also-channel" value={alsoChannelNow} onChange={(e) => setAlsoChannel(e.target.value)} className={selectClass}>
                      {alsoChannels.map((c) => <option key={c.channelId} value={c.channelId}>{c.title || c.channelId}</option>)}
                      <option value="">No channel yet (make the film, upload later)</option>
                    </select>
                    {alsoChannels.length === 0 ? <p data-testid="film-also-nochannel" className="m-0 text-small text-muted">No {otherLabel} channel is connected. Set a channel&apos;s language in Settings, Channels.</p> : null}
                    {showVoice ? (
                      <>
                        <Label htmlFor="film-also-voice">{otherLabel} voice</Label>
                        <select id="film-also-voice" value={alsoVoice} onChange={(e) => setAlsoVoice(e.target.value)} disabled={voices.profiles.length === 0} className={selectClass}>
                          <option value="">{voices.defaultName ? `Default voice (${voices.defaultName})` : "Default voice"}</option>
                          {voices.profiles.map((p) => <option key={p.name} value={p.name}>{p.name} · {p.language}</option>)}
                        </select>
                        {alsoMisfit ? <p data-testid="film-also-voice-fit" className="m-0 text-small text-pill-warning-ink">{alsoMisfit.name} is a {alsoMisfit.language} voice. {otherLabel} narration may come out wrong.</p> : null}
                      </>
                    ) : null}
                    <p data-testid="film-also-note" className="m-0 text-small text-muted">Made from this film&apos;s pictures and plan when you approve this film. You approve its {otherLabel} script before anything is voiced. Up to ₹{limitInr}.</p>
                  </>
                ) : null}
              </div>
            ) : <p data-testid="film-also-unavailable" className="m-0 text-small text-muted">Another-language version is only for 3D Cartoon World (Mango) films for now.</p>}
            <input type="hidden" name="also" value={alsoNow ? JSON.stringify([{ lang: otherLang, channelId: alsoChannelNow || null, ...(alsoVoice && { voice: alsoVoice }) }]) : ""} />
          </div>
          {showVoice ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="film-voice">Narration voice</Label>
              <select id="film-voice" name="voice" value={voice} onChange={(e) => setVoice(e.target.value)} disabled={voices.profiles.length === 0} className={selectClass}>
                <option value="">{voices.defaultName ? `Default voice (${voices.defaultName})` : "Default voice"}</option>
                {voices.profiles.map((p) => <option key={p.name} value={p.name}>{p.name} · {p.language}</option>)}
              </select>
              {voices.note ? <p data-testid="film-voice-note" className="m-0 text-small text-muted">{voices.note}</p> : null}
              {voiceMisfit ? <p data-testid="film-voice-fit" className="m-0 text-small text-pill-warning-ink">{voiceMisfit.name} is a {voiceMisfit.language} voice. {lang === "ta" ? "Tamil" : "English"} narration may come out wrong; a profile marked Auto is safer.</p> : null}
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="film-orient">Video type</Label>
              <select id="film-orient" value={orientNow} onChange={(e) => setOrient(e.target.value as "tall" | "wide")} className={selectClass}>
                <option value="tall">Short (tall)</option>
                <option value="wide" disabled={three || !!series}>Long video (wide)</option>
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="film-quality">Quality</Label>
              <select id="film-quality" value={quality} onChange={(e) => setQuality(e.target.value as "1080" | "720")} className={selectClass}>
                <option value="1080" disabled={!!lock && quality !== "1080"}>1080p</option>
                <option value="720" disabled={!!lock && quality !== "720"}>720p</option>
              </select>
            </div>
            <input type="hidden" name="size" value={sizeNow} />
          </div>

          <details className="border-t border-rule pt-3">
            <summary className="cursor-pointer text-small font-medium">More settings</summary>
            <div className="flex flex-col gap-3 pt-3">
              <div className="flex flex-col gap-2">
                <Label htmlFor="film-pace">Voice pace</Label>
                <select id="film-pace" name="pace" defaultValue={lock?.slowerPct ?? ""} className={selectClass}>
                  {!lock?.slowerPct ? <option value="">Normal</option> : null}
                  {FILM_PACES.filter((p) => !lock || p === lock.slowerPct).map((p) => <option key={p} value={p}>{p}% slower</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="film-channel">Channel (optional)</Label>
                <select id="film-channel" name="channel" defaultValue={channels.some((c) => c.channelId === prefill?.channelId) ? prefill!.channelId! : ""} className={selectClass}>
                  <option value="">Choose later</option>
                  {channels.map((c) => <option key={c.channelId} value={c.channelId}>{c.title || c.channelId}</option>)}
                </select>
              </div>
            </div>
          </details>

          <div className="flex flex-col gap-3 border-t border-rule pt-4">
            {lock ? <p data-testid="film-series-lock" className="m-0 text-small text-muted">This series keeps Part 1&apos;s look, language, voice and shape.</p> : null}
            <Button type="submit" loading={pending}>Start film</Button>
            {state.error ? <p role="alert" className="m-0 text-body text-pill-negative-ink [overflow-wrap:anywhere]">{state.error}</p> : null}
            <p data-testid="film-cost" className="m-0 text-small text-muted">
              Research starts when you press Start film, and uses your Claude subscription. It then stops for you to approve the plan before anything is drawn. Claude stops at about ₹{limitInr} for this film; its last reply can go over. A paid voice is counted separately.
            </p>
          </div>
        </section>

        <Section title="What happens next">
          <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-body text-muted">
            {NEXT.map((n) => <li key={n}>{n}</li>)}
          </ol>
        </Section>
      </aside>
    </form>
  );
}
