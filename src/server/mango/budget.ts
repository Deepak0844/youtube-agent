// The rupee stop of a film. A film's AI runs use the owner's subscription, so nothing is billed; the stop is on the
// list price of what is used, watched while a run is going. A model without a price stops the run: a limit that cannot
// be counted does not hold (both from the film that cost ₹581).

/** US dollars per million tokens. `long` is a second rate card for a request whose prompt is over `above` tokens. */
const PRICES: Record<string, { in: number; out: number; read: number; write: number; long?: { above: number; in: number; out: number; read: number; write: number } }> = {
  "claude-sonnet-5-5": { in: 2, out: 10, read: 0.1, write: 4 },
  "claude-opus-5-5": { in: 4, out: 20, read: 0.2, write: 8 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, read: 0.01, write: 0.2, long: { above: 100_000, in: 0.5, out: 2.5, read: 0.05, write: 1 } },
};
export const FILM_STOP_INR = 500;
const CHARS_PER_TOKEN = 4;

/**
 * One built-in web search: the search fee (1 cent) and the small model call it makes. Neither shows in the live reply figures
 * or in a run's `usage`. A measured search cost $0.0121 (2026-11-30); this rounds up.
 */
export const SEARCH_USD = 0.015;

export interface ReplyUsage {
  /** Built-in web searches this line reports (then the other figures are empty). */
  searches?: number;
  id: string;
  model: string;
  usage: Record<string, unknown>;
  /** Characters the reply has written so far (text and tool inputs): the stream's own output count can lag. */
  chars: number;
  /** The engine's own price of this reply (OpenCode). null: it gave none, so the limit cannot be held. */
  costUsd?: number | null;
}

const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** The list price of one reply, or null when the model has no price. Cache writes are priced at the 1-hour rate (the dearer one). */
export function usdOf(model: string, u: Record<string, unknown>): number | null {
  let p = Object.hasOwn(PRICES, model) ? PRICES[model]! : null;
  if (!p) return null;
  const [input, out, read, write] = [n(u.input_tokens), n(u.output_tokens), n(u.cache_read_input_tokens), n(u.cache_creation_input_tokens)];
  if (p.long && input + read + write > p.long.above) p = p.long;
  return (input * p.in + out * p.out + read * p.read + write * p.write) / 1e6;
}

/** Before a run starts: a film already over its limit must not send (and pay for) its whole context again. */
export const overLimit = (spentUsd: number, rate: number, stopInr = FILM_STOP_INR): string | null => {
  const inr = spentUsd * rate;
  return inr > stopInr ? `Stopped: this film reached about ₹${Math.round(inr)}, over its ₹${stopInr} limit.` : null;
};

/**
 * A resumed chat can cost more to reopen than its last reply suggests: a film's reopening cost ₹130 where the last reply put it
 * near ₹45 (2026-12-11, the cut-off run had no reply to measure). So the estimate is doubled, and some room must be left for
 * work after it, or the money buys nothing.
 */
export const RELOAD_MARGIN = 2;
export const WORK_ROOM_INR = 40;

/**
 * Before a run carries on a saved chat: Claude may have to write all of it into its cache again, at the dearest rate. With
 * less room than that (and a little work after it), the first reply passes the limit and the money buys nothing.
 */
export const noRoomToReload = (spentUsd: number, reloadUsd: number | undefined, rate: number, stopInr = FILM_STOP_INR): string | null => {
  if (reloadUsd === undefined) return null;
  const needInr = reloadUsd * RELOAD_MARGIN * rate + WORK_ROOM_INR;
  return spentUsd * rate + needInr > stopInr
    ? `Stopped: reopening this film's chat can cost about ₹${Math.ceil(reloadUsd * RELOAD_MARGIN * rate)}, and it needs ₹${WORK_ROOM_INR} more to do any work, which would take it over its ₹${stopInr} limit. Allow more first.`
    : null;
};

export function createMeter(o: { stopInr?: number; rate: number; spentUsd: number }) {
  const stopInr = o.stopInr ?? FILM_STOP_INR;
  const replies = new Map<string, { usd: number }>();
  const written = new Map<string, number>();
  const total = () => o.spentUsd + [...replies.values()].reduce((a, r) => a + r.usd, 0);
  let reload: number | null = null;
  return {
    usd: total,
    /** What writing the latest reply's whole chat into the cache again would cost, or null when it cannot be told. */
    reloadUsd: () => reload,
    /** Takes one reply's figures; a sentence means: stop the run now. */
    watch(m: ReplyUsage): string | null {
      if (m.model === "<synthetic>") return null;
      written.set(m.id, Math.max(written.get(m.id) ?? 0, m.chars));
      const usd = m.costUsd !== undefined ? m.costUsd : m.searches ? m.searches * SEARCH_USD : usdOf(m.model, { ...m.usage, output_tokens: Math.max(n(m.usage.output_tokens), Math.ceil(written.get(m.id)! / CHARS_PER_TOKEN)) });
      if (usd === null) return `Stopped: the app has no price for the model ${/^[a-z0-9][a-z0-9.-]{0,59}$/i.test(m.model) ? m.model : "it reported"}, so it cannot hold the rupee limit.`;
      const chat = n(m.usage.input_tokens) + n(m.usage.cache_read_input_tokens) + n(m.usage.cache_creation_input_tokens);
      if (chat) reload = usdOf(m.model, { cache_creation_input_tokens: chat });
      replies.set(m.id, { usd: Math.max(usd, replies.get(m.id)?.usd ?? 0) }); // a reply never gets cheaper
      return overLimit(total(), o.rate, stopInr);
    },
  };
}
