import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { filmImageAliases } from "@/server/render/image-aliases";

// After a film image build: give it the names .env runs too (MANGO_RENDER_IMAGE / MANGO_SOUND_IMAGE), so an older name
// never keeps running an old image. Only names of images that exist are tagged.
const envFile = path.resolve(process.env.COMPOSE_ENV_FILE ?? ".env");
const text = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
for (const { built, alias } of filmImageAliases(text)) {
  if (spawnSync("docker", ["image", "inspect", built], { stdio: "ignore" }).status !== 0) continue;
  const ok = spawnSync("docker", ["tag", built, alias], { stdio: "inherit" }).status === 0;
  process.stdout.write(ok ? `Also tagged ${built} as ${alias} (the name .env runs).\n` : `Could not tag ${built} as ${alias}: the app may run an older image.\n`);
}
