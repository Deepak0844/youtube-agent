import { describe, expect, it } from "vitest";
import { checkKeyShape, isServiceAccountJson, keyTestRequest, PROVIDERS } from "@/server/core/provider-keys";
import { generateKeyPairSync } from "node:crypto";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
export const saJson = (o: Record<string, unknown> = {}) => JSON.stringify({ type: "service_account", project_id: "my-video-project", client_email: "bot@my-video-project.iam.gserviceaccount.com", private_key: pem.privateKey, ...o });

describe("video key slots", () => {
  it("are listed under Video and have no free key test", () => {
    for (const id of ["seedance", "kling", "vertex"] as const) {
      expect(PROVIDERS.find((p) => p.id === id)?.role).toBe("Video");
      expect(keyTestRequest(id, "x")).toBeNull();
    }
  });
  it("seedance and kling take a visible 16+ character key and refuse spaces, short and empty", () => {
    for (const id of ["seedance", "kling"]) {
      expect(checkKeyShape(id, "  abcdefghijklmnop1234  ")).toEqual({ ok: true, value: "abcdefghijklmnop1234" });
      for (const bad of ["short", "has space inside the key 123", "", "   "]) expect(checkKeyShape(id, bad).ok).toBe(false);
    }
  });
  it("vertex takes a whole service-account file (longer than the usual cap) and refuses anything else, without echoing it", () => {
    const good = saJson();
    expect(good.length).toBeGreaterThan(400);
    expect(checkKeyShape("vertex", good).ok).toBe(true);
    for (const bad of [saJson({ type: "authorized_user" }), saJson({ private_key: "not a key" }), saJson({ project_id: "X Y" }), saJson({ client_email: "nope" }), "{not json}", "plain text", "{" + "x".repeat(7000) + "}"]) {
      const r = checkKeyShape("vertex", bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).not.toContain("BEGIN PRIVATE KEY");
    }
    expect(isServiceAccountJson("null")).toBe(false);
  });
});
