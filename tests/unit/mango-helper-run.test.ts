import { describe, expect, it } from "vitest";
import { runTool } from "../../helper/render/run";

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// A tool that starts a child of its own (as the video tool starts ffmpeg) and never ends.
const FOREVER = `const c = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"]); console.log("child " + c.pid); setInterval(()=>{},1000);`;

describe("runTool", () => {
  it("passes lines on, gives the tool only a few settings and returns its exit code", async () => {
    const lines: string[] = [];
    process.env.SECRET_FOR_TEST = "x";
    const r = await runTool(["-e", `console.log(process.env.MANGO_LOCK + " " + (process.env.SECRET_FOR_TEST ?? "none")); console.error("e"); process.exit(3)`], { signal: new AbortController().signal, timeoutMs: 10_000, onLine: (l) => lines.push(l) });
    expect(r).toEqual({ code: 3, timedOut: false });
    expect(lines.sort()).toEqual(["e", "host none"]);
  });
  it.each(["time limit", "caller gone"])("kills the tool and what it started on %s", async (why) => {
    let child = 0;
    const ac = new AbortController();
    const r = await runTool(["-e", FOREVER], {
      signal: ac.signal, timeoutMs: why === "time limit" ? 1000 : 20_000,
      onLine: (l) => { const m = /^child (\d+)$/.exec(l); if (m) { child = Number(m[1]); if (why === "caller gone") ac.abort(); } },
    });
    expect(r.timedOut).toBe(why === "time limit");
    expect(child).toBeGreaterThan(0);
    await new Promise((res) => setTimeout(res, 200));
    expect(alive(child)).toBe(false);
  }, 20_000);
});
