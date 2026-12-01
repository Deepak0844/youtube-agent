import path from "node:path";

// SECURITY CONTROL: the one way Blender is started on code an AI wrote. There is no other way and no fallback.

export const BLENDER = "/Applications/Blender.app/Contents/MacOS/Blender";
export const RULES = path.resolve(import.meta.dirname, "../mac/blender.sb");

export interface SandboxArgs {
  blender: string;
  rules: string;
  /** The job's folder, as its real path: the only folder Blender may read and write besides its own and the system's. */
  box: string;
  /** The script to run, inside the box. */
  script: string;
  args: string[];
}

export function sandboxCommand(a: SandboxArgs): { cmd: string; args: string[]; env: Record<string, string> } {
  if (!path.isAbsolute(a.box) || !path.isAbsolute(a.script) || !a.script.startsWith(a.box + path.sep)) throw new Error("the box and its script must be absolute, the script inside the box");
  return {
    cmd: "/usr/bin/sandbox-exec",
    args: ["-D", `BOX=${a.box}`, "-f", a.rules, a.blender, "-b", "--factory-startup", "--python-exit-code", "1", "-P", a.script, "--", ...a.args],
    // Nothing of the helper's own environment (its token is in it) reaches Blender.
    env: { PATH: "/usr/bin:/bin", HOME: path.join(a.box, ".home"), TMPDIR: path.join(a.box, ".tmp") },
  };
}
