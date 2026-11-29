"use client";

import { useActionState, useState, useTransition } from "react";
import { LEMO_CAP_INR, LEMO_DEFAULTS, type LemoStyle } from "@/server/core/lemo";
import { YOU_BUILD_CAP_INR } from "@/server/core/you-build";
import { cn, control, fade, focusRing } from "@/ui/lib/cn";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import { useUnsavedWarning } from "@/ui/states/use-unsaved-warning";
import { createLemoAction, recommendStylesAction, type RecommendState } from "./lemo-actions";
import type { NewVideoState } from "./lemo-actions";

const selectClass = cn("w-full rounded-control border border-control bg-surface px-3 text-body text-text disabled:opacity-50", control, fade, focusRing);
const card = "m-0 flex min-w-0 flex-col gap-4 rounded-card border border-border bg-surface p-pad";
const cardTitle = "text-section font-semibold";

export interface LemoFormProps {
  styles: LemoStyle[];
  ideas: Array<{ id: string; topic: string; notes: string }>;
  channels?: Array<{ id: string; title: string }>;
  /** the narration voice chosen in Settings, to prefill the name */
  routedVoice: { provider: string; voice: string } | null;
  /** why a film cannot be started now, or null */
  blocked: string | null;
}

function Choice({ name, label, value, onChange, options }: { name: string; label: string; value?: string; onChange?: (v: string) => void; options: ReadonlyArray<readonly [string, string]> }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={`lemo-${name}`}>{label}</Label>
      <select id={`lemo-${name}`} name={name} className={selectClass} {...(onChange ? { value, onChange: (e) => onChange(e.target.value) } : { defaultValue: value })}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

export function LemoForm({ styles, ideas, channels = [], routedVoice, blocked }: LemoFormProps) {
  const [state, run, pending] = useActionState<NewVideoState, FormData>(createLemoAction, {});
  const [dirty, setDirty] = useState(false);
  useUnsavedWarning(dirty && !pending);
  const [videoType, setVideoType] = useState<string>(LEMO_DEFAULTS.videoType);
  const youBuild = videoType === "you_build";
  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState("");
  const [provider, setProvider] = useState<string>(routedVoice?.provider === "elevenlabs" ? "elevenlabs" : LEMO_DEFAULTS.voiceProvider);
  const routed = (p: string) => (routedVoice?.provider === p ? routedVoice.voice : "");
  const [voice, setVoice] = useState(() => routed(provider));
  const pickProvider = (p: string) => {
    setProvider(p);
    setVoice(routed(p));
  };
  const pickIdea = (id: string) => {
    const idea = ideas.find((i) => i.id === id);
    if (!idea) return;
    setTopic(idea.topic.slice(0, 200));
    setNotes(idea.notes.slice(0, 2000));
  };
  const [style, setStyle] = useState(() => [...styles].sort((a, b) => a.category.localeCompare(b.category))[0]?.slug ?? "");
  const [suggested, setSuggested] = useState<RecommendState>({});
  const [asking, ask] = useTransition();
  const recommend = () => ask(async () => setSuggested(await recommendStylesAction(topic, notes)));
  const nameOf = (slug: string) => styles.find((s) => s.slug === slug)?.name ?? slug;
  const categories = [...new Set(styles.map((s) => s.category))];
  return (
    <form action={run} onChange={() => setDirty(true)} className="grid min-w-0 gap-layout xl:grid-cols-2 xl:items-start">
      {blocked ? (
        <p role="alert" data-testid="lemo-blocked" className="m-0 rounded-card bg-pill-warning-bg p-4 text-body text-pill-warning-ink xl:col-span-2">
          {blocked}
        </p>
      ) : null}
      <section aria-labelledby="lemo-film-h" className={card}>
        <h2 id="lemo-film-h" className={cardTitle}>The film</h2>
        <Choice name="videoType" label="Video type" value={videoType} onChange={setVideoType} options={[["normal", "Normal"], ["you_build", "You build"]]} />
        {ideas.length > 0 ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor="lemo-idea">Start from an idea (optional)</Label>
            <select id="lemo-idea" defaultValue="" onChange={(e) => pickIdea(e.target.value)} className={selectClass}>
              <option value="">Type my own topic</option>
              {ideas.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.topic}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="flex flex-col gap-2">
          <Label htmlFor="lemo-topic">Topic</Label>
          <Input id="lemo-topic" name="topic" required maxLength={200} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder={youBuild ? "the Pamban sea bridge" : "How does a fridge keep things cold?"} autoComplete="off" />
          {youBuild ? <p className="m-0 text-small text-faint">The title becomes &quot;You build …&quot;</p> : null}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="lemo-notes">Notes (optional)</Label>
          <textarea id="lemo-notes" name="notes" rows={4} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} className={cn(selectClass, "py-2")} />
        </div>
        {channels.length > 0 ? <Choice name="channel" label="Channel" options={[["", "Choose later"], ...channels.map((c) => [c.id, c.title] as const)]} /> : null}
        {youBuild ? (
          <input type="hidden" name="style" value={style} />
        ) : (
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="lemo-style">Style</Label>
            <select id="lemo-style" name="style" required value={style} onChange={(e) => setStyle(e.target.value)} className={selectClass}>
              {categories.map((cat) => (
                <optgroup key={cat} label={cat}>
                  {styles.filter((s) => s.category === cat).map((s) => (
                    <option key={s.slug} value={s.slug}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="secondary" loading={asking} disabled={!topic.trim() || styles.length === 0} onClick={recommend}>
                Recommend style
              </Button>
              <span className="text-small text-faint">Suggests 3 styles for your topic. Uses a little of your Claude plan.</span>
            </div>
            {suggested.message ? <p role="alert" className="m-0 text-small text-pill-negative-ink">{suggested.message}</p> : null}
            {suggested.picks ? (
              <ul aria-label="Suggested styles" className="m-0 flex list-none flex-col gap-2 p-0">
                {suggested.picks.map((p) => (
                  <li key={p.slug}>
                    <button type="button" aria-pressed={style === p.slug} onClick={() => setStyle(p.slug)} className={cn("flex min-h-11 w-full flex-col items-start gap-1 rounded-card border border-border bg-page p-3 text-left aria-pressed:outline-2 aria-pressed:outline", focusRing)}>
                      <span className="text-body font-medium">{nameOf(p.slug)}</span>
                      <span className="text-small text-muted">{p.why}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="m-0 text-small text-faint">
              <a href="https://lemomo-ai.github.io/lemo-opuscar/" target="_blank" rel="noreferrer" className={cn("underline", focusRing)}>See every style as a short film</a>
            </p>
          </div>
        )}
      </section>
      <section aria-labelledby="lemo-how-h" className={card}>
        <h2 id="lemo-how-h" className={cardTitle}>How it is made</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {youBuild ? null : <Choice name="length" label="Longest" value={LEMO_DEFAULTS.length} options={[["60", "60 seconds (cheapest)"], ["90", "90 seconds"], ["180", "3 minutes (costs the most)"]]} />}
          {youBuild ? null : <Choice name="shape" label="Shape" value={LEMO_DEFAULTS.shape} options={[["tall", "Short, 9:16"], ["wide", "Wide, 16:9"]]} />}
          <Choice name="language" label="Language" value={LEMO_DEFAULTS.language} options={[["en", "English"], ["ta", "Tamil"]]} />
          <Choice name="voiceProvider" label="Voice from" value={provider} onChange={pickProvider} options={[["voicestudio", "VoiceStudio (on this Mac, free)"], ["elevenlabs", "ElevenLabs (paid)"]]} />
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="lemo-voice">Voice name</Label>
            <Input id="lemo-voice" name="voice" required maxLength={100} value={voice} onChange={(e) => setVoice(e.target.value)} autoComplete="off" aria-describedby="lemo-voice-help" />
          </div>
        </div>
        <p id="lemo-voice-help" className="m-0 text-small text-faint">VoiceStudio: a saved voice profile&apos;s name or id. ElevenLabs: the voice id.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {youBuild ? null : <Choice name="music" label="Music" value={LEMO_DEFAULTS.music} options={[["lemo", "lemo makes its own"], ["app", "From the app's audio library"]]} />}
          <Choice name="model" label="Model" value={LEMO_DEFAULTS.model} options={[["claude-sonnet-5-5", "Sonnet 5.5"], ["claude-opus-5-5", "Opus 5.5 (about twice the cost)"]]} />
          <Choice name="effort" label="Effort" value={LEMO_DEFAULTS.effort} options={[["medium", "Medium"], ["high", "High (slower, costs more)"]]} />
        </div>
        <p className="m-0 max-w-[68ch] text-small text-muted">Create film starts it: lemo works on your Mac by itself, the film comes in when it is finished, and you are told if it needs you. {youBuild ? "About 70 seconds, 9:16, lemo's own music. You approve the script and one sample picture." : "A longer film costs more."} It stops at ₹{youBuild ? YOU_BUILD_CAP_INR : LEMO_CAP_INR} (list price). One film at a time; others wait.</p>
      </section>
      <div className="flex flex-wrap items-center gap-3 xl:col-span-2">
        <Button type="submit" loading={pending} disabled={blocked !== null}>
          Create film
        </Button>
        {state.message ? (
          <p role="alert" className="m-0 text-body text-pill-negative-ink">
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
