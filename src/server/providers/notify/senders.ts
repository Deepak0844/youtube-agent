import type { ChannelPort } from "@/server/db/notify";
import { checkWebhookUrl } from "@/server/core/notify-send";
import { safeFetch } from "@/server/net/safe-fetch";

/** POST {title,text,message} as JSON. safeFetch in indirect mode refuses private, loopback and metadata addresses (also after DNS) and does not follow redirects. */
export function createWebhookPort(url: string, sf: typeof safeFetch = safeFetch): ChannelPort {
  return {
    async send(msg) {
      if (checkWebhookUrl(url) !== null) throw new RangeError("webhook address refused");
      const res = await sf(
        url,
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: msg.title, text: msg.text, message: msg.message }) },
        { mode: "indirect", maxRedirects: 0, timeoutMs: 4000 },
      );
      await res.body?.cancel().catch(() => {});
      if (!res.ok) throw new Error(`webhook status ${res.status}`);
    },
  };
}
