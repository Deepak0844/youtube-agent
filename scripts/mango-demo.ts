// Makes the test film twice, once through the render helper (graphics chip) and once in the processor container, and says
// how long each took. Needs: npm run mango:setup, image:mango-render, image:mango-sound. Output: .data/mango-demo/.
import { copyFileSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { buildEngineConfig } from "@/server/core/engine-config";
import type { StageContext } from "@/server/core/stage-handler";
import { helperFromEnv, mangoRenderer } from "@/server/mango/renderer";
import { createDockerRunner } from "@/server/providers/renderer/container-runner";
import { runChild } from "@/server/render/child";
import { healthProbe } from "../helper/render/gpu";
import { runTool } from "../helper/render/run";
import { createHelper } from "../helper/render/server";

async function main() {
  mkdirSync(".data/mango-demo", { recursive: true });
  const root = realpathSync(".data/mango-demo");
  const kitDir = path.resolve("engine-kit/mango");
  const token = randomBytes(24).toString("base64url");
  // A helper of its own for the demo, so nothing needs to be installed.
  const server = createHelper({ token, root, kitDir, run: runTool, health: healthProbe(kitDir) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const runner = createDockerRunner({ runChild: (s) => runChild(s) });
  try {
    for (const [name, id, helper] of [
      ["helper", "00000000-0000-7000-8000-000000000001", helperFromEnv({ RENDER_HELPER_URL: url, RENDER_HELPER_TOKEN: token })],
      ["container", "00000000-0000-7000-8000-000000000002", null],
    ] as const) {
      const film = path.join(root, "videos", id, "mango");
      const attemptDir = path.join(root, "videos", id, "attempt-1");
      rmSync(path.join(root, "videos", id), { recursive: true, force: true });
      mkdirSync(film, { recursive: true });
      mkdirSync(attemptDir, { recursive: true });
      for (const f of ["index.html", "mix.py"]) copyFileSync(path.join("tests/fixtures/mango-film", f), path.join(film, f));
      const ctx = {
        stage: { name: "render", videoId: id }, claim: { stageRunId: `demo-${name}`, fence: 1 }, signal: new AbortController().signal, attemptDir,
        config: buildEngineConfig(new Map()), log: () => undefined, progress: () => undefined,
      } as unknown as StageContext;
      const renderer = mangoRenderer({ root, helper, runner });
      const t = Date.now();
      await renderer.run(ctx, { videoId: id, size: "1080x1920", job: { kind: "events" } });
      const drawn = await renderer.run(ctx, { videoId: id, size: "1080x1920", job: { kind: "video", fps: 24, workers: 2 } });
      const drawS = (Date.now() - t) / 1000;
      const done = await renderer.finish(ctx, id, { fps: 24, grain: 2 });
      console.log(`${name}: drawn on ${drawn.where} in ${drawS.toFixed(1)} s, finished in ${((Date.now() - t) / 1000).toFixed(1)} s -> ${path.relative(process.cwd(), done.finalPath)}`);
    }
  } finally {
    server.close();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
