// What a Claude Code session has cost at list price, read from its own transcript files. USD per million tokens.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

export const PRICES = {
  "claude-sonnet-5-5": { in: 2, out: 10, read: 0.2, write5m: 2.5, write1h: 4 },
  "claude-opus-5-5": { in: 4, out: 20, read: 0.2, write5m: 5, write1h: 8 },
};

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
    const p = prices[model];
    if (!p) return { usd: null, unknownModel: String(model) };
    const split = u.cache_creation;
    const w5 = split?.ephemeral_5m_input_tokens ?? 0;
    const w1 = split ? (split.ephemeral_1h_input_tokens ?? 0) : (u.cache_creation_input_tokens ?? 0);
    micro += (u.input_tokens ?? 0) * p.in + (u.output_tokens ?? 0) * p.out + (u.cache_read_input_tokens ?? 0) * p.read + w5 * p.write5m + w1 * p.write1h;
  }
  return { usd: micro / 1e6, unknownModel: null };
}

export async function readSessionCost(projectsDir, sessionId) {
  const files = [];
  for (const project of await readdir(projectsDir).catch(() => [])) {
    const dir = path.join(projectsDir, project);
    files.push(path.join(dir, `${sessionId}.jsonl`));
    const subs = path.join(dir, sessionId, "subagents");
    for (const f of await readdir(subs).catch(() => [])) if (f.endsWith(".jsonl")) files.push(path.join(subs, f));
  }
  const lines = [];
  for (const f of files) lines.push(...(await readFile(f, "utf8").catch(() => "")).split("\n").filter(Boolean));
  return costUsd(lines);
}
