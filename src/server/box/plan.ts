// The box: where a film AI's terminal commands run. Pure: names, limits and docker arguments, no IO. Relative imports only
// (the render service bundles this folder).
// SECURITY CONTROL: the box has one folder, one network with no host address on it, and a fixed environment. Nothing of the
// worker's environment ever reaches it.

export const BOX_LIMITS = { cpus: 4, memoryMb: 4096, pids: 512, commandMs: 600_000, folderBytes: 2 * 1024 ** 3, fileBytes: 512 * 1024 ** 2, freeBytes: 5 * 1024 ** 3, lifeSeconds: 6 * 3600, netBytes: 1024 ** 3, outputChars: 8000 } as const;
export const BOX_IMAGE = "aistudio-box:dev";
export const GATE_IMAGE = "aistudio-egress-proxy:dev";
export const BOX_LABEL = "aistudio.box";

/** Runs `docker <args>` (never a shell). The same shape as the render service's exec. */
export type BoxExec = (args: string[], o: { signal?: AbortSignal; timeoutMs: number; maxOutputBytes: number; onLine?(line: string): void }) => Promise<{ code: number | null; signal: string | null; timedOut: boolean; truncated: boolean }>;

export interface BoxResult { code: number | null; output: string; timedOut: boolean; killed?: "disk" }
export interface Box {
  start(videoId: string, signal: AbortSignal): Promise<void>;
  run(videoId: string, command: string, signal: AbortSignal): Promise<BoxResult>;
  /** The hosts the gatekeeper let the box reach. */
  hosts(videoId: string): Promise<string[]>;
  stop(videoId: string): Promise<void>;
  /** Makes sure everything in the box is frozen (it is between commands): nothing in it can change a file while the app copies one. */
  pause(videoId: string): Promise<void>;
  /** Removes every box left behind. */
  sweep(): Promise<void>;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function boxName(videoId: string): string {
  if (!UUID.test(videoId)) throw new Error("not a video id");
  return `aistudio-box-${videoId}`;
}

const LOCK = ["--pull=never", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only",
  // Without a cap a loop of requests fills the disk through Docker's own log.
  "--log-driver", "json-file", "--log-opt", "max-size=10m", "--log-opt", "max-file=2"];

// Isolated gateway mode: --internal alone still gives the Docker host an address on the network.
export const networkArgs = (videoId: string): string[] => [
  "network", "create", "--internal",
  "-o", "com.docker.network.bridge.gateway_mode_ipv4=isolated", "-o", "com.docker.network.bridge.gateway_mode_ipv6=isolated",
  "--label", `${BOX_LABEL}=${videoId}`, boxName(videoId),
];

export const gateArgs = (videoId: string): string[] => [
  "run", "-d", "--name", `${boxName(videoId)}-gate`, "--label", `${BOX_LABEL}=${videoId}`,
  "--network", boxName(videoId), "--network-alias", "gate", ...LOCK,
  "-e", "EGRESS_IPV4_ONLY=1", "-e", `EGRESS_MAX_BYTES=${BOX_LIMITS.netBytes}`, GATE_IMAGE,
];

export function boxRunArgs(o: { videoId: string; mountRoot: string; user: string }): string[] {
  if (!/^[1-9]\d*:\d+$/.test(o.user)) throw new Error("the box never runs as root");
  const name = boxName(o.videoId);
  const env = {
    HOME: "/box/.home", HTTP_PROXY: "http://gate:3128", HTTPS_PROXY: "http://gate:3128", http_proxy: "http://gate:3128", https_proxy: "http://gate:3128",
    // Packages go into the film's own folder, so they are still there at the next run.
    PIP_USER: "1", PIP_BREAK_SYSTEM_PACKAGES: "1", npm_config_prefix: "/box/.home/.npm-global",
  };
  return [
    // A box nobody stops (the app crashed) ends and removes itself.
    "run", "-d", "--rm", "--init", "--name", name, "--label", `${BOX_LABEL}=${o.videoId}`, "--network", name, ...LOCK,
    "--user", o.user, "--tmpfs", "/tmp:rw,nosuid,nodev,size=1g,mode=1777",
    "--pids-limit", String(BOX_LIMITS.pids), "--memory", `${BOX_LIMITS.memoryMb}m`, "--memory-swap", `${BOX_LIMITS.memoryMb}m`, "--cpus", String(BOX_LIMITS.cpus),
    "--ulimit", `fsize=${BOX_LIMITS.fileBytes}`,
    "--mount", `type=bind,source=${o.mountRoot}/videos/${o.videoId}/box,target=/box`, "--workdir", "/box",
    ...Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
    BOX_IMAGE, "sleep", String(BOX_LIMITS.lifeSeconds),
  ];
}
