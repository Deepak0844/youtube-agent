import type pg from "pg";
import type { NotifyPorts } from "@/server/db/notify";
import { getWebhookUrl } from "@/server/db/notify-settings";
import { createWebhookPort } from "@/server/providers/notify/senders";

/** The real channels for the worker. The webhook address is read fresh on every call, so a change on the settings page applies to the next message. */
export async function realNotifyPorts(db: pg.Pool): Promise<NotifyPorts> {
  let url = "";
  try { url = await getWebhookUrl(db); } catch { /* no address: the webhook channel counts as failed if it is switched on */ }
  // No desktop sender here: popups come from the owner's browser tab.
  return { channels: url ? { webhook: createWebhookPort(url) } : {} };
}
