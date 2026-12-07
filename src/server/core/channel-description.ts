import { cleanText } from "./ideas";

// A channel's description, read from YouTube (channels.list part=snippet). Untrusted text: cleaned and cut here, stored as data,
// and only ever put into a prompt inside a fenced DATA block.

export const DESCRIPTION_MAX = 5000;

/** The description of channel `channelId` from a channels.list reply; null when the reply has no such channel or no text field. */
export function parseChannelDescription(body: unknown, channelId: string): string | null {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return null;
  for (const it of items as Array<{ id?: unknown; snippet?: { description?: unknown } }>) {
    if (it?.id === channelId && typeof it.snippet?.description === "string") return cleanText(it.snippet.description.replace(/<[^>]*>/g, ""), DESCRIPTION_MAX);
  }
  return null;
}

export const channelDescriptionUrl = (channelId: string): string =>
  `https://www.googleapis.com/youtube/v3/channels?part=snippet,topicDetails,status&id=${encodeURIComponent(channelId)}`;

export interface ChannelFacts { topics: string[]; madeForKids: boolean | null }
/** YouTube's own topic labels (Wikipedia links, read as names) and "made for kids" mark, where the reply has them. */
export function parseChannelFacts(body: unknown, channelId: string): ChannelFacts {
  const items = (body as { items?: unknown } | null)?.items;
  const it = (Array.isArray(items) ? items : []).find((x) => (x as { id?: unknown })?.id === channelId) as { topicDetails?: { topicCategories?: unknown }; status?: { madeForKids?: unknown } } | undefined;
  const cats = Array.isArray(it?.topicDetails?.topicCategories) ? it.topicDetails.topicCategories : [];
  const topics = cats.flatMap((c) => (typeof c === "string" ? cleanText((c.split("/").pop() ?? "").replace(/_/g, " ").replace(/[<>]/g, ""), 60) : "") || []).slice(0, 10);
  return { topics, madeForKids: typeof it?.status?.madeForKids === "boolean" ? it.status.madeForKids : null };
}
