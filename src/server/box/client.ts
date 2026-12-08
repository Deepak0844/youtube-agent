import { tmpdir } from "node:os";
import { runChild } from "../render/child";
import { daemonLimits } from "../render/runner";
import { createBox } from "./box";
import type { Box, BoxResult } from "./plan";

// How the worker reaches the box: through the render service in compose (the worker has no Docker socket), else its own Docker.

export function boxClient(url: string, token: string): Box {
  const call = async (method: string, path: string, o: { body?: unknown; signal?: AbortSignal } = {}): Promise<Response> => {
    const res = await fetch(`${url.replace(/\/$/, "")}/v1/box${path}`, {
      method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(o.body !== undefined && { body: JSON.stringify(o.body) }), ...(o.signal && { signal: o.signal }),
    });
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "The box could not start: the render service refused.");
    return res;
  };
  return {
    async start(videoId, signal) { await call("POST", `/${videoId}`, { signal }); },
    async run(videoId, command, signal) {
      const text = await (await call("POST", `/${videoId}/exec`, { body: { command }, signal })).text();
      // Blank lines keep the connection alive while the command runs; the answer is the last line.
      const end = JSON.parse(text.trim().split("\n").at(-1) || "null") as (BoxResult & { error?: string }) | null;
      if (!end || end.error) throw new Error(end?.error ?? "The box stopped answering.");
      return end;
    },
    async hosts(videoId) { return (await (await call("GET", `/${videoId}/hosts`)).json()) as string[]; },
    async pause(videoId) { await call("POST", `/${videoId}/pause`); },
    async resume(videoId) { await call("POST", `/${videoId}/resume`); },
    async stop(videoId) { await call("DELETE", `/${videoId}`); },
    async sweep() { await call("DELETE", ""); },
  };
}

export function selectBox(env: Record<string, string | undefined>, root: string): Box {
  if (env.RENDER_RUNNER_URL && env.RENDER_RUNNER_TOKEN) return boxClient(env.RENDER_RUNNER_URL, env.RENDER_RUNNER_TOKEN);
  return createBox({
    root,
    mountRoot: env.RENDER_MOUNT_ROOT || root,
    cpus: async () => (await daemonLimits()).cpus,
    exec: async (args, o) => runChild({
      command: "docker", args, cwd: tmpdir(), envAllow: ["PATH", "HOME", "USERPROFILE", "SystemRoot", "DOCKER_HOST", "DOCKER_CONTEXT"],
      timeoutMs: o.timeoutMs, maxOutputBytes: o.maxOutputBytes, signal: o.signal ?? new AbortController().signal, stageRunId: "box", ...(o.onLine && { onLine: o.onLine }),
    }),
  });
}
