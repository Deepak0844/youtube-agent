import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

// launchd unloads a service after `bootout` has already returned; a `bootstrap` in that gap fails with exit 5.
// Only the end of the installer is run here, with a launchctl that behaves that way.
const script = readFileSync("helper/mac/setup.sh", "utf8");
const service = script.slice(script.indexOf('launchctl bootout "gui/'));

function install(busy: number) {
  const dir = mkdtempSync(path.join(tmpdir(), "helper-setup-"));
  const fake = (name: string, body: string) => {
    writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(path.join(dir, name), 0o755);
  };
  writeFileSync(path.join(dir, "busy"), String(busy));
  // "busy" counts down how many more times the old service is still there when asked about it.
  fake("launchctl", `n=$(cat "${dir}/busy")
case "$1" in
  print) [ "$n" -gt 0 ] || exit 113; echo $((n - 1)) > "${dir}/busy" ;;
  bootstrap) if [ "$n" -gt 0 ]; then echo $((n - 1)) > "${dir}/busy"; echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; fi; echo started >> "${dir}/started" ;;
esac`);
  fake("sleep", "exit 0");
  const r = spawnSync("bash", ["-c", `set -euo pipefail\nPLIST=x\nfail() { echo "$*" >&2; exit 1; }\n${service}`], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, encoding: "utf8" });
  let started = "";
  try {
    started = readFileSync(path.join(dir, "started"), "utf8");
  } catch {
    // never started
  }
  rmSync(dir, { recursive: true, force: true });
  return { ...r, started };
}

describe.skipIf(process.platform === "win32")("installing the Mac helper over a running one", () => {
  it("waits for the old service to go, then starts the new one once", () => {
    const r = install(4);
    expect(r.status, r.stderr).toBe(0);
    expect(r.started).toBe("started\n");
    expect(r.stdout).toContain("render helper installed");
  });
  it("starts at once when nothing was running", () => {
    expect(install(0).started).toBe("started\n");
  });
  it("gives up with a plain message if the service never starts", () => {
    const r = install(10_000);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("the helper did not start");
    expect(r.stdout).not.toContain("render helper installed");
  });
});
