import { describe, expect, it } from "vitest";
import { blenderStatus, type StatusDeps } from "../../helper/blender/status";

// SECURITY CONTROL: 3D is available only after the sandbox self-test passed for this Blender, this macOS and these rules.

const deps = (over: Partial<StatusDeps> = {}): StatusDeps => ({ platform: "darwin", version: async () => "5.3.0", identity: async () => "a", selfTest: async () => ({ ok: true, failures: [] }), ...over });
const settled = async (s: ReturnType<typeof blenderStatus>) => { await s.refresh(); return s.current(); };

describe("is 3D available", () => {
  it("is not, until the self-test has passed", async () => {
    let finish!: () => void;
    const s = blenderStatus(deps({ selfTest: () => new Promise((r) => { finish = () => r({ ok: true, failures: [] }); }) }));
    expect(s.current()).toMatchObject({ ok: false });
    const running = s.refresh();
    await new Promise((r) => setTimeout(r, 10));
    expect(s.current()).toMatchObject({ ok: false, reason: expect.stringMatching(/still running/) });
    finish();
    await running;
    expect(s.current()).toEqual({ ok: true, version: "5.3.0", reason: "" });
  });
  it("is not on another system, without Blender, or with an old one, and never runs the self-test then", async () => {
    let tested = 0;
    const count = async () => { tested++; return { ok: true, failures: [] }; };
    expect(await settled(blenderStatus(deps({ platform: "linux", selfTest: count })))).toMatchObject({ ok: false, reason: "3D needs a Mac" });
    expect(await settled(blenderStatus(deps({ version: async () => null, selfTest: count })))).toMatchObject({ ok: false, reason: expect.stringMatching(/not installed/) });
    expect(await settled(blenderStatus(deps({ version: async () => "5.1.4", selfTest: count })))).toMatchObject({ ok: false, reason: expect.stringMatching(/5\.2 or newer/) });
    expect(tested).toBe(0);
  });
  it("is not when the self-test fails or breaks, and says which attack was not refused", async () => {
    expect(await settled(blenderStatus(deps({ selfTest: async () => ({ ok: false, failures: ["shell: ALLOWED"] }) })))).toMatchObject({ ok: false, reason: expect.stringMatching(/shell: ALLOWED/) });
    expect(await settled(blenderStatus(deps({ selfTest: async () => { throw new Error("x"); } })))).toMatchObject({ ok: false });
  });
  it("tests again only when Blender, macOS or the rules change, and is off while it does", async () => {
    let id = "a";
    let tested = 0;
    let pass = true;
    const s = blenderStatus(deps({ identity: async () => id, selfTest: async () => { tested++; return { ok: pass, failures: pass ? [] : ["fork: ALLOWED"] }; } }));
    await s.refresh();
    await s.refresh();
    expect(tested).toBe(1);
    id = "b";
    pass = false;
    await s.refresh();
    expect(tested).toBe(2);
    expect(s.current().ok).toBe(false);
  });
});
