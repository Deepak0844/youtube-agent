import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { release } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { BLENDER, RULES } from "./sandbox";
import { selfTest } from "./selftest";
import type { StatusDeps } from "./status";

// What status.ts asks of this Mac.
const exec = promisify(execFile);

export const macStatusDeps: StatusDeps = {
  platform: process.platform,
  // Blender's own version print: no script runs, so no sandbox is needed.
  version: () => exec(BLENDER, ["--factory-startup", "--version"], { timeout: 60_000 }).then((r) => /^Blender (\d+\.\d+\.\d+)/m.exec(r.stdout)?.[1] ?? null, () => null),
  async identity() {
    // Also what takes a model file out of a box and checks it: the self-test covers that way out too.
    const files = [RULES, ...["probe.py", "obj_escape.py", "selftest.ts", "sandbox.ts", "jobs.ts", "box.ts", "../../src/server/mango/model-file.ts", "../../engine-kit/blender/kit/run.py", "../../engine-kit/blender/kit/objects.py"].map((f) => path.join(import.meta.dirname, f))];
    const hash = createHash("sha256").update(release()).update(String((await stat(BLENDER)).mtimeMs));
    for (const f of files) hash.update(await readFile(f));
    return hash.digest("hex");
  },
  selfTest: () => selfTest(),
};
