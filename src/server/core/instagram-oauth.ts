// Pure helpers for connecting Instagram accounts (Facebook login or Instagram login). No IO, no network.
import { redirectUriFor } from "./google-app";
import { GRAPH_VERSION } from "./meta-app";

export const FACEBOOK_SCOPES = ["instagram_basic", "instagram_content_publish", "pages_show_list", "pages_read_engagement", "business_management"] as const;
export const INSTAGRAM_SCOPES = ["instagram_business_basic", "instagram_business_content_publish"] as const;
export const META_CALLBACK = { facebook: "/api/oauth/meta/callback", instagram: "/api/oauth/instagram/callback" } as const;
export type IgWay = keyof typeof META_CALLBACK;

/** The vault entry for one account's login key. */
export const igTokenSecretName = (igUserId: string) => `instagram.${igUserId}.token`;

export function metaRedirectUri(appUrl: string | undefined, way: IgWay): { ok: true; uri: string } | { ok: false; error: string } {
  const r = redirectUriFor(appUrl);
  return r.ok ? { ok: true, uri: new URL(r.uri).origin + META_CALLBACK[way] } : r;
}

/** Meta's Facebook Login for Business onboarding: the extras flag adds the "pick your Instagram account" step. */
export function buildFacebookAuthUrl(a: { appId: string; redirectUri: string; state: string }): string {
  const u = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
  u.search = new URLSearchParams({
    client_id: a.appId,
    redirect_uri: a.redirectUri,
    state: a.state,
    response_type: "code",
    display: "page",
    extras: JSON.stringify({ setup: { channel: "IG_API_ONBOARDING" } }),
    scope: FACEBOOK_SCOPES.join(","),
  }).toString();
  return u.toString();
}

export function buildInstagramAuthUrl(a: { appId: string; redirectUri: string; state: string }): string {
  const u = new URL("https://www.instagram.com/oauth/authorize");
  u.search = new URLSearchParams({ client_id: a.appId, redirect_uri: a.redirectUri, state: a.state, response_type: "code", scope: INSTAGRAM_SCOPES.join(",") }).toString();
  return u.toString();
}

export interface LinkedPage { pageId: string; pageToken: string; igUserId: string; username: string }
const str = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length < 4096 ? v : null);

/** /me/accounts: only Pages that carry a token AND a linked Instagram business account. */
export function parsePages(json: unknown): LinkedPage[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((p: Record<string, unknown>) => {
    const ig = p?.instagram_business_account as Record<string, unknown> | undefined;
    const pageId = str(p?.id), pageToken = str(p?.access_token), igUserId = str(ig?.id), username = str(ig?.username);
    return pageId && pageToken && igUserId && username ? [{ pageId, pageToken, igUserId, username }] : [];
  });
}

/** graph.instagram.com /me?fields=user_id,username. user_id is the id content publishing uses. */
export function parseIgProfile(json: unknown): { igUserId: string; username: string } | null {
  const j = json as Record<string, unknown> | null;
  const igUserId = str(j?.user_id) ?? (typeof j?.user_id === "number" ? String(j.user_id) : null);
  const username = str(j?.username);
  return igUserId && username ? { igUserId, username } : null;
}
