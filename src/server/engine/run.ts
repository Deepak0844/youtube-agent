import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type pg from "pg";
import type { EngineConfig } from "@/server/core/engine-config";
import { closeStaleRunsOf, finishEngineRun, startEngineRun, type EngineRunDetails, type EngineUsage } from "@/server/db/engine-runs";
import { isLoginProblem, LOGIN_MESSAGE, minimalEnv } from "@/server/llm/claude-code";
import type { ChildRegistry } from "@/server/render/child";
import { argsHash, commandLabelOf, readProcInfo } from "@/server/render/proc-info";
import { SEARCH_USD, usdOf } from "@/server/mango/budget";
import { engineArgs, type EngineRunKind, type EngineSession } from "./args";
import { parseLimit } from "./limit";
import { startToolsHost, type ToolsHost } from "./mcp/host";
import type { McpTool } from "./mcp/protocol";
import { openCodeArgs, openCodeConfig, openCodeEnv, type OpenCodeProgram } from "./opencode";
import { createOpenCodeReader, type OcState } from "./opencode-stream";
import { checkAfterRun, prepareWorkspace, type Workspace, type WorkspaceSeeds } from "./workspace";

// Launches one engine run, on Claude Code (ADR 0015) or OpenCode (ADR 0016): a fresh locked folder, the run kind's fixed flags, Claude started INSIDE
// work/, the minimal environment (no secrets), the engine tools host for build runs, a time limit and cancel that kill the
// whole process group, the after-run folder check, and one engine_runs row with Claude's own usage figures. Every outcome is
// one plain sentence; nothing Claude printed is echoed.

export interface EngineDeps {
  db: pg.Pool;
  /** Where run folders live: defaultEngineRoot() in production. Must not sit inside a folder with Claude Code project settings. */
  root: string;
  config: EngineConfig["engine"];
  /** Default: the `claude` program. Tests run a scripted fake. */
  command?: { cmd: string; prefix: string[] };
  /** Source of the allow-listed environment variables (default process.env). */
  env?: Record<string, string | undefined>;
  /** Skills and reference files copied into the run folder, read-only. Default: none. */
  seeds?: WorkspaceSeeds;
  /** The engine tools of a build run, made for this run's workspace. */
  tools?: (ws: Workspace) => McpTool[];
  registry?: ChildRegistry;
  now?: () => Date;
  killGraceMs?: number;
  maxStdoutBytes?: number;
  /** The OpenCode program, for a run with runner "opencode". */
  openCode?: OpenCodeProgram;
}
export interface EngineRequest {
  videoId: string;
  stageRunId: string;
  kind: EngineRunKind;
  prompt: string;
  long: boolean;
  signal: AbortSignal;
  /** Which program runs the step. OpenCode needs `model` as provider/model. Default: Claude Code. */
  runner?: "claude_code" | "opencode";
  model?: string;
  effort?: "medium" | "high";
  /** Film runs only: save the conversation under this id, or continue it. */
  session?: EngineSession;
  /** Film runs only: give this run Claude's built-in web search (never its page reader). */
  search?: boolean;
  /** Keep what the video's last run wrote (a resumed film). */
  keepWork?: boolean;
  /** Sees each reply's usage as it arrives; a sentence back stops the run and is the run's message. */
  watch?(reply: { id: string; model: string; usage: Record<string, unknown>; chars: number; searches?: number; costUsd?: number | null }): string | null;
  /** This run's own read-only files (work/input/<name>): the approved script, word times. */
  inputs?: Record<string, string>;
}
export type EngineResult =
  | { ok: true; text: string; usage: EngineUsage; turns: number; workDir: string }
  | { ok: false; limit: true; resumeAt: Date; usage?: EngineUsage; turns?: number }
  | { ok: false; limit: false; message: string; noSession?: true; usage?: EngineUsage; turns?: number };

const say = (message: string): EngineResult => ({ ok: false, limit: false, message });
const MAX_STDOUT = 32 * 1024 * 1024;
/** A film run also streams every partial message, beside the pictures it is shown: several times more output. */
const MAX_FILM_STDOUT = 128 * 1024 * 1024;

