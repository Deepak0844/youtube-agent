import { describe, expect, it } from "vitest";
import { buildFacebookAuthUrl, buildInstagramAuthUrl, metaRedirectUri, parseIgProfile, parsePages } from "@/server/core/instagram-oauth";

describe("login addresses", () => {
  it("Facebook login asks for the publish scopes, state and redirect", () => {
    const u = new URL(buildFacebookAuthUrl({ appId: "1234567890", redirectUri: "http://localhost:3000/api/oauth/meta/callback", state: "S" }));
    expect(u.origin + u.pathname).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(u.searchParams.get("scope")).toBe("instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement,business_management");
    expect(JSON.parse(u.searchParams.get("extras") ?? "null")).toEqual({ setup: { channel: "IG_API_ONBOARDING" } });
    expect(u.searchParams.get("display")).toBe("page");
    expect(u.searchParams.get("state")).toBe("S");
    expect(u.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/oauth/meta/callback");
    expect(u.searchParams.get("response_type")).toBe("code");
  });
  it("Instagram login asks for the business scopes", () => {
    const u = new URL(buildInstagramAuthUrl({ appId: "9876543210", redirectUri: "http://localhost:3000/api/oauth/instagram/callback", state: "S" }));
    expect(u.origin + u.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(u.searchParams.get("scope")).toBe("instagram_business_basic,instagram_business_content_publish");
    expect(u.searchParams.get("client_id")).toBe("9876543210");
  });
  it("redirect addresses come from APP_URL", () => {
    expect(metaRedirectUri("http://localhost:3000", "facebook")).toEqual({ ok: true, uri: "http://localhost:3000/api/oauth/meta/callback" });
    expect(metaRedirectUri("http://localhost:3000", "instagram")).toEqual({ ok: true, uri: "http://localhost:3000/api/oauth/instagram/callback" });
    expect(metaRedirectUri("http://localhost:3000/x", "facebook").ok).toBe(false);
  });
});

describe("parsing Meta replies", () => {
  it("keeps only Pages that have a linked Instagram account", () => {
    const json = {
      data: [
        { id: "P1", access_token: "PT1", instagram_business_account: { id: "17841", username: "abc" } },
        { id: "P2", access_token: "PT2" },
        { id: "P3", instagram_business_account: { id: "1", username: "no_token" } },
      ],
    };
    expect(parsePages(json)).toEqual([{ pageId: "P1", pageToken: "PT1", igUserId: "17841", username: "abc" }]);
  });
  it("a strange reply gives no pages", () => {
    expect(parsePages(null)).toEqual([]);
    expect(parsePages({ data: "x" })).toEqual([]);
  });
  it("reads the Instagram profile user_id and username", () => {
    expect(parseIgProfile({ user_id: "17841", username: "abc", id: "app-scoped" })).toEqual({ igUserId: "17841", username: "abc" });
    expect(parseIgProfile({ username: "abc" })).toBeNull();
  });
});
