import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDockerUp } from "../support/infra";
import { createInternalNetwork, docker, dockerOk, removeLabelled, runIn, startContainer, TEST_LABEL } from "../support/docker";

// The two switches the film box's gatekeeper turns on: IPv4 only, and a cap on all traffic.
//   client --(client net, internal)--> proxy --(an internal 11.x net that classifies as public)--> stand-in site

const RUN = randomBytes(4).toString("hex");
const LABEL = `${TEST_LABEL}=egressbox-${RUN}`;
const IMAGE = "aistudio-egress-proxy:dev";
const NODE = "node:22-alpine";
const CLIENT_NET = `yt-boxc-${RUN}`;
const SITE_NET = `yt-boxs-${RUN}`;
const TOKEN = randomBytes(32).toString("hex");
const BIG = 200_000;

const SITE = `require("http").createServer((q, r) => r.end(q.url === "/big" ? "x".repeat(${BIG}) : "small")).listen(80, () => console.log("READY"));`;
// One GET through the proxy; prints {status, bytes, body}.
const CLIENT = `
const http = require("http");
const [host, path] = process.env.GET.split(" ");
const req = http.request({ host: process.env.PROXY, port: 3128, path: "http://" + host + path, headers: { host }, timeout: 8000 });
req.on("response", (res) => {
  let body = "";
  res.on("data", (d) => { body += d; });
  const done = () => { console.log(JSON.stringify({ status: res.statusCode, bytes: body.length, body: body.slice(0, 100) })); process.exit(0); };
  res.on("end", done); res.on("error", done); res.on("aborted", done);
});
req.on("error", (e) => { console.log(JSON.stringify({ error: e.code || e.message })); process.exit(0); });
req.on("timeout", () => req.destroy(new Error("timeout")));
req.end();`;

const get = async (proxy: string, host: string, path = "/") => {
  const r = await runIn(CLIENT_NET, NODE, ["node", "-e", CLIENT], { PROXY: proxy, GET: `${host} ${path}` }, { label: LABEL });
  return JSON.parse(r.stdout) as { status?: number; bytes?: number; body?: string; error?: string };
};

async function waitLog(id: string, word: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if ((await docker(["logs", id])).stdout.includes(word)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${id} never said ${word}`);
}

describe("the egress proxy's box switches", () => {
  let siteIp = "";

  beforeAll(async () => {
    await assertDockerUp();
    await dockerOk(["build", "-q", "-f", "infra/Dockerfile.egress-proxy", "-t", IMAGE, "."], 600_000);
    await createInternalNetwork(CLIENT_NET, { label: LABEL });
    const third = randomInt(1, 250);
    siteIp = `11.${third}.7.10`;
    await createInternalNetwork(SITE_NET, { subnet: `11.${third}.7.0/24`, label: LABEL });
    const site = await startContainer({ name: `yt-boxsite-${RUN}`, image: NODE, label: LABEL, unprivileged: false, networks: [{ network: SITE_NET }], extraArgs: ["--ip", siteIp], command: ["node", "-e", SITE] });
    await waitLog(site, "READY");
    const env = { NODE_ENV: "test", PROXY_TEST_TOKEN: TOKEN, RESOLVE_OVERRIDE: `v6only.test=2606:4700::1111,both.test=2606:4700::1111,both.test=${siteIp},site.test=${siteIp}` };
    for (const [alias, extra] of [["v4", { EGRESS_IPV4_ONLY: "1" }], ["capped", { EGRESS_MAX_BYTES: "1000" }]] as const) {
      const id = await startContainer({ name: `yt-boxp-${alias}-${RUN}`, image: IMAGE, label: LABEL, env: { ...env, ...extra }, networks: [{ network: CLIENT_NET, alias }, { network: SITE_NET }] });
      await waitLog(id, "listening");
    }
  }, 600_000);

  afterAll(() => removeLabelled(LABEL));

  it("with IPv4 only, refuses a name that has only an IPv6 address", async () => {
    expect(await get("v4", "v6only.test")).toMatchObject({ status: 403, body: "blocked: ipv6" });
  });

  it("with IPv4 only, still reaches a name that has both, over IPv4", async () => {
    expect(await get("v4", "both.test")).toMatchObject({ status: 200, body: "small" });
  });

  it("cuts a transfer at the traffic cap, then refuses everything", async () => {
    const big = await get("capped", "site.test", "/big");
    expect(big.bytes ?? 0).toBeLessThan(BIG);
    expect(await get("capped", "site.test")).toMatchObject({ status: 403, body: "blocked: traffic limit" });
  });

  it("logs a host once per outcome, so a loop cannot fill the log", async () => {
    await get("capped", "site.test");
    await get("capped", "site.test");
    const lines = (await docker(["logs", `yt-boxp-capped-${RUN}`])).stdout.split("\n").filter((l) => l.includes('"decision":"block"'));
    expect(lines).toHaveLength(1);
  });
});