interface Exit { searches: number; stopped: string | null; code: number | null; timedOut: boolean; aborted: boolean; result: Record<string, unknown> | null; model: string | null; toolCalls: Record<string, number>; tooMuch: boolean; seen: Map<string, { model: string; usage: Record<string, unknown> }> }

/** A run with no result line (stopped, cancelled, timed out, cut off): its use from the replies seen while it ran, not $0. */
function liveUsage(exit: Exit): EngineUsage {
  const sum = (k: string) => [...exit.seen.values()].reduce((a, s) => a + num(s.usage[k]), 0);
  const usd = [...exit.seen.values()].reduce((a, s) => a + (usdOf(s.model, s.usage) ?? 0), 0) + exit.searches * SEARCH_USD;
  return { inputTokens: sum("input_tokens"), outputTokens: sum("output_tokens"), cacheReadTokens: sum("cache_read_input_tokens"), cacheCreationTokens: sum("cache_creation_input_tokens"), costUsdEquiv: usd };
}

const ENGINE_TOOL = /^mcp__engine__([a-z_]{1,40})$/;

/** What differs for an OpenCode run: its program, its environment and how its output lines are read. */
interface OpenCodeLaunch { bin: string; env: Record<string, string>; model: string; read(reader: ReturnType<typeof createOpenCodeReader>): void }

