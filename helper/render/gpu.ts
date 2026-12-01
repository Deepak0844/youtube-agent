import { execFile } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { Health } from "./server";

const run = promisify(execFile);
export const gpuOf = (renderer: string): "gpu" | "cpu" => (renderer && !/swiftshader|llvmpipe|software/i.test(renderer) ? "gpu" : "cpu");

/** What this computer can do: which chip headless Chrome draws with, and what is missing. Chrome is started once and the answer kept. */
export function healthProbe(kitDir: string): () => Promise<Health> {
  let kept: Health | null = null;
  return async () => {
    if (kept) return kept;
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
    const health = { gpu: gpuOf(renderer), renderer, missing };
    if (missing.length === 0) kept = health;
    return health;
  };
}
