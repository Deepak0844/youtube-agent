"use client";

import { useActionState } from "react";
import type { FilmPanelData } from "@/server/db/video-page";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import {
  clearSubjectAction,
  codeSubjectAction,
  confirmSubjectAction,
  searchSubjectAction,
  trySubjectAction,
  type SubjectActionState,
  type SubjectCard,
  type SubjectSearchState,
} from "./subject-actions";

// The script step's subject model picker (Anything in 3D kit 2): search, prepare one in the box, look at its numbered pieces,
// then use it, or build the subject in code. The script cannot be approved before one of the two.

type Subject = NonNullable<FilmPanelData["subject"]>;
const metres = (s: readonly number[]) => `${s.map((x) => Math.round(x * 10) / 10).join(" × ")} m`;
const Note = ({ s }: { s: SubjectActionState }) => (s.message ? <p role="status" className="m-0 text-small text-negative [overflow-wrap:anywhere]">{s.message}</p> : null);
const Hidden = ({ videoId }: { videoId: string }) => <input type="hidden" name="videoId" value={videoId} />;

/** One button that posts a change of the pick (Use this model, Pick another, Change, Search again). */
function ChangeButton({ videoId, label, action, variant = "secondary" }: { videoId: string; label: string; action: typeof clearSubjectAction; variant?: "primary" | "secondary" }) {
  const [state, run, busy] = useActionState(action, {});
  return (
    <form action={run} className="flex flex-col gap-1">
      <Hidden videoId={videoId} />
      <Button type="submit" size="sm" variant={variant} loading={busy}>{label}</Button>
      <Note s={state} />
    </form>
  );
}

/** The search's cards. Only the id and the words are posted: the server finds the model again itself. */
export function SubjectResults({ videoId, words, found }: { videoId: string; words: string; found: SubjectCard[] }) {
  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-4">
      {found.map((c) => <ResultCard key={c.id} videoId={videoId} words={words} c={c} />)}
    </ul>
  );
}

function ResultCard({ videoId, words, c }: { videoId: string; words: string; c: SubjectCard }) {
  const [state, run, busy] = useActionState(trySubjectAction, {});
  return (
    <li className="flex min-w-0 flex-col gap-1.5 rounded-control border border-border bg-page p-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL made by the server; nothing for next/image to do */}
      {c.previewUrl?.startsWith("data:image/") ? <img src={c.previewUrl} alt={`Preview of ${c.name}`} className="aspect-video w-full rounded-control object-cover" /> : <div className="aspect-video w-full rounded-control bg-raised" aria-hidden />}
      <span className="text-small font-semibold [overflow-wrap:anywhere]">{c.name}</span>
      <span className="text-small text-muted [overflow-wrap:anywhere]">{c.licence} by {c.author}{c.triangles ? ` · ${c.triangles.toLocaleString("en-IN")} triangles` : ""}</span>
      <form action={run}>
        <Hidden videoId={videoId} />
        <input type="hidden" name="id" value={c.id} />
        <input type="hidden" name="words" value={words} />
        <Button type="submit" size="sm" loading={busy} aria-label={`Use this one: ${c.name}`}>Use this one</Button>
      </form>
      <Note s={state} />
    </li>
  );
}

function Search({ videoId, words }: { videoId: string; words: string }) {
  const [state, run, busy] = useActionState<SubjectSearchState, FormData>(searchSubjectAction, {});
  const [code, runCode, coding] = useActionState(codeSubjectAction, {});
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <form action={run} className="flex flex-wrap items-end gap-2">
        <Hidden videoId={videoId} />
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-small text-muted">
          Search words
          <Input name="words" defaultValue={state.words ?? words} maxLength={120} aria-label="Search words" />
        </label>
        <Button type="submit" size="sm" loading={busy}>Search</Button>
      </form>
      {state.message ? <p className="m-0 text-small text-muted [overflow-wrap:anywhere]">{state.message}</p> : null}
      {state.found?.length ? <SubjectResults videoId={videoId} words={state.words ?? words} found={state.found} /> : null}
      <form action={runCode} className="flex flex-wrap items-end gap-2 border-t border-rule pt-3">
        <Hidden videoId={videoId} />
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-small text-muted">
          Or build it in code (why, optional)
          <Input name="reason" maxLength={300} aria-label="Why build it in code" />
        </label>
        <Button type="submit" size="sm" variant="secondary" loading={coding}>Build in code</Button>
      </form>
      <Note s={code} />
    </div>
  );
}

function Body({ videoId, subject, approved }: { videoId: string; subject: Subject; approved: boolean }) {
  const s = subject.state;
  if (!s) return <Search videoId={videoId} words={subject.words} />;
  if (s.status === "trying") return <p role="status" className="m-0 text-body text-muted">Preparing the model you picked ({s.words})… about a minute.</p>;
  if (s.status === "failed") {
    return (
      <div className="flex flex-col gap-2">
        <p className="m-0 text-body text-negative [overflow-wrap:anywhere]">{s.message}</p>
        <ChangeButton videoId={videoId} label="Search again" action={clearSubjectAction} />
      </div>
    );
  }
  if (s.status === "ready") {
    const m = s.model;
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <p className="m-0 text-body">{m.name} <span className="text-muted">({m.licence} by {m.author})</span>: each colour is one piece, numbered biggest first.</p>
        <div className="grid grid-cols-3 gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- signed, private media links: not for the image optimiser */}
          {subject.pictures.map((src, i) => <img key={src} src={src} alt={`Pieces, view ${i + 1}`} className="w-full rounded-control border border-border" />)}
        </div>
        <ol className="m-0 grid list-none grid-cols-2 gap-x-4 gap-y-0.5 p-0 text-small text-muted sm:grid-cols-3">
          {m.pieces.map((p) => <li key={p.n}><span className="font-semibold text-text">{p.n}</span> · {metres(p.size)}</li>)}
        </ol>
        {m.smallPieces > 0 ? <p className="m-0 text-small text-muted">Plus {m.smallPieces} small pieces, not numbered.</p> : null}
        <div className="flex flex-wrap gap-2">
          <ChangeButton videoId={videoId} label="Use this model" action={confirmSubjectAction} variant="primary" />
          <ChangeButton videoId={videoId} label="Pick another" action={clearSubjectAction} />
        </div>
      </div>
    );
  }
  const summary = s.status === "chosen" ? `${s.model.name} (${s.model.licence} by ${s.model.author}), ${s.model.pieces.length} pieces.` : `Build in code${s.reason ? `: ${s.reason}` : "."}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="m-0 text-body [overflow-wrap:anywhere]">{summary}</p>
      {approved ? null : <ChangeButton videoId={videoId} label="Change" action={clearSubjectAction} />}
    </div>
  );
}

export function SubjectPicker({ videoId, subject, approved }: { videoId: string; subject: Subject; approved: boolean }) {
  return (
    <section data-testid="subject-picker" className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-raised/70 p-4">
      <h3 className="m-0 text-section font-semibold">Subject model</h3>
      <Body videoId={videoId} subject={subject} approved={approved} />
    </section>
  );
}