function launch(d: EngineDeps, ws: Workspace, args: string[], prompt: string, timeoutMs: number, signal: AbortSignal, stageRunId: string, watch?: EngineRequest["watch"], oc?: OpenCodeLaunch): Promise<Exit> {
  return new Promise((resolve) => {
    const cmd = d.command ?? { cmd: oc?.bin ?? "claude", prefix: [] };
    const env = (oc?.env ?? minimalEnv(d.env ?? process.env)) as NodeJS.ProcessEnv;
    const child = spawn(cmd.cmd, [...cmd.prefix, ...args], { cwd: ws.workDir, env, shell: false, detached: true, stdio: ["pipe", "pipe", "ignore"] as const });
    const started = Date.now();
    let timedOut = false;
    let aborted = false;
    let stopped: string | null = null;
    let tooMuch = false;
    let replies = 0;
    let searches = 0;
    // The reply being streamed. Claude Code's `assistant` lines repeat the reply's starting usage (a few output tokens) and
    // carry one block each; the real output count only arrives in the stream's message_delta. A rupee stop that read the
    // former let a Rs 400 film spend Rs 460.
    let streamed = false;
    let live: { id: string; model: string; usage: Record<string, unknown>; chars: number } | null = null;
    // Every reply's latest figures, kept so a run with no result line (stopped, cancelled, timed out) still records its use.
    const seen = new Map<string, { model: string; usage: Record<string, unknown> }>();
    const see = (reply: { id: string; model: string; usage: Record<string, unknown>; chars: number; searches?: number; costUsd?: number | null }) => {
      if (!reply.searches) seen.set(reply.id, { model: reply.model, usage: reply.usage });
      if (!watch || stopped) return;
      stopped = watch(reply);
      if (stopped) killGroup();
    };
    const onStream = (e: { type?: unknown; message?: { id?: unknown; model?: unknown; usage?: Record<string, unknown> }; delta?: { text?: unknown; partial_json?: unknown; thinking?: unknown }; usage?: Record<string, unknown> }) => {
      streamed = true;
      if (e.type === "message_start" && e.message?.usage) {
        live = { id: typeof e.message.id === "string" ? e.message.id : `reply-${++replies}`, model: typeof e.message.model === "string" ? e.message.model : "", usage: e.message.usage, chars: 0 };
      } else if (live && e.type === "content_block_delta") {
        for (const part of [e.delta?.text, e.delta?.partial_json, e.delta?.thinking]) if (typeof part === "string") live.chars += part.length;
      } else if (live && e.type === "message_delta" && e.usage) {
        live.usage = { ...live.usage, ...e.usage };
      } else return;
      see({ ...live });
    };
    let result: Record<string, unknown> | null = null;
    let model: string | null = null;
    const toolCalls: Record<string, number> = {};
    let size = 0;
    let buf = "";
    const reader = oc && createOpenCodeReader((s) => see({ id: s.id, model: oc.model, usage: { input_tokens: s.inputTokens, output_tokens: s.outputTokens, cache_read_input_tokens: s.cacheRead, cache_creation_input_tokens: s.cacheWrite }, chars: 0, costUsd: s.costUsd }));
    if (reader) oc.read(reader);
    const killGroup = () => {
      const pid = child.pid;
      if (!pid) return;
      try { process.kill(-pid, "SIGTERM"); } catch { /* gone */ }
      setTimeout(() => { try { process.kill(-pid, "SIGKILL"); } catch { /* gone */ } }, d.killGraceMs ?? 2000).unref();
    };
    const timer = setTimeout(() => { timedOut = true; killGroup(); }, timeoutMs);
    const onAbort = () => { aborted = true; killGroup(); };
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    // Registered with the identity the orphan sweep checks (ps start time and args hash), as runChild does, so a worker crash
    // never leaves Claude running unseen. If the process cannot be tracked, it is stopped at once.
    let startedAtEpoch = Math.floor(started / 1000);
    let registered = false;
    // The close handler waits for this, so a Claude that ends before its row is written still has the row removed.
    let registering: Promise<void> = Promise.resolve();
    if (child.pid && d.registry) {
      const pid = child.pid;
      registering = (async () => {
        const info = await readProcInfo(pid);
        if (!info) return; // already gone
        startedAtEpoch = info.startedAtEpoch;
        await d.registry!.register({ pid, startedAtEpoch, commandLabel: commandLabelOf(info.args), argsSha256: argsHash(info.args), stageRunId });
        registered = true;
      })().catch(() => killGroup());
    }
    child.stdout.on("data", (c: Buffer) => {
      size += c.length;
      if (size > (d.maxStdoutBytes ?? (oc || args.includes("--include-partial-messages") ? MAX_FILM_STDOUT : MAX_STDOUT))) { tooMuch = true; killGroup(); return; }
      buf += c.toString("utf8");
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (reader) { reader.push(line); continue; }
        try {
          const m = JSON.parse(line) as Record<string, unknown>;
          if (m.type === "result") result = m;
          else if (m.type === "system" && m.subtype === "init" && typeof m.model === "string") model = m.model.slice(0, 80);
          // A built-in search finished: its own AI call and fee are in no live figure, so the watcher is told of the search.
          else if (m.type === "user" && typeof (m.tool_use_result as { searchCount?: unknown } | undefined)?.searchCount === "number") {
            const count = Math.max(0, Math.floor((m.tool_use_result as { searchCount: number }).searchCount));
            searches += count;
            if (count > 0) see({ id: `search-${searches}`, model: "web-search", usage: {}, chars: 0, searches: count });
          }
          else if (m.type === "stream_event") onStream((m.event ?? {}) as Parameters<typeof onStream>[0]);
          else if (m.type === "assistant") {
            // tool use, counted by our engine tools' short names; any other tool is "other" (never the model's own text)
            const msg = m.message as { id?: unknown; model?: unknown; content?: unknown; usage?: Record<string, unknown> } | undefined;
            const content = msg?.content;
            if (msg?.usage && !streamed) see({ id: typeof msg.id === "string" ? msg.id : `reply-${++replies}`, model: typeof msg.model === "string" ? msg.model : "", usage: msg.usage, chars: Array.isArray(content) ? JSON.stringify(content).length : 0 });
            for (const c of Array.isArray(content) ? content : []) {
              if ((c as { type?: unknown })?.type !== "tool_use") continue;
              const name = ENGINE_TOOL.exec(String((c as { name?: unknown }).name))?.[1] ?? "other";
              toolCalls[name] = (toolCalls[name] ?? 0) + 1;
            }
          }
        } catch { /* not a message */ }
      }
    });
    child.on("error", () => undefined);
    child.on("close", (code) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      const pid = child.pid;
      void registering.then(() => (pid && d.registry && registered ? d.registry.unregister(pid, startedAtEpoch) : undefined)).catch(() => undefined);
      resolve({ code, timedOut, aborted, stopped, result, model, toolCalls, searches, seen, tooMuch });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(prompt);
  });
}

