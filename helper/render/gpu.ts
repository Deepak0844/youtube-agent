import { execFile } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { Health } from "./server";

const run = promisify(execFile);
export const gpuOf = (renderer: string): "gpu" | "cpu" => (renderer && !/swiftshader|llvmpipe|software/i.test(renderer) ? "gpu" : "cpu");

/** What this computer can do: which chip headless Chrome draws with, and what is missing. Chrome is started once and the answer kept. */
export function healthProbe(kitDir: string, o: { now?: () => number; retryMs?: number } = {}): () => Promise<Health> {
  let kept: Health | null = null;
  // A check with something missing is kept for a few minutes too: the app asks every 30 s, and starting Chrome that often
  // would fight real renders for the graphics chip. Two asks at once share one check.
  let failed: { health: Health; at: number } | null = null;
  let going: Promise<Health> | null = null;
  const now = o.now ?? Date.now;
  const retryMs = o.retryMs ?? 5 * 60_000;
  const probe = async (): Promise<Health> => {
    const missing: string[] = [];
    const ffmpeg = await run("ffmpeg", ["-version"]).then((r) => Number(/^ffmpeg version n?(\d+)/.exec(r.stdout)?.[1] ?? 99), () => 0);
    if (ffmpeg < 7) missing.push("ffmpeg 7 or newer");
    let renderer = "";
    try {
      const kit = (p: string) => pathToFileURL(path.join(kitDir, p)).href;
      const { chromium } = (await import(kit("node_modules/playwright-core/index.mjs"))) as typeof import("playwright-core");
      const { ARGS } = (await import(kit("core/render/browser.mjs"))) as { ARGS: string[] };
      const browser = await chromium.launch({ args: ARGS, chromiumSandbox: true });
      try {
        const page = await browser.newPage();
        renderer = await page.evaluate(() => {
          const gl = document.createElement("canvas").getContext("webgl2");
          const info = gl?.getExtension("WEBGL_debug_renderer_info");
          return gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
        });
      } finally {
        await browser.close();
      }
    } catch {
      missing.push(`headless Chrome (run ${process.platform === "win32" ? "helper/windows/setup.ps1" : "helper/mac/setup.sh"} again)`);
    }
    return { gpu: gpuOf(renderer), renderer, missing };
  };
  return async () => {
    if (kept) return kept;
    if (failed && now() - failed.at < retryMs) return failed.health;
    going ??= probe().then((health) => {
      if (health.missing.length === 0) kept = health;
      else failed = { health, at: now() };
      return health;
    }).finally(() => { going = null; });
    return going;
  };
}
