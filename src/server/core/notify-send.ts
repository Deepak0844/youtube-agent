// Pure helpers for the real notification senders (Doc 04 5). No IO.
import ipaddr from "ipaddr.js";
import { classifyAddress } from "@/server/core/net-policy";

/** null when the address may be saved; otherwise a fixed sentence. Literal private/loopback hosts are refused here; names are checked again when sending (safeFetch resolves them). */
export function checkWebhookUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return "That is not a web address."; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "Use an http or https address.";
  if (u.username || u.password) return "Put no username or password in the address.";
  const host = u.hostname.startsWith("[") ? u.hostname.slice(1, -1) : u.hostname;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return "Private and local addresses are not allowed.";
  const looksIp = ipaddr.isValid(host) || /^[0-9a-fx.]+$/i.test(host);
  if (looksIp && classifyAddress(host) !== "public") return "Private and local addresses are not allowed.";
  return null;
}