/** Engine runs this process is driving right now (one worker runs, under the worker lock). */
const ACTIVE_RUNS = new Set<string>();

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

/** OpenCode names its own sessions, so the film's id is mapped to OpenCode's, in the run folder (outside work/). */
const sessionFile = (ws: Workspace) => path.join(ws.dir, "opencode-session.json");
const savedSessions = async (ws: Workspace): Promise<Record<string, string>> => {
  try {
    const all = JSON.parse(await readFile(sessionFile(ws), "utf8")) as unknown;
    return typeof all === "object" && all !== null ? (all as Record<string, string>) : {};
  } catch {
    return {};
  }
};

const NOT_FOUND = "OpenCode was not found. Install the OpenCode desktop app or set its path in Settings.";
const OTHER_ENGINE = "This film's AI conversation cannot be continued (it began on the other engine, or the app stopped early). Press Run again to start a new one.";

async function finishOpenCode(d: EngineDeps, req: EngineRequest, runId: string, ws: Workspace, exit: Exit, state: OcState | null, problems: string[], startedAt: number, limitS: number): Promise<EngineResult> {
  const usage: EngineUsage = state?.usage ?? { inputTokens: 0, outputTokens: 0, costUsdEquiv: 0 };
  const turns = state?.steps ?? 0;
  const details: EngineRunDetails = { model: req.model?.slice(0, 80) ?? null, durationMs: Date.now() - startedAt, durationApiMs: null, toolCalls: state?.toolCalls ?? {} };
  const end = async (status: "failed" | "killed", message: string): Promise<EngineResult> => {
    await finishEngineRun(d.db, runId, { status, usage, turns, details, error: message });
    return { ok: false, limit: false, message, usage, turns };
  };
  if (exit.stopped) return end("killed", exit.stopped.slice(0, 500));
  if (exit.aborted) return end("killed", "The run was cancelled.");
  if (exit.timedOut) return end("killed", `The OpenCode run took longer than its ${Math.max(1, Math.round(limitS / 60))} min limit and was stopped.`);
  if (problems.length > 0) return end("failed", `The run broke its folder rules (${problems.slice(0, 3).join("; ")}).`);
  const error = state?.error;
  if (error && (error.type === "provider.free-limit" || error.status === 429)) {
    const resumeAt = new Date((d.now ?? (() => new Date()))().getTime() + (error.retryAfterMs ?? d.config.limitRetryS * 1000));
    await finishEngineRun(d.db, runId, { status: "limit", usage, turns, resumeAt, details });
    return { ok: false, limit: true, resumeAt, usage, turns };
  }
  if (error?.type === "provider.invalid-request") return end("failed", `OpenCode could not use the model ${req.model}: ${error.message.slice(0, 200).replace(/\.$/, "")}.`);
  if (error) return end("failed", `OpenCode stopped with an error (${error.type}).`);
  if (exit.tooMuch) return end("failed", "OpenCode wrote more than the app allows for one run, so the run was stopped. Press Run again.");
  // At its step limit OpenCode ends with a summary and "stop", so the count is what tells.
  if (turns >= d.config.maxTurns) return end("failed", "OpenCode used all its turns without finishing.");
  if (!state || exit.code !== 0 || state.lastReason !== "stop") return end("failed", "OpenCode was cut off before it finished (the app restarted, the computer slept, or it crashed). Press Run again.");
  await finishEngineRun(d.db, runId, { status: "succeeded", usage, turns, details });
  return { ok: true, text: state.text, usage, turns, workDir: ws.workDir };
}

