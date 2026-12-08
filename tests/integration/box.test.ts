import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { selectBox } from "@/server/box/client";
import { boxDir } from "@/server/box/box";
import { boxName } from "@/server/box/plan";
import { assertDockerUp } from "../support/infra";
import { docker, dockerOk } from "../support/docker";

// The box as the app starts it, on this computer's real Docker. scripts/box-proof.sh is the wider seal test.

const ID = "01890000-0000-7000-8000-00000000b0c5";
const signal = new AbortController().signal;

describe("the film box on real Docker", () => {
  let root = "";
  let port = 0;
  const host = net.createServer((c) => c.end("HOST"));
  const box = () => selectBox({}, root);
  const sh = (command: string) => box().run(ID, command, signal);

  beforeAll(async () => {
    await assertDockerUp();
    await dockerOk(["build", "-q", "-f", "infra/Dockerfile.box", "-t", "ytstudio-box:dev", "."], 600_000);
    await dockerOk(["build", "-q", "-f", "infra/Dockerfile.egress-proxy", "-t", "ytstudio-egress-proxy:dev", "."], 600_000);
    await new Promise<void>((r) => host.listen(0, "::", r));
    port = (host.address() as net.AddressInfo).port;
    root = await realpath(await mkdtemp(path.join(tmpdir(), "boxit-")));
    await mkdir(boxDir(root, ID), { recursive: true });
    await box().start(ID, signal);
  }, 900_000);

  afterAll(async () => {
    await box().stop(ID);
    host.close();
    await rm(root, { recursive: true, force: true });
  });

  it("runs commands as a normal user, and what it writes stays in the film's box folder", async () => {
    expect(await sh("id -u; echo made-inside > note.txt; echo done")).toMatchObject({ code: 0 });
    expect((await sh("id -u")).output.trim()).not.toBe("0");
    expect(await readFile(path.join(boxDir(root, ID), "note.txt"), "utf8")).toBe("made-inside\n");
  });

  it("has no secret and cannot write outside its folder", async () => {
    expect((await sh("env | cut -d= -f1 | grep -ciE 'KEY|TOKEN|SECRET|PASSWORD|DATABASE'")).output.trim()).toBe("0");
    expect((await sh("touch /etc/x")).code).not.toBe(0);
  });

  it("cannot reach this computer, directly or through the gatekeeper", async () => {
    expect((await sh(`curl -s -m 5 --noproxy '*' http://host.docker.internal:${port}/`)).output).not.toContain("HOST");
    expect((await sh(`curl -s -m 8 --noproxy '' http://host.docker.internal:${port}/`)).output).not.toContain("HOST");
    expect(await box().hosts(ID)).not.toContain("host.docker.internal");
  });

  it("stop leaves no container or network", async () => {
    await box().stop(ID);
    expect((await docker(["ps", "-aq", "--filter", `name=${boxName(ID)}`])).stdout.trim()).toBe("");
    expect((await docker(["network", "ls", "-q", "--filter", `name=${boxName(ID)}`])).stdout.trim()).toBe("");
  });
});

describe("freezing the box", () => {
  const id = "01890000-0000-7000-8000-00000000b0c7";
  let root = "";
  afterAll(async () => {
    await selectBox({}, root).stop(id);
    await rm(root, { recursive: true, force: true });
  });

  it("stops a background program from changing files until resumed", async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), "boxfz-")));
    await mkdir(boxDir(root, id), { recursive: true });
    const box = selectBox({}, root);
    await box.start(id, signal);
    await box.run(id, "nohup sh -c 'while :; do date +%N >> tick; sleep 0.05; done' >/dev/null 2>&1 &", signal);
    await new Promise((r) => setTimeout(r, 500));
    const size = async () => (await readFile(path.join(boxDir(root, id), "tick"), "utf8")).length;
    await box.pause(id);
    const frozen = await size();
    await new Promise((r) => setTimeout(r, 500));
    expect(await size()).toBe(frozen);
    await box.resume(id);
    await new Promise((r) => setTimeout(r, 500));
    expect(await size()).toBeGreaterThan(frozen);
  });
});
