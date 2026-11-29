import type { Message } from "@/server/core/agent-loop";

// Reading a model's JSON answer, and asking again with the errors when it is wrong. Pure apart from `ask`.

export const MAX_JSON_RETRIES = 2;
export type AskModel = (messages: Message[]) => Promise<string>;

export function parseJson(text: string): unknown {
  const t = text.trim();
  const body = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t)?.[1] ?? t;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** Asks, checks, retries with the errors fed back (max 2); the same errors twice in a row stop. Returns the value or the last errors. */
export async function withRetries<T>(ask: AskModel, messages: Message[], check: (text: string) => { ok: true; value: T } | { ok: false; errors: string[] }): Promise<{ value: T } | { errors: string[] }> {
  let prev = "";
  for (let a = 0; ; a++) {
    const text = await ask(messages);
    const res = check(text);
    if (res.ok) return { value: res.value };
    const key = res.errors.join("\n");
    if (key === prev || a === MAX_JSON_RETRIES) return { errors: res.errors };
    prev = key;
    messages.push({ role: "assistant", content: text.slice(0, 4000), toolCalls: [] });
    messages.push({ role: "user", content: `Your JSON was rejected:\n${res.errors.join("\n")}\nReply again with only the corrected JSON.` });
  }
}
