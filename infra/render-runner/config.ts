import { mountRootProblem } from "../../src/server/render/render-job";
import { renderImageName } from "../../src/server/render/runner";

// What the service needs to start, read from its environment. Missing or unusable values stop it with one clear line: it never starts half-configured.
export interface RunnerConfig {
  token: string;
  image: string;
  hostRoot: string;
  root: string;
  port: number;
}

export function loadRunnerConfig(env: Record<string, string | undefined>): { ok: true; config: RunnerConfig } | { ok: false; error: string } {
  const need = (key: string): string | null => {
    const v = env[key]?.trim();
    return v ? v : null;
  };
  const token = need("RENDER_RUNNER_TOKEN");
  if (token === null) return { ok: false, error: "RENDER_RUNNER_TOKEN is not set." };
  if (!/^[A-Za-z0-9_-]{16,}$/.test(token)) return { ok: false, error: "RENDER_RUNNER_TOKEN may only use letters, digits, - and _ (at least 16 characters)." };
  // The film drawing image: also the one the data-folder probe runs in. Unset = its local build.
  let image: string;
  try {
    image = renderImageName({ RENDER_IMAGE: need("MANGO_RENDER_IMAGE") ?? undefined });
  } catch {
    return { ok: false, error: "MANGO_RENDER_IMAGE is not a valid image reference." };
  }
  // RENDER_MOUNT_ROOT is the data folder as Docker spells it (Windows needs a special form); without it, HOST_STORAGE_ROOT is used as is.
  const hostRoot = need("RENDER_MOUNT_ROOT") ?? need("HOST_STORAGE_ROOT");
  if (hostRoot === null) return { ok: false, error: "RENDER_MOUNT_ROOT (or HOST_STORAGE_ROOT) is not set." };
  const problem = mountRootProblem(hostRoot);
  if (problem !== null) return { ok: false, error: `RENDER_MOUNT_ROOT (or HOST_STORAGE_ROOT): ${problem}` };
  const portText = need("PORT");
  const port = portText === null ? 4100 : Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: "PORT is not a valid port." };
  return { ok: true, config: { token, image, hostRoot, root: need("STORAGE_ROOT") ?? "/data", port } };
}
