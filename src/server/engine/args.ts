// The Claude Code command line for the engine run kinds (ADR 0015). Probed against claude 2.1.207, and the film kind and
// session resume against 2.1.332 (2026-11-30: reads, greps and writes outside the folder denied, no shell). Claude starts INSIDE
// work/: its starting folder is trusted for reading (Read, Glob AND Grep), everything above it is denied in dontAsk mode (probed:
// a Grep of the starting folder read a file a Read(...) rule did not allow, so nothing secret may sit in the starting folder).
// Writes follow Edit(...) rules: allowed in ./** (build) or ./draft/** (research), denied for the read-only ./.claude (skills)
// and ./ref (brand, libraries, examples) and ./input (this run's own inputs: script, word times), with the after-run check
// as the backstop. No shell is
// offered or allowed in either kind; both runs get the app's tools server (MCP "engine"): a build run the drawing tools, a research run only the
// app's own web search and fetch (never Claude's own web tools). Both get the Skill tool so the read-only skills in .claude/skills load (probed). No --disable-slash-commands:
// it also switches skills off (probed). Claude Code's own bundled skills then appear too; they are instructions only, and
// everything they could do still goes through this run's tool list (no shell, no web in a build run, writes only in work/). Prompts go through stdin, never through these arguments.

export type EngineRunKind = "research" | "build" | "film";
/** A saved conversation: `resume` continues it, else it is started under this id. Only film runs save one. */
export interface EngineSession {
  id: string;
  resume: boolean;
}

const READ_ONLY = ["Edit(./.claude/**)", "Edit(./ref/**)", "Edit(./input/**)"];
const NEVER = ["Bash", "BashOutput", "KillShell", "Agent", "Task", "NotebookEdit", "SlashCommand", "TodoWrite"];

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function engineArgs(kind: EngineRunKind, o: { mcpConfigPath?: string; maxTurns: number; model?: string; session?: EngineSession; effort?: "medium" | "high"; search?: boolean }): string[] {
  if (o.search && kind !== "film") throw new Error("only a film run can be given web search");
  if (o.session && (kind !== "film" || !SESSION_ID.test(o.session.id))) throw new Error("bad engine session");
  const saved = o.session ? [o.session.resume ? "--resume" : "--session-id", o.session.id] : ["--no-session-persistence"];
  const base = ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "dontAsk", ...saved, "--setting-sources", "project", "--max-turns", String(o.maxTurns)];
  const model = [...(o.model && o.model !== "default" ? ["--model", o.model] : []), ...(o.effort ? ["--effort", o.effort] : [])];
  if (!o.mcpConfigPath) throw new Error(`a ${kind} run needs the engine tools server config`);
  // A film run (the video engine): the guides and style are plain files it reads; it acts only through the film tools. No
  // skills: the guides are all the instructions it gets.
  if (kind === "film") {
    return [
      ...base,
      // The rupee stop needs each reply's real output tokens as the run goes: only the partial stream has them (see run.ts).
      "--include-partial-messages",
      // Claude's own web search only for the film step that researches (like the terminal's). Never its page reader.
      "--tools", `Read,Glob,Grep,Write,Edit,${o.search ? "WebSearch," : ""}mcp__engine__*`,
      "--allowedTools", `Edit(./**),${o.search ? "WebSearch," : ""}mcp__engine__*`,
      "--disallowedTools", [...NEVER, "Skill", ...(o.search ? [] : ["WebSearch"]), "WebFetch", ...READ_ONLY].join(","),
      "--mcp-config", o.mcpConfigPath,
      "--strict-mcp-config",
      ...model,
    ];
  }
  if (kind === "research") {
    // Web only through the app's own tools (web_search, web_fetch: safeFetch rules, only URLs the search returned), never Claude's own web tools.
    return [
      ...base,
      "--tools", "Read,Glob,Grep,Write,Edit,Skill,mcp__engine__*",
      "--allowedTools", "Edit(./draft/**),Skill,mcp__engine__*",
      "--disallowedTools", [...NEVER, "WebSearch", "WebFetch", ...READ_ONLY].join(","),
      "--mcp-config", o.mcpConfigPath,
      "--strict-mcp-config",
      ...model,
    ];
  }
  return [
    ...base,
    "--tools", "Read,Glob,Grep,Write,Edit,Skill,mcp__engine__*",
    "--allowedTools", "Edit(./**),Skill,mcp__engine__*",
    "--disallowedTools", [...NEVER, "WebSearch", "WebFetch", ...READ_ONLY].join(","),
    "--mcp-config", o.mcpConfigPath,
    "--strict-mcp-config",
    ...model,
  ];
}
