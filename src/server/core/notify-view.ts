// How one bell notification is shown (UI redesign): its group (for the icon and colour), the step in words, and where a
// click goes. Needs-you events open the queue item; everything else opens the video.
import { decideDelivery, isNotifyEvent, localMinutes, NOTIFY_EVENTS, type NotifyGroup, type NotifySettings } from "./notify";
import { STAGE_LABELS } from "./video-page-view";

export interface BellRow {
  id: string;
  at: Date;
  event: string;
  videoId: string | null;
  title: string;
  text: string | null;
  readAt: Date | null;
}
export interface BellItem {
  group: NotifyGroup;
  title: string;
  detail: string | null;
  href: string | null;
  unread: boolean;
}

export function bellItem(r: BellRow): BellItem {
  const group: NotifyGroup = isNotifyEvent(r.event) ? NOTIFY_EVENTS[r.event].group : "problems";
  const step = r.text !== null && Object.hasOwn(STAGE_LABELS, r.text) ? STAGE_LABELS[r.text as keyof typeof STAGE_LABELS] : null;
  const detail = r.text === null || r.text === "" ? null : step ? `Step: ${step}` : r.text;
  const href = r.videoId === null ? null : group === "needs_you" ? `/queue?item=${encodeURIComponent(r.videoId)}` : `/videos/${r.videoId}`;
  return { group, title: r.title, detail, href, unread: r.readAt === null };
}

export interface BrowserPopup {
  id: string;
  title: string;
  body: string;
  /** The screen a click opens. */
  href: string;
}

/** The messages after `after` that the open tab should pop up, oldest first: unread, and "Popup" on for that event (master switch and quiet hours included). */
export function browserPopups(rows: BellRow[], settings: NotifySettings, after: number): BrowserPopup[] {
  return rows
    .filter((r) => Number(r.id) > after && r.readAt === null && isNotifyEvent(r.event))
    .filter((r) => isNotifyEvent(r.event) && decideDelivery(r.event, settings, localMinutes(r.at, settings.quietHours.tz)).some((d) => d.channel === "desktop" && d.deliver))
    .map((r) => {
      const b = bellItem(r);
      return { id: r.id, title: b.title, body: b.detail ?? "", href: b.href ?? "/" };
    })
    .reverse();
}
