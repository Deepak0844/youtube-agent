import path from "node:path";
import { drawCaptions } from "../blender/captions";
import { LIMITS, runBlenderJob } from "../blender/jobs";
import { macStatusDeps } from "../blender/mac-status";
import { BLENDER, RULES, sandboxCommand } from "../blender/sandbox";
import { blenderStatus } from "../blender/status";
import { healthProbe } from "./gpu";
import { runTool } from "./run";
import { createHelper } from "./server";

// Started by the service file of this computer (helper/mac, helper/linux, helper/windows). Reads the studio's .env.
const repo = path.resolve(import.meta.dirname, "../..");
process.loadEnvFile(path.join(repo, ".env"));
const token = process.env.RENDER_HELPER_TOKEN ?? "";
const root = process.env.HOST_STORAGE_ROOT ?? "";
if (!/^[A-Za-z0-9_-]{16,}$/.test(token) || !path.isAbsolute(root)) {
  console.error("RENDER_HELPER_TOKEN and HOST_STORAGE_ROOT must be set in .env (npm run compose:up writes them).");
  process.exit(1);
}
const kitDir = path.join(repo, "engine-kit", "mango");
// This computer only. Linux Docker cannot reach 127.0.0.1: set RENDER_HELPER_HOST to the Docker bridge address there.
const host = process.env.RENDER_HELPER_HOST ?? "127.0.0.1";
const port = Number(process.env.RENDER_HELPER_PORT ?? 4300);
// 3D films: closed until the sandbox self-test passes. It runs at start, and again when Blender, macOS or the rules change
// (looked at every ten minutes; a health request never waits for it).
const status = blenderStatus(macStatusDeps);
const checkBlender = () => void status.refresh().then(() => console.log(status.current().ok ? `3D ready (Blender ${status.current().version})` : `3D off: ${status.current().reason}`));
checkBlender();
setInterval(checkBlender, 10 * 60_000).unref();
const blender = {
  status: status.current,
  run: (filmDir: string, job: Parameters<typeof runBlenderJob>[2], o: Parameters<typeof runBlenderJob>[3]) => runBlenderJob({
    command: (box, script, args) => sandboxCommand({ blender: BLENDER, rules: RULES, box, script, args }),
    kitDir: path.join(repo, "engine-kit", "blender", "kit"),
    worldDir: path.join(repo, "engine-kit", "cartoon-world"),
    limits: LIMITS,
    captions: (texts, outDir) => drawCaptions(kitDir, texts, outDir),
  }, filmDir, job, o),
};
createHelper({ token, root, kitDir, run: runTool, health: healthProbe(kitDir), blender }).listen(port, host, () => console.log(`render helper on ${host}:${port}`));
