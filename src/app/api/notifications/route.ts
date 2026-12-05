import { requireOwnerApi } from "@/lib/auth/require-owner";
import { browserPopups } from "@/server/core/notify-view";
import { getPool } from "@/server/db/pool";
import { listNotifications, loadNotifySettings } from "@/server/db/notify";

// Polled by the open tab for desktop popups. Without ?after= it only answers where "now" is, so old messages never pop.
export async function GET(request: Request) {
  const owner = await requireOwnerApi(request, { keepAlive: false }); // a poll is not the owner being there
  if (owner instanceof Response) return owner;
  const raw = new URL(request.url).searchParams.get("after");
  const db = getPool();
  const [rows, settings] = await Promise.all([listNotifications(db, { limit: 20 }), loadNotifySettings(db)]);
  const popups = raw !== null && /^\d{1,18}$/.test(raw) ? browserPopups(rows, settings, Number(raw)) : [];
  return Response.json({ latest: rows[0]?.id ?? "0", popups }, { headers: { "cache-control": "no-store" } });
}
