// SECURITY CONTROL: whether this computer may draw 3D films. Closed until the sandbox self-test has passed for exactly
// this Blender, this macOS and these rules; any change closes it again until the test passes once more.

export interface BlenderStatus {
  ok: boolean;
  version: string;
  /** Why not, in words the owner can act on; empty when ok. */
  reason: string;
}

export interface StatusDeps {
  platform: string;
  /** Blender's version, or null when it is not installed. */
  version(): Promise<string | null>;
  /** Changes whenever Blender, macOS or the rules do. */
  identity(): Promise<string>;
  selfTest(): Promise<{ ok: boolean; failures: string[] }>;
}

export function blenderStatus(d: StatusDeps): { current(): BlenderStatus; refresh(): Promise<void> } {
  let status: BlenderStatus = { ok: false, version: "", reason: "the 3D check has not run yet" };
  let tested = "";
  let running: Promise<void> | null = null;
  const no = (reason: string, version = "") => {
    status = { ok: false, version, reason };
  };
  const check = async () => {
    if (d.platform !== "darwin") return no("3D needs a Mac");
    const version = await d.version();
    if (version === null) return no("Blender is not installed in Applications");
    const [major = 0, minor = 0] = version.split(".").map(Number);
    if (major < 5 || (major === 5 && minor < 2)) return no(`Blender 5.2 or newer is needed (found ${version})`, version);
    const identity = `${version}\n${await d.identity()}`;
    if (identity === tested) return;
    no("the sandbox self-test is still running", version);
    const r = await d.selfTest();
    tested = identity;
    status = r.ok ? { ok: true, version, reason: "" } : { ok: false, version, reason: `the sandbox self-test failed (${r.failures.slice(0, 3).join("; ")})`.slice(0, 300) };
  };
  return {
    current: () => status,
    refresh: () => (running ??= check().catch(() => { tested = ""; no("the 3D check could not run", status.version); }).finally(() => { running = null; })),
  };
}
