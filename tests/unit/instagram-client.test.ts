import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createInstagramClient, InstagramApiError, type MetaHttp } from "@/server/providers/instagram/client";

const TOKEN = "EAAtokenSECRETvalue123";
const fb = { igUserId: "17841", way: "facebook" as const, token: TOKEN };
const ig = { igUserId: "17841", way: "instagram" as const, token: TOKEN };

function recorder(replies: unknown[], status = 200) {
  const calls: { url: string; init?: RequestInit; opts?: { timeoutMs?: number } }[] = [];
  const http: MetaHttp = async (url, init, opts) => {
    calls.push({ url, init, opts });
    return new Response(JSON.stringify(replies.shift() ?? {}), { status, headers: { "content-type": "application/json" } });
  };
  return { http, calls };
}
const body = (init?: RequestInit) => new URLSearchParams(String(init?.body));
const auth = (init?: RequestInit) => new Headers(init?.headers).get("authorization");

describe("instagram client", () => {
  it("creates a resumable Reel container on graph.facebook.com for the facebook way", async () => {
    const r = recorder([{ id: "C1", uri: "https://rupload.facebook.com/ig-api-upload/v27.0/C1" }]);
    const out = await createInstagramClient(r.http).createContainer(fb, { caption: "hi #a", upload: "resumable", coverUrl: "https://x.trycloudflare.com/t/1" });
    expect(out).toEqual({ containerId: "C1", uploadUri: "https://rupload.facebook.com/ig-api-upload/v27.0/C1" });
    expect(r.calls[0]!.url).toBe("https://graph.facebook.com/v27.0/17841/media");
    const b = body(r.calls[0]!.init);
    expect(b.get("media_type")).toBe("REELS");
    expect(b.get("upload_type")).toBe("resumable");
    expect(b.get("caption")).toBe("hi #a");
    expect(b.get("cover_url")).toBe("https://x.trycloudflare.com/t/1");
    expect(b.get("video_url")).toBeNull();
    expect(auth(r.calls[0]!.init)).toBe(`Bearer ${TOKEN}`);
    expect(r.calls[0]!.url).not.toContain(TOKEN);
  });
  it("uses video_url on graph.instagram.com for the instagram way", async () => {
    const r = recorder([{ id: "C2" }]);
    await createInstagramClient(r.http).createContainer(ig, { caption: "c", videoUrl: "https://x.trycloudflare.com/t/0", thumbOffsetMs: 0 });
    expect(r.calls[0]!.url).toBe("https://graph.instagram.com/v27.0/17841/media");
    const b = body(r.calls[0]!.init);
    expect(b.get("video_url")).toBe("https://x.trycloudflare.com/t/0");
    expect(b.get("thumb_offset")).toBe("0");
    expect(b.get("upload_type")).toBeNull();
  });
  it("uploads the file to rupload with OAuth header, offset 0 and file_size, with a long timeout", async () => {
    const r = recorder([{ success: true }]);
    await createInstagramClient(r.http).uploadFile(fb, "https://rupload.facebook.com/ig-api-upload/v27.0/C1", Readable.from([Buffer.from("abc")]), 3, new AbortController().signal);
    const h = new Headers(r.calls[0]!.init?.headers);
    expect(r.calls[0]!.url).toBe("https://rupload.facebook.com/ig-api-upload/v27.0/C1");
    expect(h.get("authorization")).toBe(`OAuth ${TOKEN}`);
    expect(h.get("offset")).toBe("0");
    expect(h.get("file_size")).toBe("3");
    expect(r.calls[0]!.opts?.timeoutMs).toBeGreaterThanOrEqual(30 * 60_000);
  });
  it("refuses an upload address that is not rupload.facebook.com", async () => {
    const r = recorder([]);
    await expect(createInstagramClient(r.http).uploadFile(fb, "https://evil.example/x", Readable.from([]), 0, new AbortController().signal)).rejects.toThrow(/upload address/i);
    expect(r.calls).toHaveLength(0);
  });
  it("reads container status, publishes, gets the permalink and the limit left", async () => {
    const r = recorder([{ status_code: "ERROR", status: "Error: video too long" }, { id: "M1" }, { permalink: "https://www.instagram.com/reel/abc/" }, { data: [{ quota_usage: 3, config: { quota_total: 100 } }] }]);
    const c = createInstagramClient(r.http);
    expect(await c.containerStatus(fb, "C1")).toEqual({ status: "ERROR", message: "Error: video too long" });
    expect(await c.publish(fb, "C1")).toEqual({ mediaId: "M1" });
    expect(body(r.calls[1]!.init).get("creation_id")).toBe("C1");
    expect(r.calls[1]!.url).toBe("https://graph.facebook.com/v27.0/17841/media_publish");
    expect(await c.permalink(fb, "M1")).toBe("https://www.instagram.com/reel/abc/");
    expect(await c.publishLimitLeft(fb)).toBe(97);
  });
  it("turns a Meta error into a plain error with its code and never the token", async () => {
    const r = recorder([{ error: { message: `Invalid OAuth access token ${TOKEN}`, code: 190 } }], 400);
    const err = await createInstagramClient(r.http).publish(fb, "C1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstagramApiError);
    expect((err as InstagramApiError).code).toBe(190);
    expect((err as Error).message).not.toContain(TOKEN);
    expect((err as InstagramApiError).isAuth).toBe(true);
  });
  it("an unknown daily limit does not block posting", async () => {
    const r = recorder([{ data: [] }]);
    expect(await createInstagramClient(r.http).publishLimitLeft(fb)).toBeGreaterThan(0);
  });
});

