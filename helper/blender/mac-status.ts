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
    const files = [RULES, path.join(import.meta.dirname, "probe.py"), path.join(import.meta.dirname, "selftest.ts"), path.join(import.meta.dirname, "sandbox.ts")];
    const hash = createHash("sha256").update(release()).update(String((await stat(BLENDER)).mtimeMs));
    for (const f of files) hash.update(await readFile(f));
    return hash.digest("hex");
  },
  selfTest: () => selfTest(),
};
