import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The Windows helper scripts cannot run here (no Windows). This pins what they must do, so a later edit cannot quietly drop a step.
describe("helper/windows scripts", () => {
  const setup = readFileSync("helper/windows/setup.ps1", "utf8");
  it("setup checks its tools, installs the drawing tools and Chrome, and registers the start-at-login task", () => {
    for (const part of ["ffmpeg", "RENDER_HELPER_TOKEN", "mango:setup", "chromium-headless-shell", "Register-ScheduledTask", "aistudio-render", "-AtLogOn", "helper\\render\\main.ts"]) {
      expect(setup, part).toContain(part);
    }
    expect(setup).toMatch(/Node 22/);
    expect(setup).toMatch(/\$ErrorActionPreference\s*=\s*"Stop"/);
  });
  it("uninstall stops and removes the task", () => {
    const un = readFileSync("helper/windows/uninstall.ps1", "utf8");
    expect(un).toContain("Stop-ScheduledTask");
    expect(un).toContain("Unregister-ScheduledTask");
  });
  it("package.json has the two commands, and the old untested script is gone", () => {
    const scripts = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts;
    expect(scripts["helper:install:windows"]).toContain("helper/windows/setup.ps1");
    expect(scripts["helper:uninstall:windows"]).toContain("helper/windows/uninstall.ps1");
    expect(existsSync("helper/windows/install-task.ps1")).toBe(false);
  });
});
