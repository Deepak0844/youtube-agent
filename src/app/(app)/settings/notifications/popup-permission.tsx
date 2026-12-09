"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/ui/primitives/button";

const read = () => ("Notification" in window ? Notification.permission : "unsupported");
const none = () => () => {};
const TEXT: Record<string, string> = {
  granted: "Popups are allowed in this browser. Keep an AI Studio tab open to get them.",
  denied: "This browser has blocked popups for AI Studio. Allow them from the icon next to the address, then reload.",
  default: "This browser has not been asked yet.",
  unsupported: "This browser cannot show popups.",
};

export function PopupPermission() {
  const initial = useSyncExternalStore(none, read, () => "default");
  const [asked, setAsked] = useState<string | null>(null);
  const state = asked ?? initial;
  const test = () => {
    const n = new Notification("AI Studio test", { body: "Click to come back to this screen." });
    n.onclick = () => {
      n.close();
      window.focus();
    };
  };
  return (
    <section aria-labelledby="popup-h" className="rounded-card border border-border bg-surface p-pad xl:col-span-2">
      <h2 id="popup-h" className="text-title font-semibold">Popups on this computer</h2>
      <p role="status" className="mt-1 text-small text-muted">{TEXT[state]}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        {state === "default" ? <Button type="button" onClick={() => void Notification.requestPermission().then(setAsked)}>Allow popups</Button> : null}
        {state === "granted" ? <Button type="button" variant="secondary" onClick={test}>Show a test popup</Button> : null}
      </div>
    </section>
  );
}
