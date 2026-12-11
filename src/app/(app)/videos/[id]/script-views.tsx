import { buildBeatRows } from "@/server/core/beat-rows";
import { scriptSchema } from "@/server/core/script-contract";
import type { GateItem } from "@/server/db/queue-data";
import type { VideoPage } from "@/server/db/video-page";
import { factRows } from "@/server/mango/content";
import { BeatTable } from "@/ui/domain/beat-table";
import { SpokenDifferently } from "@/ui/domain/spoken-differently";
import { Pill } from "@/ui/primitives/pill";
import { FilmPlan, SkippedFacts } from "../../queue/film-plan";
import { GateContentView } from "../../queue/gate-card";
import { SubjectPicker } from "./subject-picker";
import { ScriptBox } from "./switches";

const asObj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const Empty = ({ children }: { children: React.ReactNode }) => <p data-testid="empty" className="m-0 rounded-card border border-dashed border-border p-pad text-body text-muted">{children}</p>;
const GATE_VIEW: Partial<Record<GateItem["gate"], string>> = { outline: "Outline", cost: "Cost", evidence: "Claims", publish: "To publish", script: "To approve" };

type Plan = Parameters<typeof FilmPlan>[0]["c"];

/** A film's plan: from the card while it waits for approval (what is approved is what is shown), else from the stored script. */
function filmPlanOf(p: VideoPage, card: GateItem | undefined): Plan | null {
  if (card?.content.kind === "film_plan") return card.content;
  if (!p.film || !p.script) return null;
  const b = asObj(p.script.body);
  const { rows, skipped } = factRows(typeof b.facts === "string" ? b.facts : "");
  const lines = (Array.isArray(b.lines) ? b.lines.map(asObj) : []).map((l) => ({ id: String(l.id ?? ""), text: String(l.text ?? ""), ...(typeof l.say === "string" && { say: l.say }) }));
  return { lines, facts: rows, skipped, treatment: String(b.treatment ?? "") };
}

function panesOf(p: VideoPage, card: GateItem | undefined, rate: number) {
  const lang = p.head.language;
  const panes: { id: string; label: string; node: React.ReactNode }[] = [];
  const content = card?.content;
  const label = card ? GATE_VIEW[card.gate] : undefined;
  if (card && content && label && content.kind !== "film_plan") {
    panes.push({ id: card.gate, label, node: <GateContentView c={content} lang={lang} videoId={card.videoId} rate={rate} long={card.format === "long"} fields={{ videoId: card.videoId, gate: card.gate, seenHash: card.hash, seenVersions: card.versions }} bare /> });
  }
  const plan = filmPlanOf(p, card);
  if (plan) {
    panes.push(
      { id: "lines", label: "Lines", node: <FilmPlan c={plan} lang={lang} part="lines" /> },
      { id: "facts", label: `Facts (${plan.facts.length})`, node: <FilmPlan c={plan} lang={lang} part="facts" /> },
      { id: "plan", label: "Director's plan", node: <FilmPlan c={plan} lang={lang} part="plan" /> },
    );
    return panes;
  }
  // the script gate's own card is the whole script: the stored one is not shown a second time
  if (p.script && content?.kind !== "script") {
    const s = scriptSchema.safeParse(p.script.body);
    panes.push({
      id: "script",
      label: "Script",
      node: s.success ? (
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start">
          <div className="flex min-w-0 flex-col gap-3 rounded-control border border-border bg-raised/70 p-4">
            <h3 className="m-0 text-section font-semibold [overflow-wrap:anywhere]">{s.data.title}</h3>
            <p lang={lang} data-testid="script-text" className="m-0 max-w-[68ch] whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{s.data.narration}</p>
            {s.data.description ? <p className="m-0 max-w-[68ch] border-t border-rule pt-2 text-small text-muted [overflow-wrap:anywhere]">{s.data.description}</p> : null}
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <SpokenDifferently beats={s.data.beats} />
            <BeatTable rows={buildBeatRows(s.data.beats)} shownForReal={s.data.shown_for_real} style={p.head.style} />
          </div>
        </div>
      ) : (
        <pre className="m-0 max-w-full overflow-x-auto whitespace-pre-wrap text-small [overflow-wrap:anywhere]">{JSON.stringify(p.script.body, null, 2)}</pre>
      ),
    });
  }
  const beats = asObj(p.beats).beats;
  if (Array.isArray(beats) && beats.length > 0) panes.push({ id: "beats", label: "Beats", node: <BeatList beats={beats} /> });
  if (panes.length === 0) panes.push({ id: "none", label: "Script", node: <Empty>No script yet. It appears here once the draft step finishes.</Empty> });
  return panes;
}

export function Script({ p, card, rate }: { p: VideoPage; card: GateItem | undefined; rate: number }) {
  const plan = filmPlanOf(p, card);
  return (
    <ScriptBox
      head={p.script ? <span className="flex items-center gap-2"><Pill tone={p.script.approved ? "positive" : "warning"}>{p.script.approved ? "Approved script" : "Draft, not approved yet"}</Pill><span className="text-small text-muted">v{p.script.version}</span></span> : null}
      notice={
        <>
          {p.film?.subject?.needed ? <SubjectPicker videoId={p.head.id} subject={p.film.subject} approved={p.script?.approved ?? false} /> : null}
          {plan && plan.skipped.length > 0 ? <SkippedFacts skipped={plan.skipped} /> : null}
          {p.scriptSuggestion ? <p data-testid="type-suggestion" className="m-0 text-small text-muted [overflow-wrap:anywhere]">Suggested video type: {p.scriptSuggestion.name}. {p.scriptSuggestion.reason} This is only a suggestion; the type is not changed.</p> : null}
        </>
      }
      panes={panesOf(p, card, rate)}
    />
  );
}

function BeatList({ beats }: { beats: unknown[] }) {
  return (
    <ol data-testid="beat-list" className="m-0 flex list-none flex-col gap-2 p-0">
      {beats.map((raw, i) => {
        const b = asObj(raw);
        const timing = ["start", "end", "duration_s", "duration"].filter((k) => typeof b[k] === "number").map((k) => `${k.replace("_s", "")} ${b[k]}s`).join(", ");
        return (
          <li key={i} className="flex min-w-0 flex-col gap-0.5 text-body">
            <span><code className="font-mono text-small">{typeof b.id === "string" ? b.id : `beat-${i + 1}`}</code>{timing ? <span className="text-small text-faint"> · {timing}</span> : null}</span>
            {typeof b.text === "string" ? <span className="text-muted [overflow-wrap:anywhere]">{b.text}</span> : null}
            {typeof b.visual === "string" && b.visual ? <span className="text-small text-faint [overflow-wrap:anywhere]">Picture: {b.visual}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
