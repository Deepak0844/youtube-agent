import type { StageName } from "@/server/core/pipeline-plan";
import { ttsRerunProblem } from "@/server/core/pipeline-plan";
import { estimateLabel, headline, rerunCostNote, rerunOffered, voiceChanged } from "@/server/core/video-page-view";
import type { QueueData } from "@/server/db/queue-data";
import type { VideoPage } from "@/server/db/video-page";
import { Pop } from "@/ui/primitives/pop";
import { Progress } from "@/ui/primitives/progress";
import { Spinner } from "@/ui/primitives/spinner";
import { DecisionCard } from "../../queue/decision-card";
import { ageLabel, gateAsk, GateButtons, GateNotes, gateWords, istInput } from "../../queue/gate-card";
import { PublishChoiceForm } from "../../queue/forms";
import { AllowMoreForm, RerunForm } from "./controls";

const STRIP = "todo flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-card border border-border bg-raised p-3";
const H = ({ children }: { children: React.ReactNode }) => <h2 className="m-0 text-section font-semibold">{children}</h2>;

type QueueItem = QueueData["items"][number];

/** What to do now, at the top of the page: an approval, a decision, progress, or why it stopped. Nothing when there is nothing. */
export function TodoStrip({ p, card }: { p: VideoPage; card: QueueItem | undefined }) {
  const live = p.head.status === "active" || p.head.status === "waiting";
  const film = p.film;
  const again = live ? p.stages.filter((s) => rerunOffered(p.runStatus[s.stage as StageName], p.head.status)) : [];
  // a film being made has its own, fuller strip; a queued step of any video gets this one
  const running = film?.running ? null : p.stages.find((s) => s.state === "running");
  const anyActive = Object.values(p.runStatus).some((r) => r === "queued" || r === "running" || r === "needs_decision");
  const paidVoice = live && p.runStatus.tts === "succeeded" && !anyActive && !p.hasUpload ? ttsRerunProblem(p.voice.current?.provider, p.voice.localUrl) : null;
  const stopped = again.length > 0 || film?.paused || film?.allowMore || p.head.status === "cancelled" || p.head.status === "failed";
  // one box for them all: on a phone it sticks to the bottom, so two strips never cover each other
  return (
    <div className="strips flex min-w-0 shrink-0 flex-col gap-3 empty:hidden">
      {card?.kind === "gate" ? <Gate p={p} card={card} /> : null}
      {card?.kind === "decision" ? <div className="todo-tall min-w-0 shrink-0"><DecisionCard item={card} /></div> : null}
      {film?.running ? (
        <section aria-label="Progress now" data-testid="film-running" className={STRIP}>
          <div className="flex w-full min-w-0 flex-col gap-2">
            <p className="m-0 flex flex-wrap items-center gap-2 text-body">
              {film.running.percent === null ? <Spinner /> : null}
              <span className="font-medium">{film.running.label}</span>
              <span className="text-muted tabular-nums">{film.running.percent !== null ? `about ${film.running.percent}% · ` : ""}{film.running.eta}</span>
            </p>
            {film.running.percent !== null ? <Progress value={film.running.percent} aria-label={`${film.running.label} progress`} /> : null}
            {film.running.note ? <p data-testid="film-now" className="m-0 text-small text-muted tabular-nums [overflow-wrap:anywhere]">{film.running.note} · updated {film.running.heard}</p> : null}
          </div>
        </section>
      ) : null}
      {running ? (
        <section aria-label="Progress now" data-testid="stage-running" className={STRIP}>
          <div className="flex w-full min-w-0 flex-col gap-2">
            <p className="m-0 flex flex-wrap items-center gap-2 text-body"><Spinner /><span className="font-medium">{running.detail}</span>{running.timeLeft ? <span className="text-muted">{running.timeLeft}</span> : null}</p>
            {running.percent !== null ? <Progress value={running.percent} aria-label={`${running.label} progress`} /> : null}
          </div>
        </section>
      ) : null}
      {stopped ? (
        <section aria-label="What stopped" data-testid="stopped-strip" className={STRIP}>
          <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-1">
            <H>{p.head.status === "cancelled" ? "Cancelled" : film?.paused ? "Paused" : headline(p.stages, p.head.status)}</H>
            {film?.paused ? <p role="status" data-testid="film-paused" className="m-0 max-w-[68ch] rounded-card bg-pill-warning-bg p-3 text-body text-pill-warning-ink">Paused. {film.paused}</p> : null}
            {again.filter((s) => !(film?.paused && s.detail === film.paused)).map((s) => <p key={s.stage} className="m-0 max-w-[68ch] text-body text-muted [overflow-wrap:anywhere]">{s.label}: {s.detail}</p>)}
            {film?.memory ? <p data-testid="film-memory" className="m-0 max-w-[68ch] text-small text-muted">{film.memory}</p> : null}
            {paidVoice ? <p data-testid="paid-voice" className="m-0 text-small text-muted">{paidVoice}</p> : null}
          </div>
          <div className="flex min-w-0 flex-wrap items-start gap-4">
            {film?.allowMore ? <AllowMoreForm videoId={p.head.id} limitInr={film.limitInr} nextInr={film.nextLimitInr} /> : null}
            {again.map((s) => <RerunForm key={s.stage} videoId={p.head.id} stage={s.stage} label={s.label} estimate={film ? null : estimateLabel(p.estimates[s.stage as StageName] ?? null)} costNote={film && s.stage !== "qa" ? `Uses your Claude subscription, up to this film's ₹${film.limitInr} limit. Work already done is kept.` : rerunCostNote(s.stage as StageName, p.costPlanTotalMicroUsd)} />)}
          </div>
        </section>
      ) : paidVoice ? <p data-testid="paid-voice" className="m-0 text-small text-muted">{paidVoice}</p> : null}
      {live && voiceChanged(p.voice.stored, p.voice.current) && p.runStatus.tts === "succeeded" ? <p className="m-0 text-small text-pill-negative-ink">The narration voice setting changed. Re-run narration (under More) to use it.</p> : null}
    </div>
  );
}

// The gate card of this one video, laid out as a strip. What is being approved is shown in the boxes below it.
function Gate({ p, card }: { p: VideoPage; card: Extract<QueueItem, { kind: "gate" }> }) {
  const g = gateWords(card);
  const c = card.content;
  return (
    <article aria-label={`${g.name} gate: ${card.topic}`} data-testid="gate-card" data-gate={card.gate} data-video={card.videoId} className={STRIP}>
      <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-1">
        <h2 className="m-0 flex flex-wrap items-baseline gap-2 text-section font-semibold">Your turn: {g.name} <span className="text-small font-normal text-faint">waiting {ageLabel(card.waitingSince)}</span></h2>
        <p data-testid="gate-ask" className="m-0 max-w-[90ch] text-body text-muted">{gateAsk(card)}</p>
        <GateNotes item={card} where="Use Channel, visibility, time (and the Publish tab if details are missing), then reload this page." />
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        {c.kind === "publish" ? (
          <Pop label="Channel, visibility, time">
            <PublishChoiceForm videoId={p.head.id} visibility={c.visibility} publishAtIst={istInput(c.publishAt)} channelId={c.channel} channels={c.channels} publicOpen={c.publicOpen} />
          </Pop>
        ) : null}
        <GateButtons item={card} pop />
      </div>
    </article>
  );
}
