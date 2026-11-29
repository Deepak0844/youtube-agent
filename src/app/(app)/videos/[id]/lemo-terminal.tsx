"use client";

import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";

/** The session's terminal. Output arrives as server-sent events (base64 bytes); keys are POSTed one request at a time, in order. */
export function LemoTerminal({ videoId }: { videoId: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let gone = false;
    let close = () => {};
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      if (gone || !box.current) return;
      const term = new Terminal({ fontSize: 13, fontFamily: "ui-monospace, Menlo, monospace", cursorBlink: true, screenReaderMode: true, scrollback: 5000 });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(box.current);
      const post = (what: "input" | "resize", body: object) => fetch(`/api/lemo/${videoId}/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
      let typed = "";
      let sending = false;
      const send = async () => {
        if (sending) return;
        sending = true;
        while (typed) {
          const data = typed;
          typed = "";
          await post("input", { data });
        }
        sending = false;
      };
      term.onData((d) => {
        typed += d;
        void send();
      });
      term.onResize(({ cols, rows }) => void post("resize", { cols, rows }));
      const resize = new ResizeObserver(() => fit.fit());
      resize.observe(box.current);
      fit.fit();
      void post("resize", { cols: term.cols, rows: term.rows });
      const events = new EventSource(`/api/lemo/${videoId}/output`);
      events.onopen = () => term.reset(); // every (re)connect replays the screen from the start
      events.onmessage = (e) => term.write(Uint8Array.from(atob(e.data as string), (c) => c.charCodeAt(0)));
      close = () => {
        events.close();
        resize.disconnect();
        term.dispose();
      };
    })();
    return () => {
      gone = true;
      close();
    };
  }, [videoId]);
  // The terminal draws its own dark screen in both themes, as a real one does.
  return <div ref={box} data-testid="lemo-terminal" aria-label="Claude Code session" className="h-[520px] min-w-0 overflow-hidden rounded-card border border-border bg-surface p-2" />;
}
