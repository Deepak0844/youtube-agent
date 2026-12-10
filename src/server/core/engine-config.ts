import { isOpen3d, type FilmStyle } from "./film-form";
import { SETTINGS, parseSetting, type SettingKey } from "./settings-registry";

export interface QaTrack {
  width: number;
  height: number;
  minS: number;
  maxS: number;
}
export interface EngineConfig {
  retryAttempts: number;
  retryBackoffSeconds: readonly number[];
  timeoutStageS: number;
  timeoutAuthorS: number;
  timeoutLiveS: number;
  leaseS: number;
  heartbeatS: number;
  logCapBytes: number;
  cheapTextRunBudgetMicroUsd: number;
  breaker: { threshold: number; cooldownS: number; stages: readonly string[] };
  uploadsConcurrent: number;
  qa: { short: QaTrack; long: QaTrack; meanDbMin: number; peakDbMax: number; loopDiffMax: number; durationToleranceS: number };
  film3dRenderTimeoutS: number;
  render: { timeoutS: number; cpus: number; memoryMb: number; pids: number };
  /** The new video engine (ADR 0015). */
  engine: { enabled: boolean; buildTimeoutS: number; longBuildTimeoutS: number; maxTurns: number; limitRetryS: number; model: "sonnet" | "opus"; researchRunner: Runner; buildRunner: Runner; openCodeResearchModel: string; openCodeBuildModel: string; openCodePath: string };
}

export type Runner = "claude_code" | "opencode";
const CLAUDE_MODELS = { sonnet: "claude-sonnet-5-5", opus: "claude-opus-5-5" } as const;

/** The program and model of one film step: "treatment" (research, script, translation) or a drawing step. */
export function engineFor(e: EngineConfig["engine"], step: string, style?: FilmStyle): { runner: Runner; model: string } {
  const research = step === "treatment";
  const runner = research ? e.researchRunner : e.buildRunner;
  const claudeModel = !research && isOpen3d(style) ? CLAUDE_MODELS.opus : CLAUDE_MODELS[e.model];
  return { runner, model: runner === "opencode" ? (research ? e.openCodeResearchModel : e.openCodeBuildModel) : claudeModel };
}

export const ENGINE_KEYS = (Object.keys(SETTINGS) as SettingKey[]).filter((k) => /^(engine|breaker|qa|render)\./.test(k) || k === "uploads.concurrent");

/**
 * Builds the config from stored values. A key with no stored value uses its default; a stored value that is invalid
 * THROWS (a corrupt cap must stop the engine, not silently become the default).
 */
export function buildEngineConfig(stored: ReadonlyMap<string, unknown>): EngineConfig {
  const get = <T>(key: SettingKey): T => {
    if (!stored.has(key)) return SETTINGS[key].default as T;
    try {
      return parseSetting(key, stored.get(key)) as T;
    } catch (err) {
      throw new Error(`invalid stored setting ${key}: ${(err as Error).message}`);
    }
  };
  const c: EngineConfig = {
    retryAttempts: get("engine.retry_attempts"),
    retryBackoffSeconds: get("engine.retry_backoff_seconds"),
    timeoutStageS: get("engine.timeout_stage_s"),
    timeoutAuthorS: get("engine.timeout_author_s"),
    timeoutLiveS: get("engine.timeout_live_s"),
    leaseS: get("engine.lease_s"),
    heartbeatS: get("engine.heartbeat_s"),
    logCapBytes: get("engine.log_cap_bytes"),
    cheapTextRunBudgetMicroUsd: get("engine.cheap_text_run_budget_micro_usd"),
    breaker: { threshold: get("breaker.threshold"), cooldownS: get("breaker.cooldown_s"), stages: get("breaker.stages") },
    uploadsConcurrent: get("uploads.concurrent"),
    qa: {
      short: { width: get("qa.width"), height: get("qa.height"), minS: get("qa.min_s"), maxS: get("qa.max_s") },
      long: { width: get("qa.long_width"), height: get("qa.long_height"), minS: get("qa.long_min_s"), maxS: get("qa.long_max_s") },
      meanDbMin: get("qa.mean_db_min"),
      peakDbMax: get("qa.peak_db_max"),
      loopDiffMax: get("qa.loop_diff_max"),
      durationToleranceS: get("qa.duration_tolerance_s"),
    },
    film3dRenderTimeoutS: get("engine.film3d_render_timeout_s"),
    render: { timeoutS: get("render.timeout_s"), cpus: get("render.cpus"), memoryMb: get("render.memory_mb"), pids: get("render.pids") },
    engine: { enabled: get("engine.enabled"), buildTimeoutS: get("engine.build_timeout_s"), longBuildTimeoutS: get("engine.long_build_timeout_s"), maxTurns: get("engine.max_turns"), limitRetryS: get("engine.limit_retry_s"), model: get("engine.model"), researchRunner: get("engine.research_runner"), buildRunner: get("engine.build_runner"), openCodeResearchModel: get("engine.opencode_research_model"), openCodeBuildModel: get("engine.opencode_build_model"), openCodePath: get("engine.opencode_path") },
  };
  // Same cross-checks as the old config.py validate().
  if (c.leaseS <= c.heartbeatS * 2) throw new Error("engine.lease_s must be more than twice engine.heartbeat_s");
  if (c.retryBackoffSeconds.length < c.retryAttempts - 1) throw new Error("engine.retry_backoff_seconds needs one entry per retry (attempts - 1)");
  if (c.qa.short.minS > c.qa.short.maxS || c.qa.long.minS > c.qa.long.maxS) throw new Error("qa min seconds must not exceed max seconds");
  return c;
}

/** Seconds a step may run. With the engine on, a film's render step gets two AI runs and two renders. The script step done by the engine gets the engine's run limit plus 5 minutes to check and save. The code-scene step done by the engine (engine.enabled) gets the longer of the engine's two build limits (a long video draws every chapter in this one step) plus 15 minutes for the final render, never less than the stage limit. */
export function stageTimeoutS(config: EngineConfig, stageName: string, o: { film3d?: boolean } = {}): number {
  // A 3D film draws frame by frame for hours (up to two renders at the renderer's 3 h stop, plus the AI's build and fix).
  if (stageName === "render" && o.film3d && config.engine.enabled) return Math.max(config.timeoutStageS, config.film3dRenderTimeoutS);
  if (stageName === "tsx_author" && config.engine.enabled) return Math.max(config.timeoutStageS, Math.max(config.engine.buildTimeoutS, config.engine.longBuildTimeoutS) + 900);
  // Making a Mango film: the build and fix runs, and a render after each.
  if (stageName === "render" && config.engine.enabled) return Math.max(config.timeoutStageS, 2 * config.engine.buildTimeoutS + 2 * config.render.timeoutS);
  // A 3D film's test pictures: the voice, then up to two AI runs (look + redraw) and two review passes.
  if (stageName === "look" && config.engine.enabled) return Math.max(config.timeoutStageS, (o.film3d ? 2 : 1) * config.engine.buildTimeoutS + 900);
  if (stageName === "draft" && config.engine.enabled) return Math.max(config.timeoutStageS, config.engine.buildTimeoutS + 300);
  return config.timeoutStageS;
}
