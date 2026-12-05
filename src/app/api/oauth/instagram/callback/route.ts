import { assertAllowedHost } from "@/lib/auth/origin";
import { requireOwnerApi } from "@/lib/auth/require-owner";
import { metaCallback } from "@/lib/instagram/meta-callback";

// Instagram login sends the owner back here with ?code=...&state=.... This path skips the proxy: host and session are checked here.
export async function GET(request: Request) {
  const bad = assertAllowedHost(request);
  if (bad) return bad;
  const owner = await requireOwnerApi(request);
  if (owner instanceof Response) return owner;
  return metaCallback(request, "instagram", owner);
}
