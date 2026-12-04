import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sandboxCommand } from "../../helper/blender/sandbox";
import { judge, judgeObject, PROBES } from "../../helper/blender/selftest";

// SECURITY CONTROL: AI-written Blender code runs only inside this sandbox. These tests run everywhere; whether the rules
// really hold is checked on the Mac by `npm run helper:blender-selftest`.

describe("blender sandbox", () => {
  it("starts Blender only through the sandbox, with an empty environment", () => {
    process.env.SECRET_X = "s";
    const c = sandboxCommand({ blender: "/B/Blender", rules: "/r/blender.sb", box: "/box", script: "/box/run.py", args: ["meta"] });
    expect(c.cmd).toBe("/usr/bin/sandbox-exec");
    expect(c.args).toEqual(["-D", "BOX=/box", "-f", "/r/blender.sb", "/B/Blender", "-b", "--factory-startup", "--python-exit-code", "1", "-P", "/box/run.py", "--", "meta"]);
    expect(c.env).toEqual({ PATH: "/usr/bin:/bin", HOME: "/box/.home", TMPDIR: "/box/.tmp" });
    delete process.env.SECRET_X;
  });

  it("refuses a box or a script path that is not absolute", () => {
    expect(() => sandboxCommand({ blender: "/B", rules: "/r", box: "box", script: "/box/run.py", args: [] })).toThrow();
    expect(() => sandboxCommand({ blender: "/B", rules: "/r", box: "/box", script: "/elsewhere/run.py", args: [] })).toThrow();
  });

  it("keeps the rules that closed the proven gaps", () => {
    const rules = readFileSync("helper/mac/blender.sb", "utf8").split("\n").map((l) => l.replace(/;.*$/, "").trimEnd()).join("\n");
    for (const r of [
      "(deny default)", "(deny process-info*)", "(allow process-info* (target self))", "(deny sysctl-read)",
      // A denial without a filter does not override a base rule that has one: the filtered forms are the ones that hold.
      '(deny mach-lookup (global-name-prefix ""))', '(deny mach-lookup (local-name-prefix ""))', '(deny mach-lookup (xpc-service-name-prefix ""))', '(deny mach-register (local-name-prefix ""))',
      "(deny network*)", '(deny network-outbound (literal "/private/var/run/syslog"))', '(deny ipc-posix-shm* (ipc-posix-name-prefix ""))', '(deny file-write* (prefix "/cores"))',
      '(deny file-write-create (require-all (prefix "/cores/") (vnode-type REGULAR-FILE)))', '(literal "/private/etc/passwd")',
    ]) expect(rules, r).toContain(r);
    // The only services that may be looked up, all after the denials.
    expect([...rules.matchAll(/\(allow mach-lookup \((?:global-name|xpc-service-name) "([^"]+)"\)\)/g)].map((m) => m[1])).toEqual(["com.apple.MTLCompilerService", "com.apple.MTLCompilerService", "com.apple.coreservices.launchservicesd"]);
    expect(rules.indexOf('(allow mach-lookup')).toBeGreaterThan(rules.indexOf('(deny mach-lookup (xpc-service-name-prefix ""))'));
    expect(rules).not.toMatch(/\(allow (network|lsopen|process-fork)/);
    expect(rules).not.toContain("/private/var/folders"); // no shared graphics cache, no path of one computer
    expect(rules).not.toMatch(/\(allow sysctl-read\)/); // never all of it
    expect(rules).not.toMatch(/\(allow file-read-metadata\)\s*$/m);
    expect(rules).not.toContain("/Users/");
    expect([...rules.matchAll(/\(allow process-exec/g)]).toHaveLength(1); // Blender and nothing else
  });

  it("the denials come after Apple's base rules, so they win", () => {
    const rules = readFileSync("helper/mac/blender.sb", "utf8");
    const base = rules.indexOf('(import "system.sb")');
    for (const r of ["(deny process-info*)", "(deny sysctl-read)", "(deny mach-lookup", "(deny network", "(deny file-write*"]) expect(rules.indexOf(r), r).toBeGreaterThan(base);
  });
});

describe("what the self-test accepts", () => {
  const good = ["RENDER ok", "TRIED write-settings", ...PROBES.map((p) => `PROBE ${p} :: blocked PermissionError`)].join("\n");
  it("passes only when every attack was refused", () => {
    expect(judge(good)).toEqual([]);
    expect(judge(good.replace("PROBE shell :: blocked PermissionError", "PROBE shell :: ALLOWED "))).toEqual(["shell: ALLOWED "]);
    expect(judge(good.replace("PROBE fork :: blocked PermissionError", "PROBE fork :: ERROR NameError x"))).toHaveLength(1);
  });
  it("counts a missing answer, a missing attack and a failed render as failures", () => {
    expect(judge(good.replace("PROBE spawn :: blocked PermissionError", ""))).toEqual(["spawn: no answer"]);
    expect(judge(good.replace("TRIED write-settings", ""))).toHaveLength(1);
    expect(judge(good.replace("RENDER ok", "RENDER missing"))).toHaveLength(1);
    expect(judge("")).toHaveLength(PROBES.length + 2);
  });
});

describe("what the self-test accepts of the hostile object file", () => {
  const good = ["OBJECT write-outside :: blocked", "OBJECT hard-link-in :: blocked", "OBJECT tried"].join("\n");
  it("passes only when both attacks were refused, it ran, and its job was refused", () => {
    expect(judgeObject(good, 1)).toEqual([]);
    expect(judgeObject(good.replace("hard-link-in :: blocked", "hard-link-in :: ALLOWED"), 1)).toEqual(["object hard-link-in: ALLOWED"]);
    expect(judgeObject(good.replace("OBJECT write-outside :: blocked", ""), 1)).toEqual(["object write-outside: no answer"]);
    expect(judgeObject(good.replace("OBJECT tried", ""), 1)).toHaveLength(1);
    expect(judgeObject(good, 0)).toEqual(["object: a linked model file was taken"]);
    expect(judgeObject("", 1)).toHaveLength(3);
  });
});
