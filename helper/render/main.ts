import path from "node:path";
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
createHelper({ token, root, kitDir, run: runTool, health: healthProbe(kitDir) }).listen(port, host, () => console.log(`render helper on ${host}:${port}`));
