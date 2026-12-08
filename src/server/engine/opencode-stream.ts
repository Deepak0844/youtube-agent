import type { EngineUsage } from "@/server/db/engine-runs";

// OpenCode's `run --format json` output, one event per line (probed on 2.4.1, 2026-12-08). Output tokens include the model's
// thinking, as Claude's figures do. Anything that is not an event is ignored.

export interface OcStep { id: string; costUsd: number | null; inputTokens: number; outputTokens: number; cacheRead: number; cacheWrite: number }
export interface OcError { type: string; message: string; status: number | null; retryAfterMs: number | null }
export interface OcState { sessionId: string | null; text: string; steps: number; toolCalls: Record<string, number>; usage: EngineUsage; error: OcError | null; lastReason: string | null }

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const ENGINE_TOOL = /^engine_([a-z_]{1,40})$/;

export function createOpenCodeReader(onStep?: (s: OcStep) => void): { push(line: string): void; state(): OcState } {
  const s: OcState = { sessionId: null, text: "", steps: 0, toolCalls: {}, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsdEquiv: 0 }, error: null, lastReason: null };
  return {
    state: () => s,
    push(line) {
      let e: Record<string, unknown>;
      try { e = obj(JSON.parse(line)); } catch { return; }
      const part = obj(e.part);
      if (!s.sessionId && /^ses_[A-Za-z0-9]{1,60}$/.test(str(e.sessionID))) s.sessionId = str(e.sessionID);
      if (e.type === "text") s.text += str(part.text);
      else if (e.type === "tool_use") {
        const name = ENGINE_TOOL.exec(str(part.tool))?.[1] ?? "other";
        s.toolCalls[name] = (s.toolCalls[name] ?? 0) + 1;
      } else if (e.type === "step_finish") {
        const t = obj(part.tokens);
        const cache = obj(t.cache);
        const step: OcStep = { id: str(part.id) || `step-${s.steps + 1}`, costUsd: typeof part.cost === "number" ? num(part.cost) : null, inputTokens: num(t.input), outputTokens: num(t.output) + num(t.reasoning), cacheRead: num(cache.read), cacheWrite: num(cache.write) };
        s.steps += 1;
        s.lastReason = str(part.reason) || null;
        s.usage.inputTokens += step.inputTokens;
        s.usage.outputTokens += step.outputTokens;
        s.usage.cacheReadTokens! += step.cacheRead;
        s.usage.cacheCreationTokens! += step.cacheWrite;
        s.usage.costUsdEquiv += step.costUsd ?? 0;
        onStep?.(step);
      } else if (e.type === "error") {
        const err = obj(e.error);
        s.error = { type: str(err.type).slice(0, 60) || "unknown", message: str(err.message).slice(0, 300), status: typeof err.status === "number" ? err.status : null, retryAfterMs: typeof err.retryAfterMs === "number" ? num(err.retryAfterMs) : null };
      }
    },
  };
}
