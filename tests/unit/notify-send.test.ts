import { describe, expect, it, vi } from "vitest";
import { checkWebhookUrl } from "@/server/core/notify-send";
import { createWebhookPort } from "@/server/providers/notify/senders";
import { BlockedAddressError } from "@/server/net/safe-fetch";

describe("webhook address check", () => {
  it.each(["http://127.0.0.1/x", "http://localhost:8080/h", "https://192.168.1.5/h", "http://169.254.169.254/", "http://[::1]/h", "http://2130706433/", "ftp://example.com/x", "https://u:p@example.com/x", "not a url", "http://box.local/h"])("refuses %s", (u) => {
    expect(checkWebhookUrl(u)).not.toBeNull();
  });
  it("accepts a public https address", () => {
    expect(checkWebhookUrl("https://hooks.example.com/services/abc")).toBeNull();
  });
});

describe("webhook port", () => {
  const msg = { title: "T", text: "x", message: "T: x" };
  it("POSTs the JSON body through safeFetch in indirect mode", async () => {
    const sf = vi.fn(async () => new Response("ok", { status: 200 }));
    await createWebhookPort("https://hooks.example.com/a", sf as never).send(msg);
    const [url, init, opts] = sf.mock.calls[0] as unknown as [string, RequestInit, { mode: string }];
    expect(url).toBe("https://hooks.example.com/a");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual(msg);
    expect(opts.mode).toBe("indirect");
  });
  it("refuses a private address without sending, and surfaces a blocked resolve and a bad status", async () => {
    const sf = vi.fn();
    await expect(createWebhookPort("http://10.0.0.5/h", sf as never).send(msg)).rejects.toThrow();
    expect(sf).not.toHaveBeenCalled();
    const blocked = vi.fn(async () => { throw new BlockedAddressError("10.0.0.5", "private"); });
    await expect(createWebhookPort("https://sneaky.example.com/h", blocked as never).send(msg)).rejects.toThrow(BlockedAddressError);
    const bad = vi.fn(async () => new Response("no", { status: 500 }));
    await expect(createWebhookPort("https://hooks.example.com/a", bad as never).send(msg)).rejects.toThrow("500");
  });
});