export async function runEngine(d: EngineDeps, req: EngineRequest): Promise<EngineResult> {
  if (!d.config.enabled) return say("The new engine is switched off in Settings.");
  let started = await startEngineRun(d.db, { videoId: req.videoId, stageRunId: req.stageRunId, kind: req.kind });
  // A run marked running that this process is not driving was left by a crashed try (see closeStaleRunsOf): close it, try once more.
  if (!started.ok && (await closeStaleRunsOf(d.db, req.videoId, ACTIVE_RUNS)) > 0) {
    started = await startEngineRun(d.db, { videoId: req.videoId, stageRunId: req.stageRunId, kind: req.kind });
  }
  if (!started.ok) return say("Another engine run of this video is still going.");
  const runId = started.id;
  ACTIVE_RUNS.add(runId);
  let host: ToolsHost | null = null;
  try {
    const ws = await prepareWorkspace(d.root, req.videoId, d.seeds ?? {}, req.inputs ?? {}, { keep: req.keepWork });
    host = await startToolsHost({ runDir: ws.dir, tools: d.tools?.(ws) ?? [] });
    const before = await ws.snapshot();
    // OpenCode follows a link out of the folder (probed 2026-12-08), and the check after the run is too late for that.
    const link = [...before.entries].find(([, e]) => e.type === "link")?.[0];
    if (link) {
      const message = `The film folder holds a shortcut (${link}), so the run was not started.`;
      await finishEngineRun(d.db, runId, { status: "failed", error: message });
      return say(message);
    }
    if (req.runner === "opencode") {
      const refuse = async (message: string, extra: { noSession?: true } = {}): Promise<EngineResult> => {
        await finishEngineRun(d.db, runId, { status: "failed", error: message });
        return { ok: false, limit: false, message, ...extra };
      };
      const program = d.openCode;
      if (!program) return await refuse(NOT_FOUND);
      const sessions = await savedSessions(ws);
      const sessionId = req.session?.resume ? sessions[req.session.id] ?? null : null;
      if (req.session?.resume && !sessionId) return await refuse(OTHER_ENGINE, { noSession: true });
      // Empty home and config folders of its own, away from the run folder: anything OpenCode writes there is not the film's.
      const own = await mkdtemp(path.join(tmpdir(), "eng-oc-"));
      try {
        const homeDir = path.join(own, "home");
        const configDir = path.join(own, "config");
        await mkdir(homeDir);
        await mkdir(configDir);
        const model = req.model ?? "";
        const env = openCodeEnv({ base: d.env ?? process.env, program, homeDir, configDir, config: openCodeConfig({ maxTurns: d.config.maxTurns, server: host.server }) });
        let reader: ReturnType<typeof createOpenCodeReader> | null = null;
        const limitS = req.long ? d.config.longBuildTimeoutS : d.config.buildTimeoutS;
        const startedAt = Date.now();
        const exit = await launch(d, ws, openCodeArgs({ model, sessionId }), req.prompt, limitS * 1000, req.signal, req.stageRunId, req.watch, { bin: program.bin, env, model, read: (r) => { reader = r; } });
        const after = await ws.snapshot();
        await host.close();
        host = null;
        const state = (reader as ReturnType<typeof createOpenCodeReader> | null)?.state() ?? null;
        if (req.session && state?.sessionId) await writeFile(sessionFile(ws), JSON.stringify({ ...sessions, [req.session.id]: state.sessionId }), { mode: 0o600 });
        return await finishOpenCode(d, req, runId, ws, exit, state, checkAfterRun(before, after), startedAt, limitS);
      } finally {
        await rm(own, { recursive: true, force: true });
      }
    }
    const args = engineArgs(req.kind, { maxTurns: d.config.maxTurns, model: req.model, session: req.session, effort: req.effort, search: req.search, ...(host ? { mcpConfigPath: host.mcpConfigPath } : {}) });
    const limitS = req.long ? d.config.longBuildTimeoutS : d.config.buildTimeoutS;
    const exit = await launch(d, ws, args, req.prompt, limitS * 1000, req.signal, req.stageRunId, req.watch);
    const after = await ws.snapshot(); // before the host closes: closing removes its config file from the run folder
    await host?.close();
    host = null;
    const r = exit.result;
    const u = r?.usage as Record<string, unknown> | undefined;
    // A resumed session's total_cost_usd also holds its earlier runs, so a resumed run is priced from its own tokens.
    // A model without a price keeps the total: too high is safer than nothing for a limit.
    const ownUsd = req.session?.resume && u ? usdOf(exit.model ?? req.model ?? "", u) : null;
    const usage: EngineUsage = r ? {
      inputTokens: num(u?.input_tokens), outputTokens: num(u?.output_tokens), costUsdEquiv: ownUsd === null ? num(r?.total_cost_usd) : ownUsd + exit.searches * SEARCH_USD,
      ...(u && Object.hasOwn(u, "cache_read_input_tokens") ? { cacheReadTokens: num(u.cache_read_input_tokens) } : {}),
      ...(u && Object.hasOwn(u, "cache_creation_input_tokens") ? { cacheCreationTokens: num(u.cache_creation_input_tokens) } : {}),
    } : liveUsage(exit);
    const details: EngineRunDetails = { model: exit.model, durationMs: r && Object.hasOwn(r, "duration_ms") ? Math.round(num(r.duration_ms)) : null, durationApiMs: r && Object.hasOwn(r, "duration_api_ms") ? Math.round(num(r.duration_api_ms)) : null, toolCalls: exit.toolCalls };
    const turns = num(r?.num_turns);
    const end = async (status: "succeeded" | "failed" | "killed", message: string | null, ok?: EngineResult): Promise<EngineResult> => {
      await finishEngineRun(d.db, runId, { status, usage, turns, details, ...(message ? { error: message } : {}) });
      return ok ?? { ok: false, limit: false, message: message ?? "Claude Code stopped with an error.", usage, turns };
    };
    if (exit.stopped) return end("killed", exit.stopped.slice(0, 500));
    if (exit.aborted) return end("killed", "The run was cancelled.");
    if (exit.timedOut) return end("killed", `The Claude run took longer than its ${Math.max(1, Math.round(limitS / 60))} min limit and was stopped.`);
    const problems = checkAfterRun(before, after);
    if (problems.length > 0) return end("failed", `The run broke its folder rules (${problems.slice(0, 3).join("; ")}).`);
    const text = typeof r?.result === "string" ? r.result : "";
    if (r?.is_error === true) {
      const lim = parseLimit(text, (d.now ?? (() => new Date()))());
      if (lim.limit) {
        const now = (d.now ?? (() => new Date()))();
        const resumeAt = lim.resumeAt ?? new Date(now.getTime() + d.config.limitRetryS * 1000);
        await finishEngineRun(d.db, runId, { status: "limit", usage, turns, resumeAt, details });
        return { ok: false, limit: true, resumeAt, usage, turns };
      }
    }
    // Seen from the real CLI (2.1.332): resuming a session it never saved, or no longer has, answers with this, at no cost.
    if (req.session?.resume && r?.is_error === true && Array.isArray(r.errors) && r.errors.some((e) => typeof e === "string" && e.startsWith("No conversation found with session ID"))) {
      const message = "Claude had not saved this film's session. Press Run again to start a new one.";
      return end("failed", message, { ok: false, limit: false, message, noSession: true, usage, turns });
    }
    if (r?.is_error === true && isLoginProblem(text)) return end("failed", `${LOGIN_MESSAGE.replace(/\.$/, "")}, then run the step again.`);
    if (r?.subtype === "error_max_turns") return end("failed", "Claude used all its turns without finishing.");
    // No result line at all: Claude was cut off (app restart, laptop sleep, crash), not a Claude-side error. Say so, and that Run again is safe.
    if (!r && exit.tooMuch) return end("failed", "Claude wrote more than the app allows for one run, so the run was stopped. Press Run again; if it happens again, ask for a smaller step.");
    if (!r) return end("failed", "Claude Code was cut off before it finished (the app restarted, the computer slept, or it crashed). Press Run again.");
    if (r.is_error === true || r.subtype !== "success" || exit.code !== 0) return end("failed", "Claude Code stopped with an error.");
    return end("succeeded", null, { ok: true, text, usage, turns, workDir: ws.workDir });
  } catch {
    await finishEngineRun(d.db, runId, { status: "failed", error: "The engine run could not be set up." }).catch(() => undefined);
    return say("The engine run could not be set up.");
  } finally {
    ACTIVE_RUNS.delete(runId);
    await host?.close().catch(() => undefined);
  }
}
