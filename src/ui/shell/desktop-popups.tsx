"use client";

import { useEffect } from "react";
import { markReadOnOpenAction } from "@/app/_actions/notifications";
import type { BrowserPopup } from "@/server/core/notify-view";

const CURSOR = "yt-popup-after"; // shared by all tabs, so a message pops once

/** Desktop popups from the open tab (works on Mac, Windows and Linux). A click focuses this tab and opens the screen. */
export function DesktopPopups() {
  useEffect(() => {
    const check = async () => {
      if (!("Notification" in window) || Notification.permission !== "granted") return;
      const after = localStorage.getItem(CURSOR);
      const res = await fetch(`/api/notifications${after ? `?after=${after}` : ""}`);
      if (!res.ok) return;
      const { latest, popups } = (await res.json()) as { latest: string; popups: BrowserPopup[] };
      localStorage.setItem(CURSOR, latest);
      for (const p of popups) {
        const n = new Notification(p.title, { body: p.body, tag: `yt-${p.id}` });
        n.onclick = () => {
          n.close();
          window.focus();
          void markReadOnOpenAction(p.id)
            .catch(() => undefined)
            .finally(() => window.location.assign(p.href));
        };
      }
    };
    const run = () => void check().catch(() => undefined); // server restarting: try again next tick
    run();
    const timer = setInterval(run, 10_000);
    return () => clearInterval(timer);
  }, []);
  return null;
}
