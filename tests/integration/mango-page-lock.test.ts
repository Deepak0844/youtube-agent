import { execFile } from "node:child_process";
import { createSocket } from "node:dgram";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// SECURITY CONTROL: the drawing page is code a model writes. It must reach nothing but its own film folder and the kit.
const KIT = path.resolve("engine-kit/mango");
const run = promisify(execFile);
// CI runners do not allow Chrome's own sandbox; on this computer it is on.
const env = { ...process.env, MANGO_LOCK: process.env.CI ? "container" : "host" };
const still = (dir: string) => run("node", [path.join(KIT, "core/render/still.mjs"), dir, "0", "--size", "640x360", "--out", path.join(dir, "s")], { env, timeout: 60_000 });

let root: string;
let other: Server;
let otherPort = 0;
const hits: string[] = [];
const udp = createSocket("udp4");
let udpPort = 0;
beforeAll(async () => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "mango-lock-")));
  other = createServer((q, r) => { hits.push(`http ${q.url}`); r.writeHead(200, { "access-control-allow-origin": "*" }); r.end("secret"); });
  other.on("upgrade", (q, s) => { hits.push(`upgrade ${q.url}`); s.destroy(); });
  await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
  otherPort = (other.address() as AddressInfo).port;
  udp.on("message", () => hits.push("udp"));
  await new Promise<void>((r) => udp.bind(0, "127.0.0.1", r));
  udpPort = udp.address().port;
}, 30_000);
afterAll(() => {
  other.close();
  udp.close();
  rmSync(root, { recursive: true, force: true });
});

const film = (name: string, script: string) => {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "index.html"), `<!doctype html><meta charset="utf-8"><body><script type="module">${script}\nwindow.render=()=>{};window.READY=true;</script>`);
  return dir;
};

describe("drawing page lock", () => {
  it("draws the test film", async () => {
    const dir = path.join(root, "ok");
    mkdirSync(dir);
    copyFileSync("tests/fixtures/mango-film/index.html", path.join(dir, "index.html"));
    await still(dir);
    expect(existsSync(path.join(dir, "s", "t_0.jpg"))).toBe(true);
  }, 90_000);

  it("cannot reach another program or the internet by fetch, socket, image, frame or WebRTC", async () => {
    const at = `127.0.0.1:${otherPort}`;
    const dir = film("hostile", `
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      fetch("http://${at}/fetch", { mode: "no-cors" }).catch(() => {});
      fetch("http://localhost:${otherPort}/localhost", { mode: "no-cors" }).catch(() => {});
      try { new WebSocket("ws://${at}/ws"); } catch {}
      new Image().src = "http://${at}/img";
      const f = document.createElement("iframe"); f.src = "http://${at}/frame"; document.body.append(f);
      try { const p = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${udpPort}" }] }); p.createDataChannel("x"); await p.setLocalDescription(await p.createOffer()); } catch {}
      await wait(2000);`);
    await still(dir).catch(() => undefined); // failing loudly is fine; reaching the other program is not
    expect(hits).toEqual([]);
  }, 90_000);

  it("does not serve a symlink that leaves the film folder", async () => {
    const dir = film("links", "");
    writeFileSync(path.join(root, "outside.txt"), "secret");
    symlinkSync(path.join(root, "outside.txt"), path.join(dir, "leak.txt"));
    const { pageURL, resolveRequest } = (await import(pathToFileURL(path.join(KIT, "core/render/serve.mjs")).href)) as {
      pageURL(root: string, port: number, dir: string): string;
      resolveRequest(root: string, url: string): { status?: number; path?: string };
    };
    pageURL(KIT, 1, dir); // mounts the film at /@film/
    expect(resolveRequest(KIT, "/@film/leak.txt")).toEqual({ status: 403 });
    expect(resolveRequest(KIT, "/@film/index.html").path).toBe(path.join(dir, "index.html"));
  });
});
