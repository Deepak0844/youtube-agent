import { beforeEach, describe, expect, it, vi } from "vitest";

// Keep and Remove for the owner's object library: only the owner, only from our own pages, only the names the latest
// film step made, and written down only when something changed.

const t = vi.hoisted(() => ({
  owner: vi.fn(), origin: vi.fn(), pool: vi.fn(), query: vi.fn(), keep: vi.fn(), remove: vi.fn(), audit: vi.fn(), refresh: vi.fn(),
}));
vi.mock("@/lib/auth/require-owner", () => ({ requireOwner: t.owner }));
vi.mock("@/lib/auth/action-origin", () => ({ assertActionOrigin: t.origin }));
vi.mock("@/server/db/pool", () => ({ getPool: () => (t.pool(), { query: t.query }) }));
vi.mock("@/server/db/audit", () => ({ recordAudit: t.audit }));
vi.mock("@/server/storage/model-library", () => ({ keepObject: t.keep, removeKept: t.remove }));
vi.mock("@/server/storage/paths", () => ({ storageRoot: () => "/store" }));
vi.mock("next/cache", () => ({ refresh: t.refresh }));

import { keepObjectAction, removeObjectAction } from "@/app/(app)/videos/[id]/object-actions";

const ID = "01890f3e-1111-7222-8333-123456789abc";
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const keep = (fields: Record<string, string> = { videoId: ID, name: "crane" }) => keepObjectAction({}, form(fields));
const remove = (fields: Record<string, string> = { name: "crane" }) => removeObjectAction({}, form(fields));

beforeEach(() => {
  vi.clearAllMocks();
  t.owner.mockResolvedValue({ sessionId: "s1" });
  t.origin.mockResolvedValue(null);
  t.query.mockResolvedValue({ rows: [{ status: "succeeded", result: { objects: ["crane"] } }] });
  t.keep.mockResolvedValue({ ok: true });
  t.remove.mockResolvedValue(true);
});

describe.each([["keep", keep], ["remove", remove]] as const)("%s", (_n, action) => {
  it("does nothing at all for someone who is not the owner", async () => {
    t.owner.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(action()).rejects.toThrow("NEXT_REDIRECT");
    for (const f of [t.pool, t.keep, t.remove, t.audit, t.refresh]) expect(f).not.toHaveBeenCalled();
  });
  it("does nothing for a request from another page", async () => {
    t.origin.mockResolvedValue("Not allowed.");
    expect(await action()).toEqual({ ok: false, message: "Not allowed." });
    for (const f of [t.pool, t.keep, t.remove, t.audit]) expect(f).not.toHaveBeenCalled();
  });
});

describe("keeping", () => {
  it("passes the names the latest film step made, and writes it down", async () => {
    expect(await keep()).toMatchObject({ ok: true });
    expect(t.keep).toHaveBeenCalledWith("/store", ID, "crane", ["crane"], expect.any(Function));
    expect(t.audit).toHaveBeenCalledWith(expect.anything(), "object.kept", { videoId: ID, name: "crane", sessionId: "s1" });
    expect(t.refresh).toHaveBeenCalled();
  });
  it("passes no names while the latest film step has not succeeded", async () => {
    t.query.mockResolvedValue({ rows: [{ status: "failed", result: { objects: ["crane"] } }] });
    await keep();
    expect(t.keep).toHaveBeenCalledWith("/store", ID, "crane", [], expect.any(Function));
  });
  it("can tell whether a newer film step has started since", async () => {
    t.query.mockResolvedValue({ rows: [{ id: "r1", status: "succeeded", result: { objects: ["crane"] } }] });
    await keep();
    const unchanged = t.keep.mock.calls[0]![4] as () => Promise<boolean>;
    expect(await unchanged()).toBe(true);
    t.query.mockResolvedValue({ rows: [{ id: "r2", status: "running", result: null }] });
    expect(await unchanged()).toBe(false);
  });
  it("says why when it is refused, and writes nothing down", async () => {
    t.keep.mockResolvedValue({ ok: false, error: "The name is taken." });
    expect(await keep()).toEqual({ ok: false, message: "The name is taken." });
    expect(t.audit).not.toHaveBeenCalled();
  });
  it.each([{ videoId: "x", name: "crane" }, { videoId: ID, name: "../crane" }, { videoId: ID }] as Array<Record<string, string>>)("refuses the form %o", async (fields) => {
    expect(await keep(fields)).toMatchObject({ ok: false });
    expect(t.keep).not.toHaveBeenCalled();
  });
});

describe("removing", () => {
  it("removes and writes it down", async () => {
    expect(await remove()).toMatchObject({ ok: true });
    expect(t.remove).toHaveBeenCalledWith("/store", "crane");
    expect(t.audit).toHaveBeenCalledWith(expect.anything(), "object.removed", { name: "crane", sessionId: "s1" });
  });
  it("says so when there is nothing of that name", async () => {
    t.remove.mockResolvedValue(false);
    expect(await remove()).toMatchObject({ ok: false });
    expect(t.audit).not.toHaveBeenCalled();
  });
  it("answers in words when the list cannot be read", async () => {
    t.remove.mockRejectedValue(new Error("bad json"));
    expect(await remove()).toMatchObject({ ok: false });
  });
  it("refuses a bad name", async () => {
    expect(await remove({ name: "../x" })).toMatchObject({ ok: false });
    expect(t.remove).not.toHaveBeenCalled();
  });
});
