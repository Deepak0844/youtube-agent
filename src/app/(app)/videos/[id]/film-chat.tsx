"use client";
import { useActionState } from "react";
import { Button } from "@/ui/primitives/button";
import { sendBackAction, type QueueState } from "../../queue/actions";
import type { GateFields } from "../../queue/forms";

export interface ChatMessage { gate: "look" | "video"; note: string; reply: string }
const WHERE = { look: "about the test pictures", video: "about the video" };
const LINE = "m-0 whitespace-pre-wrap [overflow-wrap:anywhere]";

/** The owner and the film AI about one film. A message is the same send-back note as before: same session, same money limit.
 *  No `fields` (the film is working, or cannot be changed) means no box to type in. */
export function FilmChat({ messages, pending, fields, money }: { messages: ChatMessage[]; pending: string | null; fields?: GateFields; money: { usedInr: number; limitInr: number } }) {
  const [sent, send, sending] = useActionState<QueueState, FormData>(sendBackAction, {});
  return (
    <section id="film-chat" aria-label="Chat about this film" data-testid="film-chat" className="flex min-w-0 flex-col gap-3 border-t border-border pt-3">
      <h3 className="m-0 text-body font-semibold">Chat about this film</h3>
      {messages.length > 0 || pending !== null ? (
        <ol className="m-0 flex list-none flex-col gap-3 p-0 text-body">
          {messages.map((m, i) => (
            <li key={i} className="flex min-w-0 flex-col gap-1">
              <p className={`${LINE} rounded-card bg-raised p-3`}><span className="block text-small text-faint">You, {WHERE[m.gate]}</span>{m.note}</p>
              <p className={`${LINE} px-3 text-muted`}><span className="block text-small text-faint">AI</span>{m.reply || "Done. It gave no answer in words."}</p>
            </li>
          ))}
          {pending !== null ? (
            <li className="flex min-w-0 flex-col gap-1">
              <p className={`${LINE} rounded-card bg-raised p-3`}><span className="block text-small text-faint">You</span>{pending}</p>
              <p role="status" className={`${LINE} px-3 text-muted`}>Working on it.</p>
            </li>
          ) : null}
        </ol>
      ) : null}
      {fields ? (
        <form action={send} className="flex flex-col gap-2">
          {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <textarea name="note" aria-label="What should change?" rows={2} minLength={3} maxLength={1000} required placeholder="What should change? The spoken lines and the voice stay as they are." className="min-h-20 w-full rounded-card border border-control bg-surface p-3 text-body text-text placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text" />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="secondary" disabled={sending}>Send</Button>
            {sent.message ? <p role={sent.ok ? "status" : "alert"} className={sent.ok ? "m-0 text-body text-pill-positive-ink" : "m-0 text-body text-pill-negative-ink"}>{sent.message}</p> : null}
          </div>
        </form>
      ) : null}
      <p className="m-0 text-small text-muted tabular-nums">Each message spends more: ₹{money.usedInr} of ₹{money.limitInr} used so far (list price; your subscription, nothing is billed).</p>
    </section>
  );
}
