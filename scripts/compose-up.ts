import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { renderComposeEnv } from "@/server/core/compose-env";
import { findMountRoot, windowsMountForms } from "@/server/core/mount-forms";
import { filmImageAliases } from "@/server/render/image-aliases";
import { generateMasterKey } from "@/server/core/vault-crypto";

// The one command: make the secrets once, then start the whole studio. Never overwrites an existing .env.
// COMPOSE_UP_DRY_RUN=1 (tests): write .env and the data folder only, start no Docker.
const envFile = path.resolve(process.env.COMPOSE_ENV_FILE ?? ".env");
const dataDir = path.resolve(process.env.COMPOSE_DATA_DIR ?? "data");
const dry = process.env.COMPOSE_UP_DRY_RUN === "1";
const PROBE_IMAGE = "aistudio-mango-render:dev"; // built below; also runs the two small checks of the data folder and the docker socket
const RUNNER_IMAGE = "aistudio-render-runner:dev";
const say = (s: string) => process.stdout.write(`${s}\n`);
const docker = (args: string[], inherit = false) => spawnSync("docker", args, { encoding: "utf8", stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"] });

function stop(msg: string): never {
  process.stderr.write(`${msg}\n`);
  process.exit(1);
}

if (!dry && docker(["info", "--format", "{{.ServerVersion}}"]).status !== 0) stop("Docker is not running. Start Docker (or OrbStack) and run this again.");
if (!dry && docker(["info", "--format", "{{.OSType}}"]).stdout.trim() !== "linux") stop("Docker Desktop is in Windows-container mode. Switch to Linux containers and run this again.");
mkdirSync(dataDir, { recursive: true });

// Every run: the film images hold their own copy of the drawing kit, so an old image keeps drawing with old code after an update.
// Docker's layer cache makes this a few seconds when nothing changed.
if (!dry) {
  for (const [what, name] of [["sound", "mango-sound"], ["drawing", "mango-render"], ["box", "box"], ["gatekeeper", "egress-proxy"]] as const) {
    say(`Checking the film ${what} image is current (first run takes a few minutes)...`);
    if (docker(["build", "-f", `infra/Dockerfile.${name}`, "-t", `aistudio-${name}:dev`, "."], true).status !== 0) stop(`The film ${what} image did not build.`);
  }
  if (existsSync(envFile)) for (const { built, alias } of filmImageAliases(readFileSync(envFile, "utf8"))) {
    if (docker(["tag", built, alias]).status !== 0) stop(`Could not tag ${built} as ${alias} (the name .env runs).`);
    say(`Also tagged ${built} as ${alias} (the name .env runs).`);
  }
}

// Windows only: the render service starts render containers through the Linux Docker tool, which cannot take C:\... paths. Which spelling
// Docker Desktop accepts depends on its backend, so try each on this computer, the way the render service will use it, and keep the first that works.
async function detectMountRoot(): Promise<string> {
  const found = windowsMountForms(dataDir);
  if ("problem" in found) return stop(found.problem);
  say("Building the render service image (needed to check the data folder path)...");
  if (docker(["build", "-f", "infra/Dockerfile.render-runner", "-t", RUNNER_IMAGE, "."], true).status !== 0) stop("The render service image did not build.");
  const marker = path.join(dataDir, ".mount-probe");
  writeFileSync(marker, "");
  try {
    const works = async (form: string) => {
      const r = docker(["run", "--rm", "--user", "0", "-v", "/var/run/docker.sock:/var/run/docker.sock", "--entrypoint", "docker", RUNNER_IMAGE,
        "run", "--rm", "--network", "none", "--mount", `type=bind,source=${form},target=/probe,readonly`, "--entrypoint", "ls", PROBE_IMAGE, "-1A", "/probe"]);
      return r.status === 0 && r.stdout.split("\n").includes(".mount-probe");
    };
    const form = await findMountRoot(found.forms, works);
    return form ?? stop(`Docker could not mount the data folder ${dataDir} in any known form. Tried:\n  ${found.forms.join("\n  ")}\nPlease report these lines. Nothing was written.`);
  } finally {
    rmSync(marker, { force: true });
  }
}

async function main(): Promise<void> {
  if (existsSync(envFile)) {
    say("Using existing .env");
    // An .env from an older version lacks keys a newer one needs: add just those lines (random, url-safe), touch nothing else.
    let text = readFileSync(envFile, "utf8");
    for (const key of ["AISTUDIO_BACKUP_PASSWORD", "RENDER_RUNNER_TOKEN", "RENDER_HELPER_TOKEN"]) {
      if (new RegExp(`^${key}=`, "m").test(text)) continue;
      appendFileSync(envFile, `${text.endsWith("\n") || text === "" ? "" : "\n"}${key}=${randomBytes(24).toString("base64url")}\n`);
      text = readFileSync(envFile, "utf8");
      say(`Added ${key} to .env`);
    }
    if (process.platform === "win32" && !dry && !/^RENDER_MOUNT_ROOT=/m.test(text)) {
      const form = await detectMountRoot();
      appendFileSync(envFile, `${text.endsWith("\n") || text === "" ? "" : "\n"}RENDER_MOUNT_ROOT=${form}\n`);
      say(`Added RENDER_MOUNT_ROOT=${form} to .env`);
    }
  } else {
    // On Linux the data folder belongs to the host user, so the app runs as that user; macOS maps ownership itself.
    const linux = process.platform === "linux" && process.getuid && process.getgid;
    // The docker socket's group as seen INSIDE a container (0 on OrbStack, the docker group on Linux): the app user needs it to start renders.
    let dockerGid = 0;
    if (!dry) {
      const g = docker(["run", "--rm", "-v", "/var/run/docker.sock:/s", "--entrypoint", "stat", PROBE_IMAGE, "-c", "%g", "/s"]);
      dockerGid = Number(g.stdout.trim());
      if (g.status !== 0 || !Number.isInteger(dockerGid)) stop("Could not read the Docker socket's group. Is /var/run/docker.sock available?");
    }
    const mountRoot = process.platform === "win32" && !dry ? await detectMountRoot() : undefined; // before anything is written: a failure leaves no .env
    const text = renderComposeEnv({
      hostStorageRoot: dataDir,
      ...(mountRoot !== undefined && { mountRoot }),
      uid: linux ? process.getuid!() : 10002,
      gid: linux ? process.getgid!() : 10002,
      dockerGid,
      password: () => randomBytes(24).toString("base64url"),
      masterKey: generateMasterKey,
    });
    writeFileSync(envFile, text, { mode: 0o600 });
    chmodSync(envFile, 0o600);
    say("Wrote .env with new secrets (keep it private)");
  }

  if (!dry) {
    const compose = (args: string[]) => docker(["compose", "--env-file", envFile, ...args], true).status ?? 1;
    if (compose(["up", "-d", "--build"]) !== 0) stop("docker compose up failed.");
    say("Setting up (the one-time owner link is printed below):");
    compose(["logs", "init"]); // no -f: up -d already waited for init to finish (web and worker depend on it), and -f never returns for an exited container
    say(`Open ${/^APP_URL=(\S+)$/m.exec(readFileSync(envFile, "utf8"))?.[1] ?? "http://localhost:3000"}`); // the address .env says (WEB_PORT/APP_URL may differ)
  }
}

main().catch(() => stop("compose:up failed unexpectedly."));
