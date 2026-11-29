import type { Beat } from "@/server/core/script-contract";

/**
 * A film line can be sent to the voice with other words than the ones shown (a number or a hard name spelled out). The narration is
 * approved from the shown words, so every difference is listed with them. The text comes from the session: shown as plain text.
 */
export function SpokenDifferently({ beats }: { beats: Beat[] }) {
  const changed = beats.flatMap((b) => (typeof b.spoken_as === "string" ? [{ id: b.id, text: String(b.text ?? ""), spoken: b.spoken_as }] : []));
  if (!changed.length) return null;
  return (
    <div data-testid="spoken-differently" className="flex max-w-[68ch] min-w-0 flex-col gap-2 rounded-card border border-border bg-surface p-pad">
      <p className="m-0 text-body font-medium">The voice was given different words for these lines. Check them before you approve.</p>
      <ul className="m-0 flex list-none flex-col gap-2 p-0 text-body [overflow-wrap:anywhere]">
        {changed.map((c) => (
          <li key={c.id}>
            <span className="block text-muted">Shown: {c.text}</span>
            <span className="block">Sent to the voice: {c.spoken}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
