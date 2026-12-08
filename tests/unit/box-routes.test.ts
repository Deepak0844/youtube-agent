import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { boxClient } from "@/server/box/client";
import type { Box } from "@/server/box/plan";
import { createRunnerServer, type RunnerDeps } from "../../infra/render-runner/server";

const ID = "01890000-0000-7000-8000-000000000001";
const TOKEN = "t".repeat(32);
const signal = new AbortController().signal;
const calls: string[] = [];
let startFails = false;
const box: Box = {
  start: async (id) => { if (startFails) throw new Error("The box could not start: no image"); calls.push(`start ${id}`); },
  run: async (id, command) => { calls.push(`run ${command}`); return { code: 0, output: "out\n", timedOut: false }; },
  hosts: async () => ["pypi.org"],
  stop: async (id) => { calls.push(`stop ${id}`); },
  sweep: async () => { calls.push("sweep"); },
  pause: async () => { calls.push("pause"); },
  resume: async () => { calls.push("resume"); },
};

let server: Server;
let url = "";
beforeAll(async () => {
  server = createRunnerServer({ token: TOKEN, box, heartbeatMs: 10 } as unknown as RunnerDeps);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());
beforeEach(() => { calls.length = 0; startFails = false; });

const send = (method: string, path: string, body?: string, token = TOKEN) => fetch(`${url}${path}`, { method, headers: { authorization: `Bearer ${token}` }, ...(body !== undefined && { body }) });

describe("the render service's box routes", () => {
  it("carries every box call through the client", async () => {
    const client = boxClient(url, TOKEN);
    await client.start(ID, signal);
    expect(await client.run(ID, "ls", signal)).toEqual({ code: 0, output: "out\n", timedOut: false });
    expect(await client.hosts(ID)).toEqual(["pypi.org"]);
    await client.pause(ID);
    await client.resume(ID);
    await client.stop(ID);
    await client.sweep();
    expect(calls).toEqual([`start ${ID}`, "run ls", "pause", "resume", `stop ${ID}`, "sweep"]);
  });

  it("passes the reason a box could not start", async () => {
    startFails = true;
    await expect(boxClient(url, TOKEN).start(ID, signal)).rejects.toThrow("The box could not start: no image");
  });

  it("needs the token on every route", async () => {
    for (const [m, p] of [["POST", `/v1/box/${ID}`], ["POST", `/v1/box/${ID}/exec`], ["GET", `/v1/box/${ID}/hosts`], ["DELETE", `/v1/box/${ID}`], ["DELETE", "/v1/box"]]) {
      expect((await send(m!, p!, undefined, "wrong".repeat(8))).status).toBe(401);
    }
    expect(calls).toEqual([]);
  });

  it("refuses a bad id, a bad body and extra fields", async () => {
    expect((await send("POST", "/v1/box/..%2Fx")).status).toBe(400);
    for (const body of ["no", "{}", JSON.stringify({ command: "x".repeat(20_001) }), JSON.stringify({ command: "ls", image: "x" }), JSON.stringify({ command: "a\u0000b" })]) {
      expect((await send("POST", `/v1/box/${ID}/exec`, body)).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });
});
