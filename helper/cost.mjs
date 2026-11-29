// What a Claude Code session has cost at list price, read from its own transcript files. USD per million tokens.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

export const PRICES = {
  "claude-sonnet-5-5": { in: 2, out: 10, read: 0.2, write5m: 2.5, write1h: 4 },
  "claude-opus-5-5": { in: 4, out: 20, read: 0.2, write5m: 5, write1h: 8 },
  // Two rate cards, picked per request: `long` applies when that request's prompt (new, cache-read and cache-written tokens) is over `above`.
  "claude-haiku-5-5": { in: 0.1, out: 0.5, read: 0.01, write5m: 0.125, write1h: 0.2, long: { above: 100_000, in: 0.5, out: 2.5, read: 0.05, write5m: 0.625, write1h: 1 } },
};
// The name comes from a file the session can write, and is shown to the owner: only a plain model id is passed on.
const MODEL_NAME = /^[a-z0-9][a-z0-9.-]{0,59}$/i;

/** A message's usage is repeated on several lines, so each message id counts once (its last line). */
export function costUsd(lines, prices = PRICES) {
  const byId = new Map();
  for (const text of lines) {
    let m;
    try {
      m = JSON.parse(text).message;
    } catch {
      continue; // a half-written last line
    }
    if (m?.id && m.usage && m.model !== "<synthetic>") byId.set(m.id, m);
  }
  let micro = 0;
  for (const { model, usage: u } of byId.values()) {
    let p = prices[model];
    if (!p) return { usd: null, unknownModel: MODEL_NAME.test(String(model)) ? String(model) : "an unnamed model" };
        const split = u.cache_creation;
    const w5 = split?.ephemeral_5m_input_tokens ?? 0;
    const w1 = split ? (split.ephemeral_1h_input_tokens ?? 0) : (u.cache_creation_input_tokens ?? 0);
    if (p.long && (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + w5 + w1 > p.long.above) p = p.long;
    micro += (u.input_tokens ?? 0) * p.in + (u.output_tokens ?? 0) * p.out + (u.cache_read_input_tokens ?? 0) * p.read + w5 * p.write5m + w1 * p.write1h;
  }
  return { usd: micro / 1e6, unknownModel: null };
}

/**
 * The session's own records, and (with `filmId`) every record saved for this film's folder: /clear, switching sessions or a `claude` the
 * session starts in its folder write other files, and their spend is the film's too. A message found twice counts once.
 * shortcut: a `claude` started in a folder outside the film, or one that saves no record, is not seen; the session runs unsandboxed.
 */
export async function readSessionCost(projectsDir, sessionId, filmId) {
  const files = new Set();
  for (const project of await readdir(projectsDir).catch(() => [])) {
    const dir = path.join(projectsDir, project);
    // Claude Code names a project folder after the working folder's path; the film's id is in no other film's path.
    if (filmId && (project.endsWith(`-${filmId}`) || project.includes(`-${filmId}-`))) {
      for (const f of await readdir(dir, { recursive: true }).catch(() => [])) if (f.endsWith(".jsonl")) files.add(path.join(dir, f));
    }
    files.add(path.join(dir, `${sessionId}.jsonl`));
    const subs = path.join(dir, sessionId, "subagents");
    // Agents started by a workflow are saved in folders further down.
    for (const f of await readdir(subs, { recursive: true }).catch(() => [])) if (f.endsWith(".jsonl")) files.add(path.join(subs, f));
  }
  const lines = [];
  for (const f of files) lines.push(...(await readFile(f, "utf8").catch(() => "")).split("\n").filter(Boolean));
  return costUsd(lines);
}
