"use client";

import { useActionState, startTransition, useRef, useState } from "react";
import { FILM_LANGUAGES, FILM_LENGTHS, FILM_PACES, FILM_SIZES, FILM_STYLES, NOTES_MAX, stylesFor, suitsShape, TOPIC_MAX } from "@/server/core/film-form";
import { cn, control, fade, focusRing } from "@/ui/lib/cn";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import type { FilmPrefill } from "@/server/db/ideas";
import type { HookChoice } from "@/server/core/hook-suggest";
import { startFilmAction, suggestHooksAction, type NewFilmState } from "./actions";

const MAX_ATTEMPTS = 10;
const NICHES = [{ id: "objects", label: "How objects work" }, { id: "tech", label: "Tech and software" }, { id: "science-history", label: "Science and history" }, { id: "money", label: "Money and finance" }] as const;

const selectClass = cn("w-full rounded-control border border-control bg-surface px-4 text-body text-text", control, fade, focusRing);
const areaClass = cn("w-full rounded-control border border-control bg-surface px-4 py-2 text-body text-text", control, fade, focusRing);

/** `prefill` fills the form in when it was opened from Ideas or a series (`from` says which); nothing starts until Start film is pressed. */
export function NewFilmForm({ requestId, limitInr, channels, prefill = null, from = {}, threeDProblem = null }: { /** Why 3D cannot be chosen now, or null. */ threeDProblem?: string | null; requestId: string; limitInr: number; channels: ReadonlyArray<{ channelId: string; title: string }>; prefill?: FilmPrefill | null; from?: Record<string, string> }) {
  const [state, run, pending] = useActionState<NewFilmState, FormData>(startFilmAction, {});
  const [style, setStyle] = useState<string>(FILM_STYLES[0].id);
  const three = style === "blender-3d";
  const formRef = useRef<HTMLFormElement>(null);
  const [shape, setShape] = useState<"explain" | "ladder" | "story">("explain");
  const [hooks, setHooks] = useState<HookChoice[]>([]);
  const [hookText, setHookText] = useState("");
  const [hookEn, setHookEn] = useState("");
  const [hookFormula, setHookFormula] = useState("");
  const [hookNote, setHookNote] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [lang, setLang] = useState<string>(prefill?.lang ?? "en");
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
  const pick = (h: HookChoice) => { setHookText(h.text); setHookEn(h.textEn); setHookFormula(h.formula); };
  // Submitted by hand: a form `action` is cleared when it returns, and a refusal must not wipe the topic and notes.
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => run(data));
  };
  return (
    <form ref={formRef} onSubmit={submit} className="grid min-w-0 gap-4 rounded-card border border-border bg-surface p-pad md:grid-cols-2 xl:grid-cols-3">
      <input type="hidden" name="requestId" value={requestId} />
      {Object.entries(from).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="flex flex-col gap-2 md:col-span-2 xl:col-span-3">
        <Label htmlFor="film-topic">Topic</Label>
        <Input id="film-topic" name="topic" defaultValue={prefill?.topic} onChange={clearHooks} required maxLength={TOPIC_MAX} autoComplete="off" placeholder="How a microwave heats food" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-style">Style</Label>
        <select id="film-style" name="style" value={style} onChange={(e) => setStyle(e.target.value)} aria-describedby={three || threeDProblem ? "film-style-note" : undefined} className={selectClass}>
          {stylesFor(shape).map((s) => <option key={s.id} value={s.id} disabled={s.id === "blender-3d" && threeDProblem !== null}>{s.label}{s.id === "blender-3d" && threeDProblem !== null ? " (not available now)" : shape !== "explain" && s.suits ? " (suits this script type)" : ""}</option>)}
        </select>
        {shape !== "explain" && !suitsShape(style, shape) ? <p data-testid="film-style-fit" className="m-0 text-small text-muted">This style is not built for this script type. It still works, but may look odd; the ones marked &quot;suits this script type&quot; are safer.</p> : null}
        {threeDProblem !== null ? <p id="film-style-note" data-testid="film-3d-problem" className="m-0 text-small text-muted [overflow-wrap:anywhere]">{threeDProblem}</p> : null}
        {three && threeDProblem === null ? <p id="film-style-note" data-testid="film-3d-note" className="m-0 text-small text-muted">Stops for you at the plan and at test pictures. Rendering takes about 45 to 80 minutes on this Mac.</p> : null}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-size">Shape</Label>
        <select id="film-size" name="size" defaultValue={FILM_SIZES[0].id} className={selectClass}>
          {FILM_SIZES.filter((s) => !three || s.id === "1080x1920").map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-length">Length</Label>
        <select key={shape === "story" ? "story" : "other"} id="film-length" name="length" defaultValue={FILM_LENGTHS[0].id} className={selectClass}>
          {FILM_LENGTHS.filter((l) => shape === "story" || l.id !== "15-30").map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-lang">Narration language</Label>
        <select id="film-lang" name="lang" value={lang} onChange={(e) => { setLang(e.target.value); clearHooks(); }} className={selectClass}>
          {FILM_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-pace">Voice pace</Label>
        <select id="film-pace" name="pace" defaultValue="" className={selectClass}>
          <option value="">Normal</option>
          {FILM_PACES.map((p) => <option key={p} value={p}>{p}% slower</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-channel">Channel (optional)</Label>
        <select id="film-channel" name="channel" defaultValue={channels.some((c) => c.channelId === prefill?.channelId) ? prefill!.channelId! : ""} className={selectClass}>
          <option value="">Choose later</option>
          {channels.map((c) => <option key={c.channelId} value={c.channelId}>{c.title || c.channelId}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="film-shape">Script type</Label>
        <select id="film-shape" name="shape" value={shape} onChange={(e) => setShape(e.target.value as "explain" | "ladder" | "story")} className={selectClass}>
          <option value="explain">Explainer (as before)</option>
          <option value="ladder">Ladder: if you, but, so</option>
          <option value="story">Kids story (a fable with a moral)</option>
        </select>
      </div>
      {shape === "story" ? (
        <p data-testid="film-story-note" className="m-0 max-w-prose text-small text-muted md:col-span-2 xl:col-span-3">
          A short story with one character and a moral. The app leaves the made-for-kids setting at &quot;not for kids&quot;. YouTube asks you to answer it honestly for children&apos;s content (it turns off comments and personalised ads), so check it before you publish.
        </p>
      ) : null}
      {shape === "ladder" ? (
        <>
          <div className="flex flex-col gap-2">
            <Label htmlFor="film-niche">Topic area</Label>
            <select id="film-niche" name="niche" defaultValue="objects" className={selectClass}>
              {NICHES.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
            </select>
          </div>
          <div data-testid="film-hooks" className="flex min-w-0 flex-col gap-2 md:col-span-2 xl:col-span-3">
            <div className="flex flex-wrap items-center gap-4">
              <Button type="button" variant="secondary" loading={asking} onClick={() => void suggest()}>Suggest hooks</Button>
              <span className="text-small text-muted">One short model call, a few cents at most. Optional: you can start without a hook.</span>
            </div>
            {hookNote ? <p role="alert" className="m-0 text-body text-pill-negative-ink [overflow-wrap:anywhere]">{hookNote}</p> : null}
            <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
              <legend className="sr-only">Suggested hooks</legend>
            {hooks.map((h) => (
              <label key={h.text} className="flex cursor-pointer items-start gap-3 rounded-control border border-control p-3">
                <input type="radio" name="hookChoice" checked={hookText === h.text} onChange={() => pick(h)} className="mt-1" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="block text-body text-text">{h.text}</span>
                  <span className="block text-small text-muted">{h.formulaName} · score {h.score}{h.belowFloor ? " · low: look again" : ""}</span>
                </span>
              </label>
            ))}
            </fieldset>
            {hooks.length > 0 || hookText ? (
              <>
                <Label htmlFor="film-hook">Opening line (you can edit it)</Label>
                <Input id="film-hook" name="hookText" value={hookText} onChange={(e) => { setHookText(e.target.value); setHookEn(lang === "en" ? e.target.value : ""); }} maxLength={200} autoComplete="off" />
                <input type="hidden" name="hookTextEn" value={hookEn} />
                <input type="hidden" name="hookFormula" value={hookFormula || "other"} />
              </>
            ) : null}
          </div>
        </>
      ) : null}
      <div className="flex flex-col gap-2 md:col-span-2 xl:col-span-3">
        <Label htmlFor="film-notes">Notes for the director (optional)</Label>
        <textarea id="film-notes" name="notes" defaultValue={prefill?.notes} rows={4} maxLength={NOTES_MAX} className={areaClass} />
      </div>
      <p data-testid="film-cost" className="m-0 max-w-prose text-body text-muted md:col-span-2 xl:col-span-3">
        Research starts when you press Start film, and uses your Claude subscription. It then stops for you to approve the plan before anything is drawn. Claude stops at about ₹{limitInr} for this film; its last reply can go over. A paid voice is counted separately.
      </p>
      <div className="flex flex-wrap items-center gap-4 md:col-span-2 xl:col-span-3">
        <Button type="submit" loading={pending}>Start film</Button>
        {state.error ? <p role="alert" className="m-0 text-body text-pill-negative-ink [overflow-wrap:anywhere]">{state.error}</p> : null}
      </div>
    </form>
  );
}
