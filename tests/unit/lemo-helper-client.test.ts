import { describe, expect, it } from "vitest";
import { createLemoHelper, lemoHelperFromEnv, NO_HELPER } from "@/server/providers/lemo-helper";

const answering = (status: number, body: unknown, seen: Array<{ url: string; init?: RequestInit }> = []) =>
  createLemoHelper({ url: "http://helper", token: "sek", fetch: (async (url: string, init?: RequestInit) => (seen.push({ url, init }), Response.json(body, { status }))) as typeof fetch });
const request = { filmId: "f", prompt: "p", model: "m", effort: "medium", capUsd: 1, resume: false, voice: { url: "u", token: "t" } };

describe("lemo helper client", () => {
  it("sends the secret", async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    expect(await answering(201, { ok: true }, seen).start(request)).toEqual({ ok: true });
    expect(seen[0]!.url).toBe("http://helper/v1/sessions");
    expect(new Headers(seen[0]!.init!.headers).get("authorization")).toBe("Bearer sek");
  });
  it("says which film is running when busy", async () => {
    expect(await answering(409, { error: "busy", filmId: "other" }).start(request)).toEqual({ ok: false, busyWith: "other", message: "Another lemo film is running." });
  });
  it("says the helper is not running when it cannot be reached", async () => {
    const down = createLemoHelper({ url: "http://helper", token: "x", fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
    expect(await down.start(request)).toEqual({ ok: false, message: NO_HELPER });
    expect(await down.state("f")).toBeNull();
    expect(await down.health()).toBeNull();
    expect(NO_HELPER).toBe("The Mac helper is not running. Run helper/mac/setup.sh.");
  });
  it("is null without an address and secret", () => {
    expect(lemoHelperFromEnv({} as NodeJS.ProcessEnv)).toBeNull();
    expect(lemoHelperFromEnv({ LEMO_HELPER_URL: "http://h", LEMO_HELPER_TOKEN: "t" } as unknown as NodeJS.ProcessEnv)).not.toBeNull();
  });
});
